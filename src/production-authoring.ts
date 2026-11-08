import {
  hashGeometryRecipe,
  type AuthoringScene,
  type ComponentDefinition,
  type ComponentInstance,
  type DirectSolid,
  type GeometryRecipe,
  type Project,
  type Vec3,
} from "./model";

export const AUTHORING_LIMITS = {
  tags: 128,
  tagEntities: 4096,
  scenes: 128,
  sectionPlanes: 32,
  selection: 512,
  arrayCopies: 128,
  solidPoints: 4096,
  catalogAssets: 256,
  coordinate: 1_000_000,
  scale: 1_000,
  name: 100,
} as const;

const clone = <T>(value: T): T => structuredClone(value);
const finite = (
  value: number,
  label: string,
  limit: number = AUTHORING_LIMITS.coordinate,
) => {
  if (!Number.isFinite(value) || Math.abs(value) > limit)
    throw new Error(`${label} must be finite and within ±${limit}.`);
  return value;
};
const vector = (value: Vec3, label: string): Vec3 => [
  finite(value[0], `${label} X`),
  finite(value[1], `${label} Y`),
  finite(value[2], `${label} Z`),
];
const boundedName = (value: string, label = "Name") => {
  const name = value.trim();
  if (!name || name.length > AUTHORING_LIMITS.name)
    throw new Error(
      `${label} must contain 1–${AUTHORING_LIMITS.name} characters.`,
    );
  return name;
};
const stableId = (prefix: string, value: string) => {
  let hash = 2166136261;
  for (const character of value.normalize("NFC")) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const revision = (project: Project) => project.updatedAt;
const allEntityIds = (project: Project) =>
  new Set(
    [
      ...project.walls,
      ...project.slabs,
      ...project.roofs,
      ...project.openings,
      ...project.rooms,
      ...project.stairs,
      ...project.grids,
      ...project.columns,
      ...project.beams,
      ...project.directSolids,
      ...project.componentInstances,
      ...project.dimensions,
      ...project.annotations,
      ...project.roomTags,
      ...project.sectionCallouts,
    ].map(({ id }) => id),
  );

export type OutlinerNode = {
  id: string;
  name: string;
  kind: "level" | "group" | "entity";
  children: OutlinerNode[];
};

export function buildOutliner(project: Project): OutlinerNode[] {
  const groups: Array<
    [string, Array<{ id: string; name: string; levelId: string }>]
  > = [
    ["Walls", project.walls],
    ["Slabs", project.slabs],
    ["Roofs", project.roofs],
    ["Openings", project.openings],
    ["Rooms", project.rooms],
    ["Stairs", project.stairs],
    ["Grids", project.grids],
    ["Columns", project.columns],
    ["Beams", project.beams],
    ["Direct solids", project.directSolids],
    ["Components", project.componentInstances],
    ["Dimensions", project.dimensions],
    ["Annotations", project.annotations],
    ["Room tags", project.roomTags],
    ["Section callouts", project.sectionCallouts],
  ];
  return project.levels.map((level) => ({
    id: level.id,
    name: level.name,
    kind: "level",
    children: groups.flatMap(([name, entities]) => {
      const children = entities
        .filter((entity) => entity.levelId === level.id)
        .map((entity) => ({
          id: entity.id,
          name: entity.name,
          kind: "entity" as const,
          children: [],
        }));
      return children.length
        ? [
            {
              id: `${level.id}:${name}`,
              name,
              kind: "group" as const,
              children,
            },
          ]
        : [];
    }),
  }));
}

export function setTagVisibility(
  project: Project,
  tagId: string,
  visible: boolean,
  isolate = false,
): Project {
  if (!project.authoring.tags.some(({ id }) => id === tagId))
    throw new Error("Tag does not exist.");
  const next = clone(project);
  next.authoring.tags = next.authoring.tags.map((tag) => ({
    ...tag,
    visible: isolate
      ? tag.id === tagId
      : tag.id === tagId
        ? visible
        : tag.visible,
  }));
  return next;
}

export function createTag(
  project: Project,
  name: string,
  entityIds: string[],
): Project {
  if (project.authoring.tags.length >= AUTHORING_LIMITS.tags)
    throw new Error("Tag limit reached.");
  if (
    entityIds.length > AUTHORING_LIMITS.tagEntities ||
    new Set(entityIds).size !== entityIds.length
  )
    throw new Error("Tag entity selection is invalid or too large.");
  const known = allEntityIds(project);
  if (entityIds.some((id) => !known.has(id)))
    throw new Error("Tag references an unknown entity.");
  const normalized = boundedName(name, "Tag name");
  const id = stableId(
    "tag",
    `${normalized}\0${entityIds.slice().sort().join("\0")}`,
  );
  if (
    project.authoring.tags.some(
      (tag) => tag.id === id || tag.name === normalized,
    )
  )
    throw new Error("Tag already exists.");
  const next = clone(project);
  next.authoring.tags.push({
    id,
    name: normalized,
    visible: true,
    entityIds: [...entityIds].sort(),
  });
  return next;
}

export function tagSelection(project: Project, tagId: string): string[] {
  const tag = project.authoring.tags.find(({ id }) => id === tagId);
  if (!tag) throw new Error("Tag does not exist.");
  return tag.entityIds.slice(0, AUTHORING_LIMITS.selection);
}

export function saveScene(
  project: Project,
  name: string,
  selectedEntityIds: string[] = [],
): Project {
  if (project.authoring.scenes.length >= AUTHORING_LIMITS.scenes)
    throw new Error("Scene limit reached.");
  if (selectedEntityIds.length > AUTHORING_LIMITS.selection)
    throw new Error("Scene selection limit exceeded.");
  const camera = project.visualization.cameras.find(
    ({ id }) => id === project.visualization.activeCameraId,
  );
  if (!camera) throw new Error("Active camera does not exist.");
  const normalized = boundedName(name, "Scene name");
  const id = stableId("scene", normalized);
  const scene: AuthoringScene = {
    id,
    name: normalized,
    camera: clone(camera),
    style: clone(project.authoring.style),
    sectionPlanes: clone(project.authoring.sectionPlanes),
    visibleTagIds: project.authoring.tags
      .filter(({ visible }) => visible)
      .map(({ id }) => id)
      .sort(),
    selectedEntityIds: [...selectedEntityIds].sort(),
  };
  const next = clone(project);
  const index = next.authoring.scenes.findIndex((item) => item.id === id);
  if (index >= 0) next.authoring.scenes[index] = scene;
  else next.authoring.scenes.push(scene);
  next.authoring.activeSceneId = id;
  return next;
}

export function activateScene(
  project: Project,
  sceneId: string,
): { project: Project; selection: string[] } {
  const scene = project.authoring.scenes.find(({ id }) => id === sceneId);
  if (!scene) throw new Error("Scene does not exist.");
  if (scene.sectionPlanes.length > AUTHORING_LIMITS.sectionPlanes)
    throw new Error("Scene section-plane limit exceeded.");
  const next = clone(project);
  const cameraIndex = next.visualization.cameras.findIndex(
    ({ id }) => id === scene.camera.id,
  );
  if (cameraIndex >= 0)
    next.visualization.cameras[cameraIndex] = clone(scene.camera);
  else next.visualization.cameras.push(clone(scene.camera));
  next.visualization.activeCameraId = scene.camera.id;
  next.authoring.style = clone(scene.style);
  next.authoring.sectionPlanes = clone(scene.sectionPlanes);
  next.authoring.tags = next.authoring.tags.map((tag) => ({
    ...tag,
    visible: scene.visibleTagIds.includes(tag.id),
  }));
  next.authoring.activeSceneId = scene.id;
  return {
    project: next,
    selection: scene.selectedEntityIds.filter((id) =>
      allEntityIds(next).has(id),
    ),
  };
}

export type TransformInput = {
  translation: Vec3;
  rotationDegrees: number;
  scale: Vec3;
};
const validateTransform = (input: TransformInput) => ({
  translation: vector(input.translation, "Translation"),
  rotationDegrees: finite(input.rotationDegrees, "Rotation", 360_000),
  scale: input.scale.map((value, index) => {
    finite(value, `Scale ${index}`, AUTHORING_LIMITS.scale);
    if (Math.abs(value) < 0.000001) throw new Error("Scale cannot be zero.");
    return value;
  }) as Vec3,
});
const transformRecipe = (
  source: GeometryRecipe,
  input: TransformInput,
): GeometryRecipe => ({
  kind: "transform",
  source: clone(source),
  translation: input.translation,
  rotationY: (input.rotationDegrees * Math.PI) / 180,
  scale: input.scale,
});
const transformSolid = (
  solid: DirectSolid,
  input: TransformInput,
  id = solid.id,
): DirectSolid => {
  const recipe = transformRecipe(solid.geometry.recipe, input);
  return {
    ...clone(solid),
    id,
    name: id === solid.id ? solid.name : `${solid.name} copy`,
    geometry: {
      bodyId: id,
      revision: solid.geometry.revision + 1,
      recipeHash: hashGeometryRecipe(recipe),
      recipe,
    },
  };
};

export function transformEntities(
  project: Project,
  ids: string[],
  input: TransformInput,
  copy = false,
): Project {
  const valid = validateTransform(input);
  if (
    !ids.length ||
    ids.length > AUTHORING_LIMITS.selection ||
    new Set(ids).size !== ids.length
  )
    throw new Error("Transform selection is invalid.");
  const next = clone(project);
  for (const id of ids) {
    const solid = project.directSolids.find((item) => item.id === id);
    const instance = project.componentInstances.find((item) => item.id === id);
    if (!solid && !instance)
      throw new Error(
        "Transform supports direct solids and component instances only.",
      );
    if (solid) {
      const value = transformSolid(
        solid,
        valid,
        copy
          ? stableId(
              "copy",
              `${id}\0${revision(project)}\0${JSON.stringify(valid)}`,
            )
          : id,
      );
      if (
        copy &&
        (next.directSolids.some(({ id }) => id === value.id) ||
          next.componentInstances.some(({ id }) => id === value.id))
      )
        throw new Error("Deterministic copy already exists.");
      if (copy) next.directSolids.push(value);
      else
        next.directSolids[
          next.directSolids.findIndex((item) => item.id === id)
        ] = value;
    } else if (instance) {
      const value: ComponentInstance = {
        ...clone(instance),
        id: copy
          ? stableId(
              "copy",
              `${id}\0${revision(project)}\0${JSON.stringify(valid)}`,
            )
          : id,
        name: copy ? `${instance.name} copy` : instance.name,
        position: instance.position.map(
          (value, index) => value + valid.translation[index],
        ) as Vec3,
        rotation: instance.rotation + (valid.rotationDegrees * Math.PI) / 180,
        scale: instance.scale.map(
          (value, index) => value * valid.scale[index],
        ) as Vec3,
      };
      if (
        copy &&
        (next.directSolids.some(({ id }) => id === value.id) ||
          next.componentInstances.some(({ id }) => id === value.id))
      )
        throw new Error("Deterministic copy already exists.");
      if (copy) next.componentInstances.push(value);
      else
        next.componentInstances[
          next.componentInstances.findIndex((item) => item.id === id)
        ] = value;
    }
  }
  return next;
}

export function createArray(
  project: Project,
  id: string,
  kind: "linear" | "radial",
  count: number,
  step: Vec3 | number,
): Project {
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > AUTHORING_LIMITS.arrayCopies
  )
    throw new Error(`Array count must be 2–${AUTHORING_LIMITS.arrayCopies}.`);
  let next = project;
  for (let index = 1; index < count; index++) {
    const translation: Vec3 =
      kind === "linear"
        ? vector(
            (step as Vec3).map((value) => value * index) as Vec3,
            "Array step",
          )
        : [0, 0, 0];
    const rotationDegrees =
      kind === "radial"
        ? finite(step as number, "Array angle", 360) * index
        : 0;
    const solidCount = next.directSolids.length;
    const instanceCount = next.componentInstances.length;
    next = transformEntities(
      next,
      [id],
      { translation, rotationDegrees, scale: [1, 1, 1] },
      true,
    );
    const source =
      next.directSolids.length > solidCount
        ? next.directSolids[next.directSolids.length - 1]
        : next.componentInstances.length > instanceCount
          ? next.componentInstances[next.componentInstances.length - 1]
          : undefined;
    if (source) {
      source.id = stableId(
        "array",
        `${id}\0${kind}\0${count}\0${JSON.stringify(step)}\0${index}`,
      );
      if ("geometry" in source) source.geometry.bodyId = source.id;
    }
  }
  return next;
}

