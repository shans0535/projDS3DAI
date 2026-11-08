import type { Project, SkpSceneSemantics, Vec3 } from "./model";

export const SKP_PROTOCOL = "formai.skp-adapter/1" as const;
export const SKP_LIMITS = {
  nodes: 100_000,
  depth: 32,
  tags: 10_000,
  definitions: 10_000,
  scenes: 1_000,
  styles: 1_000,
  sectionPlanes: 1_000,
  materials: 10_000,
  vertices: 2_000_000,
  faces: 1_000_000,
  diagnostics: 1_000,
  stringLength: 4_096,
  payloadBytes: 128 * 1024 * 1024,
  timeoutMs: 60_000,
} as const;

export type SkpOperation = "import" | "export";
export type SkpCapabilities = {
  protocol: typeof SKP_PROTOCOL;
  providerId: string;
  adapterVersion: string;
  skpVersions: string[];
  operations: SkpOperation[];
  features: Array<
    | "tags"
    | "groups"
    | "components"
    | "scenes"
    | "styles"
    | "section-planes"
    | "materials"
  >;
  license: {
    state: "licensed" | "unlicensed" | "expired" | "unknown";
    message: string;
  };
  limits: typeof SKP_LIMITS;
};
export type SkpMesh = { vertices: Vec3[]; faces: number[][] };
export type SkpNode = {
  id: string;
  kind: "group" | "component-instance" | "mesh";
  name: string;
  tagId?: string;
  visible: boolean;
  materialId?: string;
  transform: number[];
  definitionId?: string;
  mesh?: SkpMesh;
  children: SkpNode[];
};
export type SkpDiagnostic = {
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
  nodeId?: string;
};
export type SkpJobRequest = {
  protocol: typeof SKP_PROTOCOL;
  operation: SkpOperation;
  jobId: string;
  projectId: string;
  projectRevision: string;
  path: string;
  sourceSha256: string;
  timeoutMs: number;
  limits: typeof SKP_LIMITS;
};
export type SkpManifest = {
  protocol: typeof SKP_PROTOCOL;
  operation: SkpOperation;
  jobId: string;
  projectId: string;
  projectRevision: string;
  skpVersion: string;
  input: { path: string; sha256: string };
  output: { path: string; sha256: string };
  scene: SkpSceneSemantics & { roots: SkpNode[] };
  diagnostics: SkpDiagnostic[];
  provenance: {
    providerId: string;
    adapterVersion: string;
    completedAt: string;
    durationMs: number;
  };
};
export type SkpQualificationProfile = {
  protocol: typeof SKP_PROTOCOL;
  profileVersion: 1;
  requiredOperations: SkpOperation[];
  requiredFeatures: SkpCapabilities["features"];
  fixturePolicy: "licensed-user-supplied";
  assertions: string[];
};
export const SKP_QUALIFICATION_PROFILE: SkpQualificationProfile = {
  protocol: SKP_PROTOCOL,
  profileVersion: 1,
  requiredOperations: ["import", "export"],
  requiredFeatures: [
    "tags",
    "groups",
    "components",
    "scenes",
    "styles",
    "section-planes",
    "materials",
  ],
  fixturePolicy: "licensed-user-supplied",
  assertions: [
    "manifest-hashes",
    "stable-identities",
    "nested-transform-fidelity",
    "visibility-material-fidelity",
    "scene-style-section-fidelity",
    "round-trip",
    "timeout-cancellation",
    "resource-bounds",
  ],
};

const text = (value: unknown, label: string) => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > SKP_LIMITS.stringLength ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(`SKP ${label} is invalid`);
  return value;
};
const hash = (value: unknown, label: string) => {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new Error(`SKP ${label} SHA-256 is invalid`);
  return value;
};
const finiteVec = (value: unknown): value is Vec3 =>
  Array.isArray(value) &&
  value.length === 3 &&
  value.every((entry) => typeof entry === "number" && Number.isFinite(entry));

export function validateSkpCapabilities(
  value: SkpCapabilities,
  operation?: SkpOperation,
) {
  if (value?.protocol !== SKP_PROTOCOL)
    throw new Error("SKP adapter protocol is incompatible");
  text(value.providerId, "provider id");
  text(value.adapterVersion, "adapter version");
  if (value.license?.state !== "licensed")
    throw new Error(
      `SKP adapter is not licensed (${value.license?.state ?? "unknown"})`,
    );
  if (
    !Array.isArray(value.skpVersions) ||
    !value.skpVersions.length ||
    value.skpVersions.length > 64
  )
    throw new Error("SKP version advertisement is invalid");
  if (
    !Array.isArray(value.operations) ||
    value.operations.some((item) => item !== "import" && item !== "export") ||
    (operation && !value.operations.includes(operation))
  )
    throw new Error(
      `SKP adapter does not advertise ${operation ?? "valid operations"}`,
    );
  if (
    !Array.isArray(value.features) ||
    value.features.some(
      (item) => !SKP_QUALIFICATION_PROFILE.requiredFeatures.includes(item),
    )
  )
    throw new Error("SKP feature advertisement is invalid");
  if (
    !value.limits ||
    Object.keys(SKP_LIMITS).some(
      (key) =>
        value.limits[key as keyof typeof SKP_LIMITS] !==
        SKP_LIMITS[key as keyof typeof SKP_LIMITS],
    )
  )
    throw new Error("SKP adapter limits do not match the contract");
  return value;
}

