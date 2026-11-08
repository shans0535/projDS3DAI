import type {
  IfcDistributionSystem,
  IfcMaterialAssociation,
  IfcPropertyTemplate,
  IfcQuantityMapping,
  Project,
} from "./model";

export const OPENBIM_AUTHORING_LIMITS = {
  items: 4096,
  fields: 256,
  text: 512,
  connectionsPerPort: 64,
  changes: 10_000,
} as const;

export type OpenBimDiagnostic = {
  code: string;
  severity: "error" | "warning" | "info";
  path: string;
  message: string;
};
export type OpenBimProfile =
  "reference-view" | "design-transfer" | "coordination";
export type OpenBimChange = {
  path: string;
  kind: "add" | "remove" | "replace";
  before?: unknown;
  after?: unknown;
};
export type OpenBimChangeSet = {
  schemaVersion: 1;
  baseProjectId: string;
  baseRevision: string;
  targetRevision: string;
  changes: OpenBimChange[];
  provenance: { algorithm: "formai.openbim-delta/1"; deterministic: true };
};

const text = (value: unknown) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= OPENBIM_AUTHORING_LIMITS.text;
const productIds = (project: Project) =>
  new Set(
    [
      project.walls,
      project.slabs,
      project.roofs,
      project.openings,
      project.rooms,
      project.stairs,
      project.columns,
      project.beams,
      project.directSolids,
      project.componentInstances,
    ]
      .flat()
      .map(({ id }) => id),
  );
const diagnostic = (
  code: string,
  severity: OpenBimDiagnostic["severity"],
  path: string,
  message: string,
): OpenBimDiagnostic => ({ code, severity, path, message });

