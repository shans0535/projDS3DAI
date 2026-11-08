export const IFC_GEOMETRY_CONTRACT_VERSION = 1 as const;
export type IfcGeometryKind =
  | "mapped-item"
  | "tessellated"
  | "faceted-brep"
  | "advanced-brep"
  | "csg"
  | "swept-disk"
  | "sectioned-solid"
  | "surface-model"
  | "curve"
  | "representation-map";
export type IfcGeometryMode =
  "editable-native" | "immutable-exact" | "bounded-proxy";
export type IfcGeometryDiagnostic = {
  code: string;
  path: string;
  message: string;
};
export type Matrix4 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
export type IfcSourcePayloadV1 = {
  encoding: "step-fragment" | "binary";
  sha256: string;
  data: string;
};
export type IfcGeometryRepresentationV1 = {
  id: string;
  kind: IfcGeometryKind;
  units: "m" | "mm" | "ft" | "in";
  placementChain: readonly Matrix4[];
  georeference?: {
    crs: string;
    eastings: number;
    northings: number;
    orthogonalHeight: number;
    originShift: readonly [number, number, number];
  };
  tolerance: { linear: number; angularRadians: number; chord: number };
  capabilities: {
    nativeEditable: boolean;
    exactSourceAvailable: boolean;
    proxyAvailable: boolean;
  };
  source?: IfcSourcePayloadV1;
};
export type IfcGeometryDocumentV1 = {
  schemaVersion: 1;
  representations: readonly IfcGeometryRepresentationV1[];
};
export type IfcGeometryMigrationV0 = {
  schemaVersion: 0;
  items: readonly Omit<IfcGeometryRepresentationV1, "tolerance">[];
  tolerance: number;
};
export type IfcGeometrySelection = {
  mode?: IfcGeometryMode;
  representation?: Readonly<IfcGeometryRepresentationV1>;
  diagnostics: readonly IfcGeometryDiagnostic[];
};

const kinds: readonly IfcGeometryKind[] = [
  "mapped-item",
  "tessellated",
  "faceted-brep",
  "advanced-brep",
  "csg",
  "swept-disk",
  "sectioned-solid",
  "surface-model",
  "curve",
  "representation-map",
];
const units = { m: 1, mm: 0.001, ft: 0.3048, in: 0.0254 } as const;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const matrix = (value: unknown): value is Matrix4 =>
  Array.isArray(value) && value.length === 16 && value.every(finite);
const hash = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function parseIfcGeometryDocument(
  value: unknown,
): IfcGeometryDocumentV1 {
  if (!record(value) || value.schemaVersion !== IFC_GEOMETRY_CONTRACT_VERSION)
    throw new Error("Unsupported IFC geometry contract version");
  if (
    !Array.isArray(value.representations) ||
    !value.representations.length ||
    value.representations.length > 10_000
  )
    throw new Error("Geometry representations must contain 1 to 10000 items");
  const ids = new Set<string>();
  value.representations.forEach((item, index) => {
    const path = `/representations/${index}`;
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      !item.id ||
      item.id.length > 128 ||
      ids.has(item.id)
    )
      throw new Error(`Invalid or duplicate geometry id at ${path}`);
    ids.add(item.id);
    if (
      !kinds.includes(item.kind as IfcGeometryKind) ||
      !((item.units as string) in units)
    )
      throw new Error(`Invalid geometry kind or units at ${path}`);
    if (
      !Array.isArray(item.placementChain) ||
      item.placementChain.length > 64 ||
      !item.placementChain.every(matrix)
    )
      throw new Error(`Invalid placement chain at ${path}`);
    if (
      !record(item.tolerance) ||
      !finite(item.tolerance.linear) ||
      !finite(item.tolerance.angularRadians) ||
      !finite(item.tolerance.chord) ||
      item.tolerance.linear <= 0 ||
      item.tolerance.angularRadians <= 0 ||
      item.tolerance.chord <= 0
    )
      throw new Error(`Invalid deterministic tolerance at ${path}`);
    const capabilities = item.capabilities;
    if (
      !record(capabilities) ||
      ["nativeEditable", "exactSourceAvailable", "proxyAvailable"].some(
        (key) => typeof capabilities[key] !== "boolean",
      )
    )
      throw new Error(`Invalid capabilities at ${path}`);
    if (
      item.source !== undefined &&
      (!record(item.source) ||
        !["step-fragment", "binary"].includes(String(item.source.encoding)) ||
        !hash(item.source.sha256) ||
        typeof item.source.data !== "string")
    )
      throw new Error(`Invalid immutable source at ${path}`);
    if (
      item.georeference !== undefined &&
      (!record(item.georeference) ||
        typeof item.georeference.crs !== "string" ||
        !item.georeference.crs ||
        ![
          item.georeference.eastings,
          item.georeference.northings,
          item.georeference.orthogonalHeight,
        ].every(finite) ||
        !Array.isArray(item.georeference.originShift) ||
        item.georeference.originShift.length !== 3 ||
        !item.georeference.originShift.every(finite))
    )
      throw new Error(`Invalid georeference at ${path}`);
  });
  return structuredClone(value) as IfcGeometryDocumentV1;
}

