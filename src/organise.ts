import type { Guide, ObjectGroup, Project } from "./model";

/** Collections whose items can be grouped; doors and rooms follow walls. */
export const GROUPABLE = [
  "walls",
  "slabs",
  "roofs",
  "stairs",
  "grids",
  "columns",
  "beams",
  "directSolids",
  "componentInstances",
  "dimensions",
  "annotations",
  "sectionCallouts",
] as const;

const groupsOf = (project: Project): ObjectGroup[] =>
  project.authoring.groups ?? [];
const groupableIds = (project: Project) =>
  new Set(
    GROUPABLE.flatMap((key) =>
      (project[key] as { id: string }[]).map((item) => item.id),
    ),
  );

/** The groups around an object, innermost first. */
export function groupChain(project: Project, id: string): ObjectGroup[] {
  const groups = groupsOf(project);
  const chain: ObjectGroup[] = [];
  for (let at = id; ;) {
    const parent = groups.find((group) => group.memberIds.includes(at));
    if (!parent || chain.includes(parent)) return chain;
    chain.push(parent);
    at = parent.id;
  }
}

/** Every object in a group, including those in groups inside it. */
export function groupMembers(project: Project, groupId: string): string[] {
  const groups = new Map(groupsOf(project).map((group) => [group.id, group]));
  const seen = new Set<string>();
  const walk = (id: string): string[] => {
    const group = groups.get(id);
    if (!group) return [id];
    if (seen.has(id)) return [];
    seen.add(id);
    return group.memberIds.flatMap(walk);
  };
  return walk(groupId);
}

/** What a click on an object picks: the object, or the group it belongs to. */
export function unitOf(
  project: Project,
  id: string,
  openGroup: string | null,
): { groupId: string | null; ids: string[] } {
  const chain = groupChain(project, id);
  const open = chain.findIndex((group) => group.id === openGroup);
  const group = chain[open < 0 ? chain.length - 1 : open - 1];
  return group
    ? { groupId: group.id, ids: groupMembers(project, group.id) }
    : { groupId: null, ids: [id] };
}

export const withUnits = (
  project: Project,
  ids: string[],
  openGroup: string | null,
) => [...new Set(ids.flatMap((id) => unitOf(project, id, openGroup).ids))];

const withGroups = (project: Project, groups: ObjectGroup[]): Project => ({
  ...project,
  authoring: { ...project.authoring, groups },
});

/** The groups that are completely selected, outermost first. */
export function selectedGroups(
  project: Project,
  ids: readonly string[],
  openGroup: string | null,
): ObjectGroup[] {
  const selected = new Set(ids);
  const found = new Set(
    ids.map((id) => unitOf(project, id, openGroup).groupId),
  );
  return groupsOf(project).filter(
    (group) =>
      found.has(group.id) &&
      groupMembers(project, group.id).every((id) => selected.has(id)),
  );
}

export function groupIds(
  project: Project,
  ids: readonly string[],
  openGroup: string | null,
): Project | null {
  const known = groupableIds(project);
  const members = [
    ...new Set(
      ids
        .filter((id) => known.has(id))
        .map((id) => unitOf(project, id, openGroup).groupId ?? id),
    ),
  ];
  const groups = groupsOf(project);
  // One group on its own is already a group.
  if (
    !members.length ||
    (members.length === 1 && groups.some((group) => group.id === members[0]))
  )
    return null;
  const moved = new Set(members);
  const group: ObjectGroup = {
    id: crypto.randomUUID(),
    name: `Group ${groups.length + 1}`,
    memberIds: members,
  };
  return withGroups(project, [
    ...groups.map((item) => ({
      ...item,
      memberIds: [
        ...item.memberIds.filter((id) => !moved.has(id)),
        ...(item.id === openGroup ? [group.id] : []),
      ],
    })),
    group,
  ]);
}

/** Removes groups but keeps their objects, and any groups inside them. */
export function ungroup(
  project: Project,
  groupIdsToOpen: ReadonlySet<string>,
): Project {
  const groups = groupsOf(project);
  const opened = new Map(
    groups
      .filter((group) => groupIdsToOpen.has(group.id))
      .map((group) => [group.id, group.memberIds]),
  );
  return withGroups(
    project,
    groups
      .filter((group) => !opened.has(group.id))
      .map((group) => ({
        ...group,
        memberIds: group.memberIds.flatMap((id) => opened.get(id) ?? [id]),
      })),
  );
}