export function validateOpenBimAuthoring(
  project: Project,
): OpenBimDiagnostic[] {
  const result: OpenBimDiagnostic[] = [];
  const products = productIds(project);
  const taskIds = new Set(
    (project.schedules ?? []).flatMap(({ tasks }) => tasks.map(({ id }) => id)),
  );
  const templates = project.propertyTemplates ?? [];
  const mappings = project.quantityMappings ?? [];
  const materials = project.materialAssociations ?? [];
  const systems = project.distributionSystems ?? [];
  const collections: Array<[string, Array<{ id: string }>]> = [
    ["propertyTemplates", templates],
    ["quantityMappings", mappings],
    ["materialAssociations", materials],
    ["distributionSystems", systems],
    ["zones", project.zones ?? []],
    ["documents", project.documents ?? []],
    ["schedules", project.schedules ?? []],
  ];
  for (const [name, items] of collections) {
    if (items.length > OPENBIM_AUTHORING_LIMITS.items)
      result.push(
        diagnostic(
          "LIMIT_ITEMS",
          "error",
          `/${name}`,
          `${name} exceeds ${OPENBIM_AUTHORING_LIMITS.items} items`,
        ),
      );
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (!text(item.id))
        result.push(
          diagnostic(
            "INVALID_ID",
            "error",
            `/${name}/${index}/id`,
            "A bounded non-empty id is required",
          ),
        );
      else if (seen.has(item.id))
        result.push(
          diagnostic(
            "DUPLICATE_ID",
            "error",
            `/${name}/${index}/id`,
            `Duplicate id ${item.id}`,
          ),
        );
      seen.add(item.id);
    });
  }
  const templateIds = new Set(templates.map(({ id }) => id));
  templates.forEach((template, index) => {
    if (!text(template.name) || !text(template.applicableEntity))
      result.push(
        diagnostic(
          "INVALID_TEMPLATE",
          "error",
          `/propertyTemplates/${index}`,
          "Template name and applicable entity must be bounded text",
        ),
      );
    if (template.properties.length > OPENBIM_AUTHORING_LIMITS.fields)
      result.push(
        diagnostic(
          "LIMIT_TEMPLATE_PROPERTIES",
          "error",
          `/propertyTemplates/${index}/properties`,
          "Property template exceeds the field limit",
        ),
      );
  });
  project.propertySets.forEach((set, index) => {
    if (set.templateId && !templateIds.has(set.templateId))
      result.push(
        diagnostic(
          "UNKNOWN_TEMPLATE",
          "error",
          `/propertySets/${index}/templateId`,
          `Unknown property template ${set.templateId}`,
        ),
      );
  });
  mappings.forEach((mapping, index) => {
    if (
      !text(mapping.name) ||
      !text(mapping.productKind) ||
      mapping.quantities.length > OPENBIM_AUTHORING_LIMITS.fields
    )
      result.push(
        diagnostic(
          "INVALID_QUANTITY_MAPPING",
          "error",
          `/quantityMappings/${index}`,
          "Quantity mapping is malformed or exceeds limits",
        ),
      );
    mapping.quantities.forEach((quantity, qIndex) => {
      if (quantity.source === "authored" && !text(quantity.authoredProperty))
        result.push(
          diagnostic(
            "MISSING_AUTHORED_SOURCE",
            "error",
            `/quantityMappings/${index}/quantities/${qIndex}`,
            "Authored quantities require a property name",
          ),
        );
    });
  });
  materials.forEach((association, index) => {
    if (!products.has(association.productId))
      result.push(
        diagnostic(
          "UNKNOWN_PRODUCT",
          "error",
          `/materialAssociations/${index}/productId`,
          `Unknown product ${association.productId}`,
        ),
      );
    if (
      !association.materials.length ||
      association.materials.length > OPENBIM_AUTHORING_LIMITS.fields
    )
      result.push(
        diagnostic(
          "INVALID_MATERIAL_SET",
          "error",
          `/materialAssociations/${index}/materials`,
          "Material association requires a bounded material set",
        ),
      );
    association.materials.forEach((material, materialIndex) => {
      if (
        !text(material.name) ||
        (material.thickness !== undefined &&
          (!Number.isFinite(material.thickness) || material.thickness <= 0))
      )
        result.push(
          diagnostic(
            "INVALID_MATERIAL",
            "error",
            `/materialAssociations/${index}/materials/${materialIndex}`,
            "Material name and optional positive finite thickness are required",
          ),
        );
    });
  });
  validateSystems(systems, products, result);
  (project.zones ?? []).forEach((zone, index) =>
    [...(zone.productIds ?? []), ...(zone.spaceIds ?? [])].forEach((id) => {
      if (!products.has(id))
        result.push(
          diagnostic(
            "UNKNOWN_ZONE_MEMBER",
            "error",
            `/zones/${index}`,
            `Unknown zone member ${id}`,
          ),
        );
    }),
  );
  (project.schedules ?? []).forEach((schedule, scheduleIndex) => {
    const local = new Set(schedule.tasks.map(({ id }) => id));
    schedule.tasks.forEach((task, taskIndex) => {
      (task.productIds ?? []).forEach((id) => {
        if (!products.has(id))
          result.push(
            diagnostic(
              "UNKNOWN_TASK_PRODUCT",
              "error",
              `/schedules/${scheduleIndex}/tasks/${taskIndex}`,
              `Unknown task product ${id}`,
            ),
          );
      });
      (task.predecessorIds ?? []).forEach((id) => {
        if (!local.has(id) || id === task.id)
          result.push(
            diagnostic(
              "INVALID_TASK_PREDECESSOR",
              "error",
              `/schedules/${scheduleIndex}/tasks/${taskIndex}`,
              `Invalid predecessor ${id}`,
            ),
          );
      });
    });
    if (hasTaskCycle(schedule.tasks))
      result.push(
        diagnostic(
          "TASK_CYCLE",
          "error",
          `/schedules/${scheduleIndex}/tasks`,
          "Task predecessor graph contains a cycle",
        ),
      );
  });
  (project.documents ?? []).forEach((document, index) => {
    (document.productIds ?? []).forEach((id) => {
      if (!products.has(id))
        result.push(
          diagnostic(
            "UNKNOWN_DOCUMENT_PRODUCT",
            "error",
            `/documents/${index}`,
            `Unknown document product ${id}`,
          ),
        );
    });
    (document.taskIds ?? []).forEach((id) => {
      if (!taskIds.has(id))
        result.push(
          diagnostic(
            "UNKNOWN_DOCUMENT_TASK",
            "error",
            `/documents/${index}`,
            `Unknown document task ${id}`,
          ),
        );
    });
  });
  return result.sort(
    (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
  );
}