export function migrateIfcGeometryDocument(
  value: unknown,
): IfcGeometryDocumentV1 {
  if (record(value) && value.schemaVersion === 1)
    return parseIfcGeometryDocument(value);
  if (
    !record(value) ||
    value.schemaVersion !== 0 ||
    !Array.isArray(value.items) ||
    !finite(value.tolerance) ||
    value.tolerance <= 0
  )
    throw new Error("No safe IFC geometry migration available");
  return parseIfcGeometryDocument({
    schemaVersion: 1,
    representations: value.items.map((item) => ({
      ...(record(item) ? item : {}),
      tolerance: {
        linear: value.tolerance as number,
        chord: value.tolerance as number,
        angularRadians: 1e-6,
      },
    })),
  });
}

export function selectIfcGeometryFallback(
  input: unknown,
  requireEdit: boolean,
): IfcGeometrySelection {
  let representation: IfcGeometryRepresentationV1;
  try {
    representation = parseIfcGeometryDocument({
      schemaVersion: 1,
      representations: [input],
    }).representations[0];
  } catch (error) {
    return {
      diagnostics: [
        {
          code: "INVALID_GEOMETRY",
          path: "/representation",
          message: error instanceof Error ? error.message : "Invalid geometry",
        },
      ],
    };
  }
  const c = representation.capabilities;
  if (c.nativeEditable)
    return { mode: "editable-native", representation, diagnostics: [] };
  if (!requireEdit && c.exactSourceAvailable && representation.source)
    return { mode: "immutable-exact", representation, diagnostics: [] };
  if (c.proxyAvailable)
    return {
      mode: "bounded-proxy",
      representation,
      diagnostics: [
        {
          code: "PROXY_FALLBACK",
          path: "/capabilities",
          message:
            "Exact editable geometry unavailable; bounded proxy selected",
        },
      ],
    };
  return {
    diagnostics: [
      {
        code: requireEdit ? "EDITABILITY_UNAVAILABLE" : "NO_SAFE_FALLBACK",
        path: "/capabilities",
        message:
          "Geometry cannot be represented without inventing editability or losing source fidelity",
      },
    ],
  };
}

export function composeIfcPlacement(
  representation: IfcGeometryRepresentationV1,
): {
  matrix: Matrix4;
  metresPerUnit: number;
  worldOriginMetres: readonly [number, number, number];
} {
  let out = [
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ] as unknown as number[];
  for (const next of representation.placementChain) {
    const result = Array<number>(16).fill(0);
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 4; col++)
        for (let k = 0; k < 4; k++)
          result[row * 4 + col] += out[row * 4 + k] * next[k * 4 + col];
    out = result;
  }
  const scale = units[representation.units];
  const geo = representation.georeference;
  const shift = geo?.originShift ?? [0, 0, 0];
  return {
    matrix: out as unknown as Matrix4,
    metresPerUnit: scale,
    worldOriginMetres: [
      ((geo?.eastings ?? 0) + shift[0]) * scale,
      ((geo?.northings ?? 0) + shift[1]) * scale,
      ((geo?.orthogonalHeight ?? 0) + shift[2]) * scale,
    ],
  };
}
