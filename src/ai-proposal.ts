import type { Project } from "./model";
import { applyModelTransaction, type ModelTransaction } from "./model-command";

export type ProposalImpact = {
  valid: boolean;
  error?: string;
  created: string[];
  changed: string[];
  deleted: string[];
  warnings: string[];
};

type NamedEntity = { id: string; name: string };

const entities = (project: Project): NamedEntity[] => [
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
];

export function analyzeProposal(
  project: Project,
  transaction: ModelTransaction,
): ProposalImpact {
  let sequence = 0;
  const result = applyModelTransaction(
    project,
    transaction,
    () => `proposal-preview-${sequence++}`,
  );
  if (!result.ok) {
    return {
      valid: false,
      error: result.error,
      created: [],
      changed: [],
      deleted: [],
      warnings: [],
    };
  }
  const before = new Map(
    entities(project).map((entity) => [entity.id, entity]),
  );
  const after = new Map(
    entities(result.project).map((entity) => [entity.id, entity]),
  );
  const created = [...after.values()]
    .filter((entity) => !before.has(entity.id))
    .map((entity) => entity.name);
  const deleted = [...before.values()]
    .filter((entity) => !after.has(entity.id))
    .map((entity) => entity.name);
  const changed = [...after.values()]
    .filter(
      (entity) =>
        before.has(entity.id) &&
        JSON.stringify(before.get(entity.id)) !== JSON.stringify(entity),
    )
    .map((entity) => entity.name);
  const warnings: string[] = [];
  if (deleted.length)
    warnings.push(
      `${deleted.length} existing element${deleted.length === 1 ? "" : "s"} will be deleted.`,
    );
  if (transaction.commands.length >= 20)
    warnings.push(
      "This is a large proposal; inspect every command before applying it.",
    );
  if (
    transaction.commands.some(
      (command) =>
        command.type === "move_entity" || command.type === "update_entity",
    )
  )
    warnings.push("Existing geometry or BIM properties will change.");
  return { valid: true, created, changed, deleted, warnings };
}