/** Puts objects made while a group is open into that group. */
export function joinOpenGroup(
  project: Project,
  before: Project,
  openGroup: string | null,
): Project {
  const groups = groupsOf(project);
  if (
    !groups.some((group) => group.id === openGroup) ||
    // Copying a whole level is not work inside the group.
    project.levels.length !== before.levels.length
  )
    return project;
  const known = groupableIds(before);
  for (const group of groupsOf(before)) known.add(group.id);
  const claimed = new Set(groups.flatMap((group) => group.memberIds));
  const added = [
    ...groupableIds(project),
    ...groups.map((group) => group.id),
  ].filter((id) => !known.has(id) && !claimed.has(id));
  return added.length
    ? withGroups(
        project,
        groups.map((group) =>
          group.id === openGroup
            ? { ...group, memberIds: [...group.memberIds, ...added] }
            : group,
        ),
      )
    : project;
}

export const renameGroup = (project: Project, id: string, name: string) =>
  withGroups(
    project,
    groupsOf(project).map((group) =>
      group.id === id ? { ...group, name } : group,
    ),
  );

/** Gives copied objects the same groups as their originals. */
export function copyGroups(
  project: Project,
  copies: ReadonlyMap<string, string>,
): Project {
  const groups = groupsOf(project);
  if (!groups.length || !copies.size) return project;
  const names = new Map<string, string>(copies);
  const whole = groups.filter((group) => {
    const members = groupMembers(project, group.id);
    return members.length > 0 && members.every((id) => copies.has(id));
  });
  if (!whole.length) return project;
  for (const group of whole) names.set(group.id, crypto.randomUUID());
  return withGroups(project, [
    ...groups,
    ...whole.map((group) => ({
      id: names.get(group.id)!,
      name: `${group.name} copy`,
      memberIds: group.memberIds.map((id) => names.get(id)!),
    })),
  ]);
}

const hiddenCache = new WeakMap<Project, ReadonlySet<string>>();
/** Objects that are hidden, by themselves or by a tag that is switched off. */
export function hiddenIds(project: Project): ReadonlySet<string> {
  const known = hiddenCache.get(project);
  if (known) return known;
  const hidden = new Set(project.authoring.hiddenIds ?? []);
  for (const tag of project.authoring.tags)
    if (!tag.visible) tag.entityIds.forEach((id) => hidden.add(id));
  if (hidden.size)
    for (const opening of project.openings)
      if (hidden.has(opening.hostWallId)) hidden.add(opening.id);
  hiddenCache.set(project, hidden);
  return hidden;
}

export const setHidden = (project: Project, ids: Iterable<string>): Project => {
  const next = [...new Set(ids)];
  return {
    ...project,
    authoring: {
      ...project.authoring,
      hiddenIds: next.length ? next : undefined,
    },
  };
};

export const setGuides = (project: Project, guides: Guide[]): Project => ({
  ...project,
  authoring: {
    ...project.authoring,
    guides: guides.length ? guides : undefined,
  },
});

/** Drops groups and hidden marks of objects that no longer exist. */
export function tidyOrganisation(project: Project): Project {
  const { groups, hiddenIds: hidden } = project.authoring;
  if (!groups?.length && !hidden?.length) return project;
  const objects = groupableIds(project);
  let kept = groups ?? [];
  for (;;) {
    const known = new Set(kept.map((group) => group.id));
    const next = kept
      .map((group) => {
        const memberIds = group.memberIds.filter(
          (id) => objects.has(id) || known.has(id),
        );
        return memberIds.length === group.memberIds.length
          ? group
          : { ...group, memberIds };
      })
      .filter((group) => group.memberIds.length > 0);
    const settled =
      next.length === kept.length &&
      next.every((item, at) => item === kept[at]);
    kept = next;
    if (settled) break;
  }
  const others = new Set(
    [project.openings, project.rooms, project.roomTags]
      .flat()
      .map((item) => item.id),
  );
  const stillHidden = hidden?.filter((id) => objects.has(id) || others.has(id));
  return {
    ...project,
    authoring: {
      ...project.authoring,
      groups: kept.length ? kept : undefined,
      hiddenIds: stillHidden?.length ? stillHidden : undefined,
    },
  };
}