function validateSystems(
  systems: IfcDistributionSystem[],
  products: Set<string>,
  result: OpenBimDiagnostic[],
) {
  const ports = new Map<
    string,
    { system: number; port: IfcDistributionSystem["ports"][number] }
  >();
  systems.forEach((system, systemIndex) =>
    system.ports.forEach((port, portIndex) => {
      if (ports.has(port.id))
        result.push(
          diagnostic(
            "DUPLICATE_PORT",
            "error",
            `/distributionSystems/${systemIndex}/ports/${portIndex}/id`,
            `Duplicate port ${port.id}`,
          ),
        );
      ports.set(port.id, { system: systemIndex, port });
      if (port.productId && !products.has(port.productId))
        result.push(
          diagnostic(
            "UNKNOWN_PORT_PRODUCT",
            "error",
            `/distributionSystems/${systemIndex}/ports/${portIndex}`,
            `Unknown product ${port.productId}`,
          ),
        );
      if (
        (port.connectedPortIds ?? []).length >
        OPENBIM_AUTHORING_LIMITS.connectionsPerPort
      )
        result.push(
          diagnostic(
            "LIMIT_PORT_CONNECTIONS",
            "error",
            `/distributionSystems/${systemIndex}/ports/${portIndex}`,
            "Port exceeds connection limit",
          ),
        );
    }),
  );
  ports.forEach(({ system, port }) =>
    (port.connectedPortIds ?? []).forEach((target) => {
      const other = ports.get(target);
      const path = `/distributionSystems/${system}/ports/${port.id}`;
      if (!other)
        result.push(
          diagnostic(
            "UNKNOWN_CONNECTED_PORT",
            "error",
            path,
            `Unknown connected port ${target}`,
          ),
        );
      else if (target === port.id)
        result.push(
          diagnostic(
            "SELF_CONNECTED_PORT",
            "error",
            path,
            "A port cannot connect to itself",
          ),
        );
      else if (!(other.port.connectedPortIds ?? []).includes(port.id))
        result.push(
          diagnostic(
            "ASYMMETRIC_PORT_CONNECTION",
            "warning",
            path,
            `Connection to ${target} is not reciprocal`,
          ),
        );
    }),
  );
}

function hasTaskCycle(tasks: Array<{ id: string; predecessorIds?: string[] }>) {
  const graph = new Map(
    tasks.map((task) => [task.id, task.predecessorIds ?? []]),
  );
  const active = new Set<string>(),
    done = new Set<string>();
  const visit = (id: string): boolean => {
    if (active.has(id)) return true;
    if (done.has(id)) return false;
    active.add(id);
    if ((graph.get(id) ?? []).some(visit)) return true;
    active.delete(id);
    done.add(id);
    return false;
  };
  return tasks.some(({ id }) => visit(id));
}

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
};
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const TRACKED = [
  "propertyTemplates",
  "quantityMappings",
  "propertySets",
  "materialAssociations",
  "distributionSystems",
  "zones",
  "documents",
  "schedules",
  "baseQuantities",
] as const;
export function compareOpenBimProjects(
  base: Project,
  target: Project,
): OpenBimChangeSet {
  if (base.id !== target.id)
    throw new Error("Cannot compare openBIM data across projects");
  const changes: OpenBimChange[] = [];
  for (const collection of TRACKED) {
    const before = new Map(
      ((base[collection] ?? []) as Array<{ id: string }>).map((item) => [
        item.id,
        item,
      ]),
    );
    const after = new Map(
      ((target[collection] ?? []) as Array<{ id: string }>).map((item) => [
        item.id,
        item,
      ]),
    );
    for (const id of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const left = before.get(id),
        right = after.get(id),
        path = `/${collection}/${id}`;
      if (!left) changes.push({ path, kind: "add", after: canonical(right) });
      else if (!right)
        changes.push({ path, kind: "remove", before: canonical(left) });
      else if (!equal(left, right))
        changes.push({
          path,
          kind: "replace",
          before: canonical(left),
          after: canonical(right),
        });
      if (changes.length > OPENBIM_AUTHORING_LIMITS.changes)
        throw new Error(
          `OpenBIM delta exceeds ${OPENBIM_AUTHORING_LIMITS.changes} changes`,
        );
    }
  }
  return {
    schemaVersion: 1,
    baseProjectId: base.id,
    baseRevision: base.updatedAt,
    targetRevision: target.updatedAt,
    changes,
    provenance: { algorithm: "formai.openbim-delta/1", deterministic: true },
  };
}

