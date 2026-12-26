import { resolveComponentInstance } from "./component-formulas";
import type {
  ComponentInstance,
  ComponentSolid,
  DirectSolid,
  Project,
} from "./model";
import { groupMembers } from "./organise";
import {
  bake,
  instanceMatrix,
  invert,
  withRecipe,
  type Affine,
} from "./solid-ops";

/**
 * While a component is open, its solids stand in the project as ordinary
 * solids, so every tool works on them. Each edit is written back to the shared
 * definition straight away; the stand-ins are removed when it closes.
 */
export type ComponentSession = {
  instanceId: string;
  definitionId: string;
  name: string;
  matrix: Affine;
  outside: ReadonlySet<string>;
  sources: ReadonlyMap<string, { solid: ComponentSolid; hash: string }>;
};

// Undo history can bring stand-ins back after a session has closed.
const standIns = new Set<string>();

export const withoutStandIns = (project: Project): Project =>
  project.directSolids.some((item) => standIns.has(item.id))
    ? {
        ...project,
        directSolids: project.directSolids.filter(
          (item) => !standIns.has(item.id),
        ),
      }
    : project;
export const hasStandIns = (project: Project) =>
  project.directSolids.some((item) => standIns.has(item.id));

export const insideSession = (
  session: ComponentSession | null,
  project: Project,
  id: string,
) =>
  !session ||
  (!session.outside.has(id) &&
    project.directSolids.some((item) => item.id === id));

/** Which objects can be edited while a component or a group is open. */
export function reachable({
  component,
  openGroup,
  project,
}: {
  component: ComponentSession | null;
  openGroup: string | null;
  project: Project;
}): (id: string) => boolean {
  if (!project.authoring.groups?.some((group) => group.id === openGroup))
    return (id) => insideSession(component, project, id);
  const inside = new Set(groupMembers(project, openGroup!));
  // Doors and windows belong to their wall.
  for (const opening of project.openings)
    if (inside.has(opening.hostWallId)) inside.add(opening.id);
  return (id) => inside.has(id) && insideSession(component, project, id);
}

export function instanceSolids(
  project: Project,
  instance: ComponentInstance,
): DirectSolid[] {
  const definition = project.componentDefinitions.find(
    (item) => item.id === instance.definitionId,
  );
  if (!definition) return [];
  const resolved = resolveComponentInstance(definition, instance);
  const matrix = instanceMatrix(resolved);
  return resolved.solids.map((solid) => {
    const { heightFormula: _formula, ...plain } = solid;
    return withRecipe(
      { ...plain, id: crypto.randomUUID(), levelId: instance.levelId },
      bake(solid.geometry.recipe, matrix),
    );
  });
}

export function openSession(
  project: Project,
  instanceId: string,
): { project: Project; session: ComponentSession } | null {
  const instance = project.componentInstances.find(
    (item) => item.id === instanceId,
  );
  const definition = project.componentDefinitions.find(
    (item) => item.id === instance?.definitionId,
  );
  if (!instance || !definition?.solids.length) return null;
  const solids = instanceSolids(project, instance);
  solids.forEach((solid) => standIns.add(solid.id));
  return {
    project: { ...project, directSolids: [...project.directSolids, ...solids] },
    session: {
      instanceId,
      definitionId: definition.id,
      name: definition.name,
      matrix: instanceMatrix(resolveComponentInstance(definition, instance)),
      outside: new Set(project.directSolids.map((item) => item.id)),
      sources: new Map(
        solids.map((solid, index) => [
          solid.id,
          { solid: definition.solids[index], hash: solid.geometry.recipeHash },
        ]),
      ),
    },
  };
}

/** Writes the stand-ins back to the definition that every copy shares. */
export function syncSession(
  project: Project,
  session: ComponentSession,
): Project {
  const back = invert(session.matrix);
  const inside = project.directSolids.filter(
    (item) => !session.outside.has(item.id),
  );
  inside.forEach((item) => standIns.add(item.id));
  const solids = inside.map((item): ComponentSolid => {
    const source = session.sources.get(item.id);
    const shared = { name: item.name, material: item.material };
    if (source && source.hash === item.geometry.recipeHash)
      return { ...source.solid, ...shared };
    return withRecipe(
      {
        id: source?.solid.id ?? item.id,
        ...shared,
        profile: item.profile,
        holes: item.holes,
        height: item.height,
        geometry: source?.solid.geometry ?? item.geometry,
      },
      bake(item.geometry.recipe, back),
    );
  });
  return {
    ...project,
    componentDefinitions: project.componentDefinitions.map((definition) =>
      definition.id === session.definitionId
        ? { ...definition, solids }
        : definition,
    ),
  };
}

export function closeSession(
  project: Project,
  session: ComponentSession,
): Project {
  const closed = withoutStandIns(project);
  const definition = closed.componentDefinitions.find(
    (item) => item.id === session.definitionId,
  );
  // Deleting everything inside removes the component itself.
  if (definition?.solids.length) return closed;
  return {
    ...closed,
    componentDefinitions: closed.componentDefinitions.filter(
      (item) => item.id !== session.definitionId,
    ),
    componentInstances: closed.componentInstances.filter(
      (item) => item.definitionId !== session.definitionId,
    ),
  };
}
