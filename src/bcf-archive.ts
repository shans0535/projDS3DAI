import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type {
  ConstructionQualification,
  QualificationResult,
} from "./construction-qualification";
import type { ModelClash } from "./clash-detection";
import type {
  BcfComponentState,
  BcfSnapshot,
  CoordinationIssue,
  Project,
  Vec3,
  VisualizationCamera,
} from "./model";
import { createBcfPackage } from "./open-source-toolchain";

const xml = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const folderName = (id: string) =>
  id.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "topic";

const vector = ([x, y, z]: Vec3) => `<X>${x}</X><Y>${y}</Y><Z>${z}</Z>`;

const isVisualizationCamera = (
  value: unknown,
): value is VisualizationCamera => {
  if (!value || typeof value !== "object") return false;
  const camera = value as Partial<VisualizationCamera>;
  const validVector = (vectorValue: unknown): vectorValue is Vec3 =>
    Array.isArray(vectorValue) &&
    vectorValue.length === 3 &&
    vectorValue.every(Number.isFinite);
  return (
    typeof camera.id === "string" &&
    typeof camera.name === "string" &&
    validVector(camera.position) &&
    validVector(camera.target) &&
    typeof camera.fieldOfView === "number" &&
    Number.isFinite(camera.fieldOfView) &&
    (!camera.projection ||
      camera.projection === "perspective" ||
      (camera.projection === "orthogonal" &&
        Number.isFinite(camera.viewToWorldScale) &&
        camera.viewToWorldScale! > 0)) &&
    (!camera.upVector || validVector(camera.upVector))
  );
};

export const BCF_IMPORT_LIMITS = {
  archiveBytes: 8 * 1024 * 1024,
  fileCount: 256,
  compressedFileBytes: 2 * 1024 * 1024,
  uncompressedFileBytes: 4 * 1024 * 1024,
  totalUncompressedBytes: 24 * 1024 * 1024,
  pathLength: 240,
  topics: 128,
  commentsPerTopic: 256,
  componentsPerViewpoint: 2_048,
  coloringGroupsPerViewpoint: 128,
  snapshotBytes: 2 * 1024 * 1024,
  textLength: 16_384,
} as const;

export type BcfImportSummary = {
  issues: CoordinationIssue[];
  added: number;
  updated: number;
  skipped: number;
  topicCount: number;
  warnings: string[];
};

const safePath = (path: string) => {
  if (
    !path ||
    path.length > BCF_IMPORT_LIMITS.pathLength ||
    path.includes("\\") ||
    path.startsWith("/") ||
    /^[a-z]:/i.test(path)
  )
    return false;
  const parts = path.split("/");
  return parts.every((part) => part && part !== "." && part !== "..");
};

const xmlText = (source: string, name: string) => {
  const match = source.match(
    new RegExp(
      `<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${name}>`,
      "i",
    ),
  );
  return match ? decodeXml(match[1].replace(/<[^>]*>/g, "")).trim() : undefined;
};

const xmlBlocks = (source: string, name: string) => [
  ...source.matchAll(
    new RegExp(
      `<(?:\\w+:)?${name}\\b([^>]*)>([\\s\\S]*?)<\\/(?:\\w+:)?${name}>`,
      "gi",
    ),
  ),
];

const commentBlocks = (source: string) => [
  ...source.matchAll(
    /<(?:\w+:)?Comment\b([^>]*)>([\s\S]*?<(?:\w+:)?Comment\b[^>]*>[\s\S]*?<\/(?:\w+:)?Comment>[\s\S]*?)<\/(?:\w+:)?Comment>/gi,
  ),
];

const xmlAttribute = (attributes: string, name: string) => {
  const match = attributes.match(
    new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, "i"),
  );
  return match ? decodeXml(match[2]).trim() : undefined;
};