export type BooleanPreview = {
  id: string;
  projectId: string;
  projectRevision: string;
  operation: "union" | "subtract" | "intersect";
  leftId: string;
  rightId: string;
  result: DirectSolid;
};
export type BooleanSolidEngine = {
  evaluate(
    operation: BooleanPreview["operation"],
    left: DirectSolid,
    right: DirectSolid,
  ): DirectSolid;
};
export function previewBoolean(
  project: Project,
  operation: BooleanPreview["operation"],
  leftId: string,
  rightId: string,
  engine: BooleanSolidEngine,
): BooleanPreview {
  if (leftId === rightId) throw new Error("Boolean operands must differ.");
  const left = project.directSolids.find(({ id }) => id === leftId);
  const right = project.directSolids.find(({ id }) => id === rightId);
  if (!left || !right)
    throw new Error("Boolean operands must be direct solids.");
  const result = clone(engine.evaluate(operation, clone(left), clone(right)));
  const points = [result?.profile, ...(result?.holes ?? [])].flat();
  if (
    !result?.geometry ||
    !Number.isFinite(result.height) ||
    Math.abs(result.height) > AUTHORING_LIMITS.coordinate ||
    result.profile.length < 3 ||
    points.length > AUTHORING_LIMITS.solidPoints ||
    points.some(
      (point) =>
        !Array.isArray(point) ||
        point.length !== 3 ||
        point.some(
          (coordinate) =>
            !Number.isFinite(coordinate) ||
            Math.abs(coordinate) > AUTHORING_LIMITS.coordinate,
        ),
    )
  )
    throw new Error("Boolean engine returned an invalid or unbounded solid.");
  const recipe: GeometryRecipe = {
    kind: "boolean",
    operation,
    left: clone(left.geometry.recipe),
    right: clone(right.geometry.recipe),
  };
  result.id = stableId(
    "boolean",
    `${operation}\0${leftId}\0${rightId}\0${revision(project)}`,
  );
  result.name = `${operation} result`;
  result.geometry = {
    bodyId: result.id,
    revision: 1,
    recipeHash: hashGeometryRecipe(recipe),
    recipe,
  };
  return {
    id: stableId("preview", result.id),
    projectId: project.id,
    projectRevision: revision(project),
    operation,
    leftId,
    rightId,
    result,
  };
}
export function applyBoolean(
  project: Project,
  preview: BooleanPreview,
): Project {
  if (
    preview.projectId !== project.id ||
    preview.projectRevision !== revision(project)
  )
    throw new Error("Boolean preview is stale.");
  if (
    !project.directSolids.some(({ id }) => id === preview.leftId) ||
    !project.directSolids.some(({ id }) => id === preview.rightId)
  )
    throw new Error("Boolean operands changed.");
  const next = clone(project);
  next.directSolids = next.directSolids.filter(
    ({ id }) => id !== preview.leftId && id !== preview.rightId,
  );
  next.directSolids.push(clone(preview.result));
  return next;
}