export function applyOpenBimChangeSet(
  project: Project,
  changeSet: OpenBimChangeSet,
): Project {
  if (
    project.id !== changeSet.baseProjectId ||
    project.updatedAt !== changeSet.baseRevision
  )
    throw new Error(
      "OpenBIM change-set is stale or belongs to another project",
    );
  const next = structuredClone(project) as Project;
  for (const change of changeSet.changes) {
    const match = /^\/(\w+)\/([^/]+)$/.exec(change.path);
    if (!match || !TRACKED.includes(match[1] as (typeof TRACKED)[number]))
      throw new Error(`Unsupported openBIM change path ${change.path}`);
    const key = match[1] as (typeof TRACKED)[number],
      id = match[2];
    const items = (next[key] ?? []) as Array<{ id: string }>;
    const index = items.findIndex((item) => item.id === id);
    if (change.kind === "add" && index < 0)
      items.push(structuredClone(change.after) as { id: string });
    else if (
      change.kind === "remove" &&
      index >= 0 &&
      equal(items[index], change.before)
    )
      items.splice(index, 1);
    else if (
      change.kind === "replace" &&
      index >= 0 &&
      equal(items[index], change.before)
    )
      items[index] = structuredClone(change.after) as { id: string };
    else throw new Error(`OpenBIM merge conflict at ${change.path}`);
    (next as unknown as Record<string, unknown>)[key] = items.sort((a, b) =>
      a.id.localeCompare(b.id),
    );
  }
  next.updatedAt = changeSet.targetRevision;
  const errors = validateOpenBimAuthoring(next).filter(
    ({ severity }) => severity === "error",
  );
  if (errors.length)
    throw new Error(
      `OpenBIM merge rejected: ${errors[0].code} at ${errors[0].path}`,
    );
  return next;
}

export function diagnoseOpenBimProfile(
  project: Project,
  profile: OpenBimProfile,
): OpenBimDiagnostic[] {
  const result = validateOpenBimAuthoring(project);
  if (profile === "reference-view" && (project.schedules?.length ?? 0))
    result.push(
      diagnostic(
        "PROFILE_UNSUPPORTED_SCHEDULE_AUTHORING",
        "warning",
        "/schedules",
        "Reference View does not promise editable schedule authoring",
      ),
    );
  if (profile === "coordination" && (project.propertyTemplates?.length ?? 0))
    result.push(
      diagnostic(
        "PROFILE_PROPERTY_TEMPLATE_METADATA_ONLY",
        "info",
        "/propertyTemplates",
        "Coordination profile exchanges property templates as bounded FORM AI metadata",
      ),
    );
  if (!project.spatialHierarchy)
    result.push(
      diagnostic(
        "PROFILE_MISSING_SPATIAL_HIERARCHY",
        "warning",
        "/spatialHierarchy",
        "Profile preflight recommends explicit project/site/building/storey hierarchy",
      ),
    );
  return result.sort(
    (a, b) =>
      a.severity.localeCompare(b.severity) ||
      a.path.localeCompare(b.path) ||
      a.code.localeCompare(b.code),
  );
}

export type { IfcMaterialAssociation, IfcPropertyTemplate, IfcQuantityMapping };