const decodeXml = (value: string) =>
  value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (_, entity: string) => {
      if (entity[0] === "#") {
        const numeric =
          entity[1].toLowerCase() === "x"
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);
        return Number.isFinite(numeric) && numeric >= 0 && numeric <= 0x10ffff
          ? String.fromCodePoint(numeric)
          : "�";
      }
      return (
        { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<
          string,
          string
        >
      )[entity.toLowerCase()];
    },
  );

const readXml = (bytes: Uint8Array, path: string) => {
  const source = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source))
    throw new Error(
      `${path} contains prohibited external-entity or stylesheet declarations`,
    );
  if (/&(?!#x[0-9a-f]+;|#\d+;|amp;|lt;|gt;|quot;|apos;)/i.test(source))
    throw new Error(`${path} contains an unsupported entity reference`);
  return source;
};

const bounded = (
  value: string | undefined,
  label: string,
  warnings: string[],
  fallback = "",
) => {
  if (!value) return fallback;
  if (value.length <= BCF_IMPORT_LIMITS.textLength) return value;
  warnings.push(
    `${label} was truncated to ${BCF_IMPORT_LIMITS.textLength} characters.`,
  );
  return value.slice(0, BCF_IMPORT_LIMITS.textLength);
};

const isoDate = (
  value: string | undefined,
  label: string,
  warnings: string[],
  fallback: string,
) => {
  const parsed = value ? Date.parse(value) : NaN;
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  warnings.push(
    `${label} was missing or invalid; a deterministic fallback was used.`,
  );
  return fallback;
};

const statusOf = (
  value: string | undefined,
  warnings: string[],
): CoordinationIssue["status"] => {
  const normalized = value?.trim().toLowerCase().replace(/[ _]/g, "-");
  if (
    normalized === "open" ||
    normalized === "in-progress" ||
    normalized === "resolved" ||
    normalized === "closed"
  )
    return normalized;
  warnings.push(
    `Unsupported topic status '${value ?? ""}' was mapped to open.`,
  );
  return "open";
};

const priorityOf = (
  value: string | undefined,
  warnings: string[],
): CoordinationIssue["priority"] => {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "critical" ||
    normalized === "high" ||
    normalized === "medium" ||
    normalized === "low"
  )
    return normalized;
  warnings.push(
    `Unsupported topic priority '${value ?? ""}' was mapped to medium.`,
  );
  return "medium";
};

const finiteVector = (source: string | undefined): Vec3 | undefined => {
  if (!source) return undefined;
  const values = ["X", "Y", "Z"].map((axis) => Number(xmlText(source, axis)));
  return values.every(Number.isFinite) ? (values as Vec3) : undefined;
};

const viewpointCamera = (
  source: string,
  id: string,
  warnings: string[],
): VisualizationCamera | undefined => {
  const perspective = xmlBlocks(source, "PerspectiveCamera")[0]?.[2];
  const orthogonal = xmlBlocks(source, "OrthogonalCamera")[0]?.[2];
  const block = perspective ?? orthogonal;
  if (!block) return undefined;
  const position = finiteVector(xmlBlocks(block, "CameraViewPoint")[0]?.[2]);
  const direction = finiteVector(xmlBlocks(block, "CameraDirection")[0]?.[2]);
  const upVector = finiteVector(xmlBlocks(block, "CameraUpVector")[0]?.[2]);
  const fieldOfView = perspective ? Number(xmlText(block, "FieldOfView")) : 44;
  const viewToWorldScale = orthogonal
    ? Number(xmlText(block, "ViewToWorldScale"))
    : undefined;
  if (
    !position ||
    !direction ||
    direction.every((value) => value === 0) ||
    !Number.isFinite(fieldOfView) ||
    fieldOfView <= 0 ||
    fieldOfView >= 180 ||
    (orthogonal &&
      (!Number.isFinite(viewToWorldScale) || viewToWorldScale! <= 0))
  ) {
    warnings.push(
      `Topic ${id} has an invalid ${orthogonal ? "orthogonal" : "perspective"} camera; it was ignored.`,
    );
    return undefined;
  }
  return {
    id: `bcf-${id}-viewpoint`,
    name: `BCF · ${id}`,
    position,
    target: [
      position[0] + direction[0],
      position[1] + direction[1],
      position[2] + direction[2],
    ],
    fieldOfView,
    projection: orthogonal ? "orthogonal" : "perspective",
    ...(orthogonal ? { viewToWorldScale } : {}),
    ...(upVector ? { upVector } : {}),
  };
};

