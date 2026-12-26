import { circleProfile } from "./geometry";
import {
  synchronizeExtrusionGeometry,
  type ComponentDefinition,
  type ComponentSolid,
  type Material,
  type Project,
  type Vec3,
} from "./model";
import type { ProjectEdit } from "./store";

export type LibraryModel = {
  id: string;
  category: string;
  definition: ComponentDefinition;
};

// Sizes are in metres. Every model stands on y = 0, centred on the origin,
// and faces +Z.
type Part =
  | ["box", Material, number, number, number, number, number, number]
  | ["round", Material, number, number, number, number, number];

const solidFrom = (id: string, part: Part): Omit<ComponentSolid, "id"> => {
  let profile: Vec3[];
  let height: number;
  if (part[0] === "box") {
    const [, , x, y, z, width, tall, deep] = part;
    height = tall;
    profile = [
      [x - width / 2, y, z - deep / 2],
      [x + width / 2, y, z - deep / 2],
      [x + width / 2, y, z + deep / 2],
      [x - width / 2, y, z + deep / 2],
    ];
  } else {
    const [, , x, y, z, radius, tall] = part;
    height = tall;
    profile = circleProfile([x, 0, z], [x + radius, 0, z], 20).map((point) => [
      point[0],
      y,
      point[2],
    ]);
  }
  return synchronizeExtrusionGeometry({
    id,
    name: "Part",
    profile: profile.map(
      (point) => point.map((value) => Math.round(value * 1e6) / 1e6) as Vec3,
    ),
    holes: [],
    height,
    material: part[1],
  });
};
const legs = (
  material: Material,
  width: number,
  deep: number,
  tall: number,
  thick: number,
): Part[] =>
  [-1, 1].flatMap((x) =>
    [-1, 1].map((z): Part => [
      "box",
      material,
      (x * (width - thick)) / 2,
      0,
      (z * (deep - thick)) / 2,
      thick,
      tall,
      thick,
    ]),
  );
const model = (
  id: string,
  category: string,
  name: string,
  parts: Part[],
): LibraryModel => ({
  id: `asset-${id}`,
  category,
  definition: {
    id: `catalog-${id}`,
    name,
    solids: parts.map((part, index) => ({
      ...solidFrom(`catalog-${id}-${index + 1}`, part),
      id: `catalog-${id}-${index + 1}`,
    })),
  },
});
const bed = (width: number): Part[] => [
  ["box", "timber", 0, 0, 0, width + 0.06, 0.3, 2.06],
  ["box", "plaster", 0, 0.3, 0, width, 0.22, 2],
  ["box", "timber", 0, 0, -1.06, width + 0.06, 1, 0.06],
  ...(width > 1
    ? ([-1, 1] as const).map((x): Part => [
        "box",
        "plaster",
        (x * width) / 4,
        0.52,
        -0.75,
        width / 2 - 0.12,
        0.1,
        0.4,
      ])
    : ([["box", "plaster", 0, 0.52, -0.75, width - 0.2, 0.1, 0.4]] as Part[])),
];
const sofa = (width: number): Part[] => [
  ["box", "timber", 0, 0, 0, width - 0.1, 0.1, 0.8],
  ["box", "plaster", 0, 0.1, 0.05, width - 0.36, 0.33, 0.8],
  ["box", "plaster", 0, 0.1, -0.35, width - 0.36, 0.72, 0.2],
  ["box", "plaster", 0.09 - width / 2, 0.1, 0, 0.18, 0.5, 0.9],
  ["box", "plaster", width / 2 - 0.09, 0.1, 0, 0.18, 0.5, 0.9],
];
const shelves = (width: number, tall: number, deep: number): Part[] => [
  ["box", "timber", 0.015 - width / 2, 0, 0, 0.03, tall, deep],
  ["box", "timber", width / 2 - 0.015, 0, 0, 0.03, tall, deep],
  ...Array.from({ length: 6 }, (_, index): Part => [
    "box",
    "timber",
    0,
    ((tall - 0.03) * index) / 5,
    0,
    width - 0.06,
    0.03,
    deep,
  ]),
];

