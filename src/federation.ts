import {
  normalizeProject,
  type FederatedModelReference,
  type Project,
  type Vec3,
} from "./model";

const transformPoint = (
  point: Vec3,
  reference: FederatedModelReference,
): Vec3 => {
  const angle = (reference.rotationY * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [
    point[0] * cosine + point[2] * sine + reference.translation[0],
    point[1] + reference.translation[1],
    -point[0] * sine + point[2] * cosine + reference.translation[2],
  ];
};

export const createFederatedCoordinationProject = (
  project: Project,
): Project => {
  const combined = normalizeProject(structuredClone(project));
  for (const reference of project.federatedModels) {
    if (!reference.visible || !reference.content) continue;
    const prefix = `federated-${reference.id}-`;
    const levelIds = new Map(
      reference.content.levels.map((level) => [
        level.id,
        `${prefix}${level.id}`,
      ]),
    );
    combined.levels.push(
      ...reference.content.levels.map((level) => ({
        ...level,
        id: levelIds.get(level.id)!,
        name: `${reference.name} · ${level.name}`,
        elevation: level.elevation + reference.translation[1],
      })),
    );
    combined.walls.push(
      ...reference.content.walls.map((wall) => ({
        ...wall,
        id: `${prefix}${wall.id}`,
        name: `${reference.name} · ${wall.name}`,
        levelId: levelIds.get(wall.levelId)!,
        start: transformPoint(wall.start, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
        end: transformPoint(wall.end, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
      })),
    );
    combined.slabs.push(
      ...reference.content.slabs.map((slab) => ({
        ...slab,
        id: `${prefix}${slab.id}`,
        name: `${reference.name} · ${slab.name}`,
        levelId: levelIds.get(slab.levelId)!,
        start: transformPoint(slab.start, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
        end: transformPoint(slab.end, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
      })),
    );
    combined.columns.push(
      ...reference.content.columns.map((column) => ({
        ...column,
        id: `${prefix}${column.id}`,
        name: `${reference.name} · ${column.name}`,
        levelId: levelIds.get(column.levelId)!,
        position: transformPoint(column.position, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
      })),
    );
    combined.beams.push(
      ...reference.content.beams.map((beam) => ({
        ...beam,
        id: `${prefix}${beam.id}`,
        name: `${reference.name} · ${beam.name}`,
        levelId: levelIds.get(beam.levelId)!,
        start: transformPoint(beam.start, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
        end: transformPoint(beam.end, {
          ...reference,
          translation: [reference.translation[0], 0, reference.translation[2]],
        }),
      })),
    );
  }
  return combined;
};