const componentIds = (source: string) =>
  [
    ...source.matchAll(
      /<(?:\w+:)?Component\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:\w+:)?Component>)/gi,
    ),
  ]
    .map((match) => xmlAttribute(match[1], "IfcGuid"))
    .filter((id): id is string => Boolean(id));

const viewpointComponents = (
  source: string,
  id: string,
  warnings: string[],
): BcfComponentState | undefined => {
  const components = xmlBlocks(source, "Components")[0]?.[2];
  if (!components) return undefined;
  let count = 0;
  const limited = (values: string[], label: string) => {
    const unique = [...new Set(values)].sort();
    const remaining = Math.max(
      0,
      BCF_IMPORT_LIMITS.componentsPerViewpoint - count,
    );
    const result = unique.slice(0, remaining);
    count += result.length;
    if (result.length < unique.length)
      warnings.push(
        `Topic ${id} ${label} exceeded the component limit and was truncated.`,
      );
    return result;
  };
  const selection = limited(
    componentIds(xmlBlocks(components, "Selection")[0]?.[2] ?? ""),
    "selection",
  );
  const visibilityMatch = components.match(
    /<(?:\w+:)?Visibility\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Visibility>/i,
  );
  const defaultValue = visibilityMatch
    ? xmlAttribute(visibilityMatch[1], "DefaultVisibility")
    : undefined;
  const exceptions = limited(
    componentIds(visibilityMatch?.[2] ?? ""),
    "visibility exceptions",
  );
  const colorBlocks = [
    ...components.matchAll(
      /<(?:\w+:)?Coloring\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Coloring>/gi,
    ),
  ].flatMap((container) => [
    ...container[1].matchAll(
      /<(?:\w+:)?Color\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Color>/gi,
    ),
  ]);
  if (colorBlocks.length > BCF_IMPORT_LIMITS.coloringGroupsPerViewpoint)
    warnings.push(
      `Topic ${id} coloring groups were limited to ${BCF_IMPORT_LIMITS.coloringGroupsPerViewpoint}.`,
    );
  const coloring = colorBlocks
    .slice(0, BCF_IMPORT_LIMITS.coloringGroupsPerViewpoint)
    .flatMap((entry) => {
      const color = xmlAttribute(entry[1], "Color")?.toUpperCase();
      if (!color || !/^[0-9A-F]{6}([0-9A-F]{2})?$/.test(color)) {
        warnings.push(
          `Topic ${id} has an invalid component color that was ignored.`,
        );
        return [];
      }
      return [
        {
          color,
          components: limited(componentIds(entry[2]), "coloring components"),
        },
      ];
    })
    .filter((entry) => entry.components.length);
  if (!selection.length && !visibilityMatch && !coloring.length)
    return undefined;
  return {
    selection,
    ...(visibilityMatch
      ? {
          visibility: {
            defaultVisibility: defaultValue?.toLowerCase() !== "false",
            exceptions,
          },
        }
      : {}),
    coloring,
  };
};

const imageType = (
  bytes: Uint8Array,
  path: string,
): BcfSnapshot["mimeType"] | undefined => {
  const png =
    bytes.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every(
      (value, index) => bytes[index] === value,
    );
  const jpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;
  if (/\.png$/i.test(path) && png) return "image/png";
  if (/\.jpe?g$/i.test(path) && jpeg) return "image/jpeg";
  return undefined;
};

