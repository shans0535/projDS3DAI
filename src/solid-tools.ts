import { buildSolid, commitEdit } from "./commit-edit";
import {
  GeometryRuntimeUnavailableError,
  isTauriRuntime,
} from "./geometry-client";
import type { DirectSolid, GeometryRecipe, Vec3 } from "./model";
import {
  meshShells,
  planarFace,
  triangle,
  triangleCount,
  type TriangleSoup,
} from "./solid-faces";
import {
  combine,
  cross,
  dot,
  prismRecipe,
  ringNormal,
  sub,
  times,
  unionAll,
  withRecipe,
} from "./solid-ops";
import { useEditorStore } from "./store";

export const SOLID_TOOLS = {
  union: { label: "Union", title: "Join the selected solids" },
  shell: {
    label: "Outer shell",
    title: "Join the selected solids and fill hollows sealed inside",
  },
  subtract: {
    label: "Subtract",
    title: "Cut the second solid out of the first and remove it",
  },
  trim: {
    label: "Trim",
    title: "Cut the second solid out of the first and keep both",
  },
  intersect: { label: "Intersect", title: "Keep only the overlap" },
  split: {
    label: "Split",
    title: "Break two overlapping solids into three pieces",
  },
} as const;
export type SolidTool = keyof typeof SOLID_TOOLS;
/** These work on two or more solids; the others need exactly two. */
export const joinsMany = (tool: SolidTool) =>
  tool === "union" || tool === "shell";

const soupOf = (mesh: {
  positions: number[];
  indices: number[];
}): TriangleSoup => ({ positions: mesh.positions, index: mesh.indices });

/** A solid that exactly fills a sealed hollow, when the hollow is a prism. */
export function cavityFill(
  soup: TriangleSoup,
  shell: { triangles: number[]; volume: number },
): GeometryRecipe | null {
  const index = shell.triangles.flatMap((at) => [
    at * 3,
    at * 3 + 1,
    at * 3 + 2,
  ]);
  const corners = Array.from({ length: triangleCount(soup) }, (_, at) =>
    triangle(soup, at),
  ).flat();
  const hollow: TriangleSoup = { positions: corners.flat(), index };
  for (let at = 0; at < triangleCount(hollow); at += 1) {
    const face = planarFace(hollow, at);
    if (!face) continue;
    // A hollow's faces point into the empty space.
    const depth = Math.max(
      ...index.map((corner) =>
        dot(sub(corners[corner], face.origin), face.normal),
      ),
    );
    const doubled = [face.outer, ...face.holes].reduce(
      (sum, ring) =>
        sum +
        dot(
          ring.reduce(
            (total, point, spot) =>
              total.map(
                (value, axis) =>
                  value +
                  cross(
                    sub(point, ring[0]),
                    sub(ring[(spot + 1) % ring.length], ring[0]),
                  )[axis],
              ) as Vec3,
            [0, 0, 0] as Vec3,
          ),
          ringNormal(face.outer),
        ),
      0,
    );
    const filled = (Math.abs(doubled) / 2) * depth;
    if (Math.abs(filled + shell.volume) < Math.max(1e-6, filled * 1e-4))
      return prismRecipe({
        profile: face.outer,
        holes: face.holes,
        vector: times(face.normal, depth),
      });
  }
  return null;
}

/** Runs a solid tool on the selection; throws a message for the person. */
export async function runSolidTool(tool: SolidTool): Promise<string> {
  if (!isTauriRuntime()) throw new GeometryRuntimeUnavailableError();
  const { project, selectedIds } = useEditorStore.getState();
  const solids = selectedIds
    .map((id) => project.directSolids.find((item) => item.id === id))
    .filter((item): item is DirectSolid => Boolean(item));
  if (solids.length !== selectedIds.length || solids.length < 2)
    throw new Error("Select two or more free-form solids first");
  if (!joinsMany(tool) && solids.length !== 2)
    throw new Error("Select exactly two solids for this");
  if (new Set(solids.map((item) => item.levelId)).size > 1)
    throw new Error("The solids must be on the same level");
  const [first, second] = solids;
  const recipes = solids.map((item) => item.geometry.recipe);
  const { label } = SOLID_TOOLS[tool];
  const made = (recipe: GeometryRecipe, name: string, source = first) =>
    withRecipe({ ...source, id: crypto.randomUUID(), name }, recipe);
  const overlap = () =>
    buildSolid(
      made(combine("intersect", recipes[0], recipes[1]), "trial"),
    ).catch(() => {
      throw new Error("The solids do not overlap");
    });
  let results: DirectSolid[];
  let removed = new Set(solids.map((item) => item.id));
  if (joinsMany(tool)) {
    let recipe = unionAll(recipes);
    if (tool === "shell") {
      const soup = soupOf(await buildSolid(made(recipe, "trial")));
      const hollows = meshShells(soup).filter((shell) => shell.volume < -1e-9);
      const fills = hollows.map((shell) => cavityFill(soup, shell));
      if (fills.includes(null))
        throw new Error(
          "A hollow inside has a shape that cannot be filled yet; use Union instead",
        );
      if (fills.length)
        recipe = unionAll([recipe, ...(fills as GeometryRecipe[])]);
    }
    results = [made(recipe, `${label} result`)];
  } else if (tool === "split") {
    await overlap();
    results = [
      made(combine("subtract", recipes[0], recipes[1]), first.name),
      made(combine("intersect", recipes[0], recipes[1]), "Shared part"),
      made(combine("subtract", recipes[1], recipes[0]), second.name, second),
    ];
  } else if (tool === "trim") {
    await overlap();
    removed = new Set([first.id]);
    results = [withRecipe(first, combine("subtract", recipes[0], recipes[1]))];
  } else
    results = [made(combine(tool, recipes[0], recipes[1]), `${label} result`)];
  // A split where one solid swallows the other leaves fewer pieces.
  if (tool === "split") {
    const kept: DirectSolid[] = [];
    for (const solid of results)
      await buildSolid(solid).then(
        () => kept.push(solid),
        () => undefined,
      );
    results = kept;
  }
  await commitEdit((current) => ({
    project: {
      ...current,
      directSolids: [
        ...current.directSolids.filter((item) => !removed.has(item.id)),
        ...results,
      ],
    },
    selectedIds: results.map((item) => item.id),
  }));
  return `${label} complete${results.length > 1 ? ` · ${results.length} pieces` : ""}`;
}