export function validateSkpManifest(
  value: SkpManifest,
  capabilities: SkpCapabilities,
  expected: {
    operation: SkpOperation;
    jobId: string;
    projectId: string;
    projectRevision: string;
  },
) {
  validateSkpCapabilities(capabilities, expected.operation);
  if (
    value?.protocol !== SKP_PROTOCOL ||
    value.operation !== expected.operation ||
    value.jobId !== expected.jobId ||
    value.projectId !== expected.projectId ||
    value.projectRevision !== expected.projectRevision
  )
    throw new Error("SKP adapter returned a stale or incompatible manifest");
  if (
    value.provenance?.providerId !== capabilities.providerId ||
    value.provenance?.adapterVersion !== capabilities.adapterVersion
  )
    throw new Error("SKP adapter provenance does not match advertisement");
  if (!capabilities.skpVersions.includes(value.skpVersion))
    throw new Error("SKP version was not advertised");
  hash(value.input?.sha256, "input");
  hash(value.output?.sha256, "output");
  if (
    !Array.isArray(value.diagnostics) ||
    value.diagnostics.length > SKP_LIMITS.diagnostics
  )
    throw new Error("SKP diagnostics exceed bounds");
  validateSkpScene(value.scene);
  return value;
}

export function validateSkpScene(scene: SkpManifest["scene"]) {
  if (!scene || scene.version !== 1 || !Array.isArray(scene.roots))
    throw new Error("SKP scene graph is invalid");
  for (const [items, maximum, label] of [
    [scene.tags, SKP_LIMITS.tags, "tags"],
    [scene.definitions, SKP_LIMITS.definitions, "definitions"],
    [scene.pages, SKP_LIMITS.scenes, "pages"],
    [scene.styles, SKP_LIMITS.styles, "styles"],
    [scene.sectionPlanes, SKP_LIMITS.sectionPlanes, "section planes"],
    [scene.materialMappings, SKP_LIMITS.materials, "materials"],
  ] as const)
    if (!Array.isArray(items) || items.length > maximum)
      throw new Error(`SKP ${label} exceed bounds`);
  const ids = new Set<string>();
  let nodes = 0;
  let vertices = 0;
  let faces = 0;
  const visit = (node: SkpNode, depth: number) => {
    nodes += 1;
    if (nodes > SKP_LIMITS.nodes || depth > SKP_LIMITS.depth)
      throw new Error("SKP scene graph exceeds bounds");
    text(node.id, "node id");
    text(node.name, "node name");
    if (ids.has(node.id)) throw new Error("SKP node ids must be unique");
    ids.add(node.id);
    if (
      !Array.isArray(node.transform) ||
      node.transform.length !== 16 ||
      node.transform.some((entry) => !Number.isFinite(entry))
    )
      throw new Error("SKP node transform is invalid");
    if (!Array.isArray(node.children))
      throw new Error("SKP node children are invalid");
    if (node.mesh) {
      vertices += node.mesh.vertices.length;
      faces += node.mesh.faces.length;
      if (
        vertices > SKP_LIMITS.vertices ||
        faces > SKP_LIMITS.faces ||
        !node.mesh.vertices.every(finiteVec) ||
        node.mesh.faces.some(
          (face) =>
            face.length < 3 ||
            face.some(
              (index) =>
                !Number.isInteger(index) ||
                index < 0 ||
                index >= node.mesh!.vertices.length,
            ),
        )
      )
        throw new Error("SKP mesh exceeds bounds or is invalid");
    }
    node.children.forEach((child) => visit(child, depth + 1));
  };
  scene.roots.forEach((node) => visit(node, 1));
  return scene;
}

export interface SkpTransport {
  capabilities(signal?: AbortSignal): Promise<SkpCapabilities>;
  run(
    request: {
      operation: SkpOperation;
      jobId: string;
      path: string;
      project: Project;
      sourceSha256: string;
      scene?: SkpManifest["scene"];
    },
    signal?: AbortSignal,
  ): Promise<SkpManifest>;
}
export class FakeSkpTransport implements SkpTransport {
  constructor(
    public capability: SkpCapabilities,
    public manifest: SkpManifest,
    public delayMs = 0,
  ) {}
  async capabilities() {
    return structuredClone(this.capability);
  }
  async run(
    _request: Parameters<SkpTransport["run"]>[0],
    signal?: AbortSignal,
  ) {
    if (this.delayMs)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.delayMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(
              signal.reason ?? new DOMException("Cancelled", "AbortError"),
            );
          },
          { once: true },
        );
      });
    return structuredClone(this.manifest);
  }
}
export async function runSkpJob(
  transport: SkpTransport,
  request: Parameters<SkpTransport["run"]>[0],
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
) {
  const controller = new AbortController();
  const relay = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", relay, { once: true });
  const timer = setTimeout(
    () =>
      controller.abort(
        new DOMException("SKP adapter timed out", "TimeoutError"),
      ),
    Math.min(options.timeoutMs ?? SKP_LIMITS.timeoutMs, SKP_LIMITS.timeoutMs),
  );
  try {
    const capabilities = validateSkpCapabilities(
      await transport.capabilities(controller.signal),
      request.operation,
    );
    const manifest = await transport.run(request, controller.signal);
    return validateSkpManifest(manifest, capabilities, {
      operation: request.operation,
      jobId: request.jobId,
      projectId: request.project.id,
      projectRevision: request.project.updatedAt,
    });
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", relay);
  }
}