const decodeSnapshot = (bytes: Uint8Array, path: string) => {
  if (bytes.byteLength > BCF_IMPORT_LIMITS.snapshotBytes)
    throw new Error(`${path} exceeds the BCF snapshot size limit`);
  const mimeType = imageType(bytes, path);
  if (!mimeType)
    throw new Error(`${path} has an invalid or mismatched PNG/JPEG signature`);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return { mimeType, data: btoa(binary) } satisfies BcfSnapshot;
};

const encodeSnapshot = (snapshot: BcfSnapshot) => {
  if (snapshot.mimeType !== "image/png" && snapshot.mimeType !== "image/jpeg")
    throw new Error("BCF snapshot MIME type must be image/png or image/jpeg");
  let binary: string;
  try {
    binary = atob(snapshot.data);
  } catch {
    throw new Error("BCF snapshot contains invalid base64 data");
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (bytes.byteLength > BCF_IMPORT_LIMITS.snapshotBytes)
    throw new Error("BCF snapshot exceeds the snapshot size limit");
  const extension = snapshot.mimeType === "image/png" ? ".png" : ".jpg";
  if (imageType(bytes, `snapshot${extension}`) !== snapshot.mimeType)
    throw new Error("BCF snapshot MIME type does not match its signature");
  return { bytes, extension };
};

export function createBcfArchive(
  project: Project,
  qualification: ConstructionQualification,
  result: QualificationResult,
  clashes: ModelClash[] = [],
): Uint8Array {
  const source = createBcfPackage(project, qualification, result, clashes);
  const files: Record<string, Uint8Array> = {
    "bcf.version": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Version VersionId="3.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><DetailedVersion>3.0</DetailedVersion></Version>',
    ),
    "project.bcfp": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><ProjectExtension><Project ProjectId="${xml(project.id)}"><Name>${xml(project.name)}</Name></Project></ProjectExtension>`,
    ),
  };
  const activeCamera =
    project.visualization.cameras.find(
      ({ id }) => id === project.visualization.activeCameraId,
    ) ?? project.visualization.cameras[0];

  const usedFolders = new Set<string>();
  const topics = [
    ...new Map(source.topics.map((topic) => [topic.Guid, topic])).values(),
  ];
  topics.forEach((topic, index) => {
    const baseFolder = folderName(topic.Guid);
    let folder = baseFolder;
    for (let suffix = 2; usedFolders.has(folder); suffix += 1)
      folder = `${baseFolder.slice(0, 110)}-${suffix}`;
    usedFolders.add(folder);
    const viewpointGuid = `${folder}-viewpoint`;
    const issue = project.coordinationIssues.find(
      ({ id }) => id === topic.Guid,
    );
    const snapshot = issue?.snapshot
      ? encodeSnapshot(issue.snapshot)
      : undefined;
    const snapshotName = snapshot ? `snapshot${snapshot.extension}` : undefined;
    const comments: Array<{
      Guid: string;
      Date: string;
      Author: string;
      Comment: string;
    }> =
      "Comments" in topic && Array.isArray(topic.Comments)
        ? topic.Comments
        : [];
    files[`${folder}/markup.bcf`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Markup><Topic Guid="${xml(topic.Guid)}" TopicType="${xml(topic.TopicType)}" TopicStatus="${xml(topic.TopicStatus)}"><ReferenceLink>formai://project/${xml(project.id)}</ReferenceLink><Title>${xml(topic.Title)}</Title><Priority>${xml(topic.Priority)}</Priority><Index>${index}</Index><CreationDate>${xml(topic.CreationDate)}</CreationDate><CreationAuthor>${xml(topic.CreationAuthor)}</CreationAuthor><ModifiedDate>${xml("ModifiedDate" in topic ? topic.ModifiedDate : topic.CreationDate)}</ModifiedDate><Description>${xml(topic.Description)}</Description>${"AssignedTo" in topic && topic.AssignedTo ? `<AssignedTo>${xml(topic.AssignedTo)}</AssignedTo>` : ""}${"SourceClashId" in topic && topic.SourceClashId ? `<Labels><Label>formai:source-clash:${xml(topic.SourceClashId)}</Label></Labels>` : ""}</Topic>${comments.map((comment) => `<Comment Guid="${xml(comment.Guid)}"><Date>${xml(comment.Date)}</Date><Author>${xml(comment.Author)}</Author><Comment>${xml(comment.Comment)}</Comment></Comment>`).join("")}<Viewpoints><ViewPoint Guid="${xml(viewpointGuid)}"><Viewpoint>viewpoint.bcfv</Viewpoint>${snapshotName ? `<Snapshot>${snapshotName}</Snapshot>` : ""}</ViewPoint></Viewpoints></Markup>`,
    );
    const topicCamera =
      "Viewpoint" in topic && isVisualizationCamera(topic.Viewpoint)
        ? topic.Viewpoint
        : activeCamera;
    if (!topicCamera)
      throw new Error(
        "BCF export requires a valid project or issue viewpoint camera",
      );
    const clash = clashes.find(({ id }) => id === topic.Guid);
    const components =
      issue?.components ??
      (clash
        ? { selection: [clash.first.id, clash.second.id], coloring: [] }
        : undefined);
    const componentXml = components
      ? `<Components><Selection>${[...new Set(components.selection)]
          .sort()
          .map((id) => `<Component IfcGuid="${xml(id)}"/>`)
          .join("")}</Selection>${
          components.visibility
            ? `<Visibility DefaultVisibility="${components.visibility.defaultVisibility}"><Exceptions>${[
                ...new Set(components.visibility.exceptions),
              ]
                .sort()
                .map((id) => `<Component IfcGuid="${xml(id)}"/>`)
                .join("")}</Exceptions></Visibility>`
            : ""
        }${
          components.coloring.length
            ? `<Coloring>${components.coloring
                .map(
                  (group) =>
                    `<Color Color="${xml(group.color.toUpperCase())}">${[
                      ...new Set(group.components),
                    ]
                      .sort()
                      .map((id) => `<Component IfcGuid="${xml(id)}"/>`)
                      .join("")}</Color>`,
                )
                .join("")}</Coloring>`
            : ""
        }</Components>`
      : "";
    const direction: Vec3 = [
      topicCamera.target[0] - topicCamera.position[0],
      topicCamera.target[1] - topicCamera.position[1],
      topicCamera.target[2] - topicCamera.position[2],
    ];
    const up = topicCamera.upVector ?? [0, 1, 0];
    const cameraXml =
      topicCamera.projection === "orthogonal"
        ? `<OrthogonalCamera><CameraViewPoint>${vector(topicCamera.position)}</CameraViewPoint><CameraDirection>${vector(direction)}</CameraDirection><CameraUpVector>${vector(up)}</CameraUpVector><ViewToWorldScale>${topicCamera.viewToWorldScale}</ViewToWorldScale></OrthogonalCamera>`
        : `<PerspectiveCamera><CameraViewPoint>${vector(topicCamera.position)}</CameraViewPoint><CameraDirection>${vector(direction)}</CameraDirection><CameraUpVector>${vector(up)}</CameraUpVector><FieldOfView>${topicCamera.fieldOfView}</FieldOfView></PerspectiveCamera>`;
    files[`${folder}/viewpoint.bcfv`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><VisualizationInfo Guid="${xml(viewpointGuid)}">${componentXml}${cameraXml}</VisualizationInfo>`,
    );
    if (snapshot && snapshotName)
      files[`${folder}/${snapshotName}`] = snapshot.bytes;
  });

  return zipSync(files, { level: 6 });
}

export function importBcfArchive(
  archive: Uint8Array,
  project: Pick<Project, "id" | "coordinationIssues">,
): BcfImportSummary {
  if (archive.byteLength > BCF_IMPORT_LIMITS.archiveBytes)
    throw new Error(
      `BCF archive exceeds ${BCF_IMPORT_LIMITS.archiveBytes} compressed bytes`,
    );
  let fileCount = 0;
  let totalUncompressed = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(archive, {
      filter: (file) => {
        fileCount += 1;
        if (fileCount > BCF_IMPORT_LIMITS.fileCount)
          throw new Error("BCF archive contains too many files");
        if (!safePath(file.name))
          throw new Error(`BCF archive contains an unsafe path: ${file.name}`);
        if (file.size > BCF_IMPORT_LIMITS.compressedFileBytes)
          throw new Error(`Compressed BCF entry is too large: ${file.name}`);
        if (file.originalSize > BCF_IMPORT_LIMITS.uncompressedFileBytes)
          throw new Error(`Uncompressed BCF entry is too large: ${file.name}`);
        totalUncompressed += file.originalSize;
        if (totalUncompressed > BCF_IMPORT_LIMITS.totalUncompressedBytes)
          throw new Error("BCF archive expands beyond the total size limit");
        return true;
      },
    });
  } catch (error) {
    throw new Error(
      `Invalid or unsafe BCF ZIP: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!files["bcf.version"])
    throw new Error("BCF archive is missing bcf.version");
  const versionXml = readXml(files["bcf.version"], "bcf.version");
  const versionTag = versionXml.match(/<(?:\w+:)?Version\b([^>]*)>/i);
  const version = versionTag
    ? xmlAttribute(versionTag[1], "VersionId")
    : undefined;
  if (!version || !/^3(?:\.\d+)*$/.test(version))
    throw new Error(
      `Unsupported BCF version '${version ?? "missing"}'; BCF 3.x is required`,
    );

  if (!files["project.bcfp"])
    throw new Error("BCF archive is missing required project binding metadata");
  const projectXml = readXml(files["project.bcfp"], "project.bcfp");
  const projectTag = projectXml.match(/<(?:\w+:)?Project\b([^>]*)>/i);
  const importedProjectId = projectTag
    ? xmlAttribute(projectTag[1], "ProjectId")
    : undefined;
  if (!importedProjectId)
    throw new Error("BCF project binding metadata is missing a ProjectId");
  if (importedProjectId !== project.id)
    throw new Error(
      `BCF project mismatch: expected ${project.id}, received ${importedProjectId}`,
    );

  const warnings: string[] = [];
  const markupPaths = Object.keys(files)
    .filter((path) => /(^|\/)markup\.bcf$/i.test(path))
    .sort();
  if (markupPaths.length > BCF_IMPORT_LIMITS.topics)
    throw new Error("BCF archive contains too many topics");
  const imported: CoordinationIssue[] = [];
  const ids = new Set<string>();
  for (const markupPath of markupPaths) {
    const markup = readXml(files[markupPath], markupPath);
    const topic = xmlBlocks(markup, "Topic")[0];
    if (!topic) {
      warnings.push(`${markupPath} has no Topic and was skipped.`);
      continue;
    }
    const id = bounded(
      xmlAttribute(topic[1], "Guid"),
      `${markupPath} topic id`,
      warnings,
    );
    if (!id || ids.has(id)) {
      warnings.push(
        `${markupPath} has a missing or duplicate topic id and was skipped.`,
      );
      continue;
    }
    ids.add(id);
    const createdAt = isoDate(
      xmlText(topic[2], "CreationDate"),
      `Topic ${id} creation date`,
      warnings,
      "1970-01-01T00:00:00.000Z",
    );
    const updatedAt = isoDate(
      xmlText(topic[2], "ModifiedDate"),
      `Topic ${id} modified date`,
      warnings,
      createdAt,
    );
    const allComments = commentBlocks(markup);
    const comments = allComments
      .slice(0, BCF_IMPORT_LIMITS.commentsPerTopic)
      .map((comment, index) => ({
        id: bounded(
          xmlAttribute(comment[1], "Guid"),
          `Topic ${id} comment id`,
          warnings,
          `${id}-comment-${index + 1}`,
        ),
        author: bounded(
          xmlText(comment[2], "Author"),
          `Topic ${id} comment author`,
          warnings,
          "Unknown",
        ),
        text: bounded(
          xmlText(comment[2], "Comment"),
          `Topic ${id} comment`,
          warnings,
        ),
        createdAt: isoDate(
          xmlText(comment[2], "Date"),
          `Topic ${id} comment date`,
          warnings,
          createdAt,
        ),
      }));
    if (allComments.length > comments.length)
      warnings.push(
        `Topic ${id} comments were limited to ${BCF_IMPORT_LIMITS.commentsPerTopic}.`,
      );
    const label = xmlBlocks(topic[2], "Label")
      .map((entry) => decodeXml(entry[2].replace(/<[^>]*>/g, "")).trim())
      .find((value) => value.startsWith("formai:source-clash:"));
    const viewpointName = xmlText(markup, "Viewpoint");
    const snapshotName = xmlText(markup, "Snapshot");
    const folder = markupPath.includes("/")
      ? markupPath.slice(0, markupPath.lastIndexOf("/") + 1)
      : "";
    const referencedPath = (name: string | undefined) =>
      name && !name.includes("/") && !name.includes("\\")
        ? `${folder}${name}`
        : undefined;
    const viewpointPath = referencedPath(viewpointName);
    const snapshotPath = referencedPath(snapshotName);
    let viewpoint: VisualizationCamera | undefined;
    let components: BcfComponentState | undefined;
    let snapshot: BcfSnapshot | undefined;
    if (viewpointName) {
      if (viewpointPath && safePath(viewpointPath) && files[viewpointPath]) {
        const viewpointXml = readXml(files[viewpointPath], viewpointPath);
        viewpoint = viewpointCamera(viewpointXml, id, warnings);
        components = viewpointComponents(viewpointXml, id, warnings);
      } else
        warnings.push(
          `Topic ${id} references a missing or unsafe viewpoint and it was ignored.`,
        );
    }
    if (snapshotName) {
      if (snapshotPath && safePath(snapshotPath) && files[snapshotPath])
        snapshot = decodeSnapshot(files[snapshotPath], snapshotPath);
      else
        warnings.push(
          `Topic ${id} references a missing or unsafe snapshot and it was ignored.`,
        );
    }
    imported.push({
      id,
      title: bounded(
        xmlText(topic[2], "Title"),
        `Topic ${id} title`,
        warnings,
        "Untitled BCF topic",
      ),
      description: bounded(
        xmlText(topic[2], "Description"),
        `Topic ${id} description`,
        warnings,
        "Imported BCF topic",
      ),
      status: statusOf(
        xmlAttribute(topic[1], "TopicStatus") ??
          xmlText(topic[2], "TopicStatus"),
        warnings,
      ),
      priority: priorityOf(xmlText(topic[2], "Priority"), warnings),
      assignedTo: bounded(
        xmlText(topic[2], "AssignedTo"),
        `Topic ${id} assignee`,
        warnings,
      ),
      sourceClashId: label?.slice("formai:source-clash:".length) || undefined,
      viewpoint,
      components,
      snapshot,
      comments,
      revision: 0,
      events: [],
      createdAt,
      updatedAt,
    });
  }

  const next = project.coordinationIssues.map((issue) =>
    structuredClone(issue),
  );
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const issue of imported) {
    const index = next.findIndex(({ id }) => id === issue.id);
    if (index < 0) {
      next.push(issue);
      added += 1;
    } else if (
      Date.parse(issue.updatedAt) > Date.parse(next[index].updatedAt)
    ) {
      next[index] = issue;
      updated += 1;
    } else {
      skipped += 1;
      warnings.push(
        `Topic ${issue.id} was skipped because its modified date is not newer.`,
      );
    }
  }
  return {
    issues: next,
    added,
    updated,
    skipped,
    topicCount: imported.length,
    warnings,
  };
}