export const LOCAL_CATALOG: ReadonlyArray<{
  id: string;
  name: string;
  category: string;
  definition: ComponentDefinition;
}> = [
  {
    id: "asset-chair",
    name: "Studio chair",
    category: "Furniture",
    definition: { id: "catalog-chair", name: "Studio chair", solids: [] },
  },
  {
    id: "asset-tree",
    name: "Courtyard tree",
    category: "Landscape",
    definition: { id: "catalog-tree", name: "Courtyard tree", solids: [] },
  },
  {
    id: "asset-person",
    name: "Scale figure",
    category: "Entourage",
    definition: { id: "catalog-person", name: "Scale figure", solids: [] },
  },
];
export function searchCatalog(
  query: string,
  favorites: Set<string> = new Set(),
) {
  const normalized = query.trim().toLocaleLowerCase();
  return LOCAL_CATALOG.filter(
    (asset) =>
      (!normalized ||
        `${asset.name} ${asset.category}`
          .toLocaleLowerCase()
          .includes(normalized)) &&
      (!favorites.size || favorites.has(asset.id)),
  ).slice(0, AUTHORING_LIMITS.catalogAssets);
}
export function placeCatalogAsset(
  project: Project,
  assetId: string,
  position: Vec3,
  favorite = false,
): Project {
  const asset = LOCAL_CATALOG.find(({ id }) => id === assetId);
  if (!asset) throw new Error("Catalog asset does not exist.");
  vector(position, "Placement");
  if (project.authoring.embeddedAssets.length >= AUTHORING_LIMITS.catalogAssets)
    throw new Error("Embedded asset limit reached.");
  const next = clone(project);
  if (!next.componentDefinitions.some(({ id }) => id === asset.definition.id))
    next.componentDefinitions.push(clone(asset.definition));
  const id = stableId(
    "instance",
    `${asset.id}\0${JSON.stringify(position)}\0${revision(project)}`,
  );
  if (next.componentInstances.some((item) => item.id === id))
    throw new Error(
      "Asset is already placed at this position for this revision.",
    );
  next.componentInstances.push({
    id,
    name: asset.name,
    definitionId: asset.definition.id,
    position,
    rotation: 0,
    scale: [1, 1, 1],
    levelId: project.activeLevelId,
  });
  const embedded = next.authoring.embeddedAssets.find(
    ({ id }) => id === asset.id,
  );
  if (embedded) embedded.favorite = favorite;
  else
    next.authoring.embeddedAssets.push({
      id: asset.id,
      name: asset.name,
      category: asset.category,
      definitionId: asset.definition.id,
      favorite,
    });
  return next;
}