export const MODEL_LIBRARY: readonly LibraryModel[] = [
  model("chair", "Seating", "Studio chair", [
    ...legs("timber", 0.44, 0.44, 0.43, 0.04),
    ["box", "timber", 0, 0.43, 0, 0.46, 0.04, 0.46],
    ["box", "timber", 0, 0.47, -0.21, 0.44, 0.42, 0.03],
  ]),
  model("stool", "Seating", "Bar stool", [
    ...legs("timber", 0.34, 0.34, 0.71, 0.035),
    ["round", "timber", 0, 0.71, 0, 0.19, 0.04],
  ]),
  model("sofa-2", "Seating", "Two-seat sofa", sofa(1.7)),
  model("sofa-3", "Seating", "Three-seat sofa", sofa(2.3)),
  model("armchair", "Seating", "Armchair", sofa(0.95)),
  model("bench", "Seating", "Bench", [
    ["box", "timber", -0.6, 0, 0, 0.06, 0.41, 0.36],
    ["box", "timber", 0.6, 0, 0, 0.06, 0.41, 0.36],
    ["box", "timber", 0, 0.41, 0, 1.5, 0.05, 0.4],
  ]),
  model("table-4", "Tables", "Dining table for four", [
    ...legs("timber", 1.32, 0.78, 0.71, 0.06),
    ["box", "timber", 0, 0.71, 0, 1.4, 0.04, 0.85],
  ]),
  model("table-6", "Tables", "Dining table for six", [
    ...legs("timber", 1.9, 0.88, 0.71, 0.07),
    ["box", "timber", 0, 0.71, 0, 2, 0.04, 0.95],
  ]),
  model("table-round", "Tables", "Round table", [
    ["round", "timber", 0, 0, 0, 0.28, 0.03],
    ["round", "timber", 0, 0.03, 0, 0.05, 0.68],
    ["round", "timber", 0, 0.71, 0, 0.55, 0.035],
  ]),
  model("coffee-table", "Tables", "Coffee table", [
    ...legs("timber", 1.02, 0.52, 0.36, 0.05),
    ["box", "timber", 0, 0.36, 0, 1.1, 0.04, 0.6],
  ]),
  model("desk", "Tables", "Desk", [
    ["box", "timber", -0.68, 0, 0, 0.03, 0.71, 0.66],
    ["box", "timber", 0.5, 0, 0, 0.4, 0.71, 0.66],
    ["box", "timber", 0, 0.71, 0, 1.4, 0.03, 0.7],
  ]),
  model("bed-single", "Bedroom", "Single bed", bed(0.9)),
  model("bed-double", "Bedroom", "Double bed", bed(1.6)),
  model("wardrobe", "Bedroom", "Wardrobe", [
    ["box", "timber", 0, 0, -0.015, 1.5, 2.1, 0.57],
    ["box", "timber", -0.375, 0.05, 0.285, 0.74, 2, 0.02],
    ["box", "timber", 0.375, 0.05, 0.285, 0.74, 2, 0.02],
  ]),
  model("nightstand", "Bedroom", "Bedside table", [
    ["box", "timber", 0, 0.12, 0, 0.45, 0.38, 0.4],
    ...legs("timber", 0.43, 0.38, 0.12, 0.04),
  ]),
  model("bookcase", "Storage", "Bookcase", shelves(0.9, 1.9, 0.3)),
  model("media-unit", "Storage", "Media unit", [
    ["box", "timber", 0, 0.1, 0, 1.8, 0.4, 0.4],
    ["box", "timber", 0, 0, 0, 1.6, 0.1, 0.3],
  ]),
  model("kitchen-base", "Kitchen", "Kitchen base unit", [
    ["box", "timber", 0, 0, -0.03, 0.6, 0.1, 0.5],
    ["box", "plaster", 0, 0.1, 0, 0.6, 0.77, 0.56],
    ["box", "concrete", 0, 0.87, 0.01, 0.6, 0.03, 0.62],
  ]),
  model("kitchen-island", "Kitchen", "Kitchen island", [
    ["box", "timber", 0, 0, 0, 1.7, 0.1, 0.75],
    ["box", "plaster", 0, 0.1, 0, 1.8, 0.77, 0.85],
    ["box", "concrete", 0, 0.87, 0, 2, 0.04, 1],
  ]),
  model("fridge", "Kitchen", "Fridge freezer", [
    ["box", "plaster", 0, 0, -0.02, 0.6, 1.85, 0.6],
    ["box", "plaster", 0, 0.03, 0.295, 0.59, 0.66, 0.03],
    ["box", "plaster", 0, 0.71, 0.295, 0.59, 1.14, 0.03],
  ]),
  model("toilet", "Bathroom", "Toilet", [
    ["box", "plaster", 0, 0, -0.24, 0.38, 0.8, 0.18],
    ["round", "plaster", 0, 0, 0.08, 0.13, 0.36],
    ["round", "plaster", 0, 0.36, 0.08, 0.2, 0.06],
  ]),
  model("basin", "Bathroom", "Basin unit", [
    ["box", "timber", 0, 0, 0, 0.8, 0.75, 0.45],
    ["box", "plaster", 0, 0.75, 0, 0.82, 0.1, 0.47],
  ]),
  model("bath", "Bathroom", "Bath", [
    ["box", "plaster", 0, 0, 0, 1.7, 0.12, 0.75],
    ["box", "plaster", 0, 0.12, -0.345, 1.7, 0.43, 0.06],
    ["box", "plaster", 0, 0.12, 0.345, 1.7, 0.43, 0.06],
    ["box", "plaster", -0.82, 0.12, 0, 0.06, 0.43, 0.63],
    ["box", "plaster", 0.82, 0.12, 0, 0.06, 0.43, 0.63],
  ]),
  model("planter", "Outdoor", "Planter", [
    ["box", "concrete", 0, 0, 0, 1, 0.45, 0.4],
    ["round", "timber", -0.28, 0.45, 0, 0.14, 0.4],
    ["round", "timber", 0, 0.45, 0, 0.16, 0.52],
    ["round", "timber", 0.28, 0.45, 0, 0.13, 0.36],
  ]),
  model("tree", "Outdoor", "Courtyard tree", [
    ["round", "timber", 0, 0, 0, 0.12, 1.6],
    ["round", "timber", 0, 1.6, 0, 1.1, 0.7],
    ["round", "timber", 0, 2.3, 0, 1.3, 0.8],
    ["round", "timber", 0, 3.1, 0, 0.8, 0.6],
  ]),
  model("person", "Outdoor", "Scale figure", [
    ["box", "plaster", 0, 0, 0, 0.3, 0.85, 0.18],
    ["box", "plaster", 0, 0.85, 0, 0.44, 0.62, 0.2],
    ["round", "plaster", 0, 1.5, 0, 0.1, 0.24],
  ]),
];

/** Adds one copy of a model; copies share a definition while it matches. */
export function placeModel(
  project: Project,
  definition: ComponentDefinition,
  position: Vec3,
  rotation: number,
  levelId = project.activeLevelId,
): ProjectEdit {
  const shape = (item: ComponentDefinition) =>
    JSON.stringify(
      item.solids.map((solid) => [solid.geometry.recipeHash, solid.material]),
    );
  const same = project.componentDefinitions.find(
    (item) =>
      item.id.startsWith(definition.id) && shape(item) === shape(definition),
  );
  const taken = project.componentDefinitions.some(
    (item) => item.id === definition.id,
  );
  // The project's version was edited, so the original comes in beside it.
  const added =
    same ??
    ({
      ...structuredClone(definition),
      id: taken ? `${definition.id}-${crypto.randomUUID()}` : definition.id,
    } satisfies ComponentDefinition);
  const instance = {
    id: crypto.randomUUID(),
    name: added.name,
    definitionId: added.id,
    position,
    rotation,
    scale: [1, 1, 1] as Vec3,
    levelId,
  };
  return {
    project: {
      ...project,
      componentDefinitions: same
        ? project.componentDefinitions
        : [...project.componentDefinitions, added],
      componentInstances: [...project.componentInstances, instance],
    },
    selectedIds: [instance.id],
  };
}
