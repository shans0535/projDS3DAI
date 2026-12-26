import { normalizeCompoundProfile } from "./geometry";
import {
  createGeometryIdentity,
  extrusionRecipe,
  loftRecipe,
  type ExtrusionRecipe,
  type GeometryIdentity,
  type GeometryRecipe,
  type Vec3,
} from "./model";

// Every operation here ends in a recipe the geometry engine already accepts,
// so projects keep opening in builds that predate these tools.

export type Affine = { x: Vec3; y: Vec3; z: Vec3; origin: Vec3 };
export type FaceLoop = {
  origin: Vec3;
  normal: Vec3;
  outer: Vec3[];
  holes: Vec3[][];
};
type Prism = { profile: Vec3[]; holes: Vec3[][]; vector: Vec3 };
type Operation = "union" | "subtract" | "intersect";
type SolidLike = {
  id: string;
  profile: Vec3[];
  holes: Vec3[][];
  height: number;
  geometry: GeometryIdentity;
};

const EPSILON = 1e-6;
const MAX_DEPTH = 30;

export const dot = (a: Vec3, b: Vec3) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [
  a[0] + b[0] * scale,
  a[1] + b[1] * scale,
  a[2] + b[2] * scale,
];
export const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
export const times = (a: Vec3, scale: number): Vec3 => [
  a[0] * scale,
  a[1] * scale,
  a[2] * scale,
];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => times(a, 1 / (length(a) || 1));
const near = (a: Vec3, b: Vec3, tolerance = EPSILON) =>
  length(sub(a, b)) <= tolerance;
// Turning by 90° leaves 6e-17 where a zero belongs.
const tidy = (point: Vec3) =>
  point.map((value) => Math.round(value * 1e9) / 1e9 + 0) as Vec3;

export const IDENTITY: Affine = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
  origin: [0, 0, 0],
};
export const applyVector = (matrix: Affine, vector: Vec3): Vec3 =>
  add(
    add(times(matrix.x, vector[0]), matrix.y, vector[1]),
    matrix.z,
    vector[2],
  );
export const applyPoint = (matrix: Affine, point: Vec3): Vec3 =>
  add(applyVector(matrix, point), matrix.origin);
/** The result applies `first`, then `matrix`. */
export const compose = (matrix: Affine, first: Affine): Affine => ({
  x: applyVector(matrix, first.x),
  y: applyVector(matrix, first.y),
  z: applyVector(matrix, first.z),
  origin: applyPoint(matrix, first.origin),
});
export const translation = (origin: Vec3): Affine => ({ ...IDENTITY, origin });
const about = (center: Vec3, linear: Affine): Affine =>
  compose(translation(center), compose(linear, translation(times(center, -1))));
export function rotationAbout(center: Vec3, axis: Vec3, angle: number): Affine {
  const n = unit(axis);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const turn = (vector: Vec3) =>
    add(
      add(times(vector, cosine), cross(n, vector), sine),
      n,
      dot(n, vector) * (1 - cosine),
    );
  return about(center, {
    x: turn([1, 0, 0]),
    y: turn([0, 1, 0]),
    z: turn([0, 0, 1]),
    origin: [0, 0, 0],
  });
}
/** Scales along axes turned by `yaw`, keeping `center` in place. */
export function scaleAbout(center: Vec3, factors: Vec3, yaw = 0): Affine {
  const scale: Affine = {
    x: [factors[0], 0, 0],
    y: [0, factors[1], 0],
    z: [0, 0, factors[2]],
    origin: [0, 0, 0],
  };
  const turn = rotationAbout([0, 0, 0], [0, 1, 0], yaw);
  const back = rotationAbout([0, 0, 0], [0, 1, 0], -yaw);
  return about(center, compose(turn, compose(scale, back)));
}
export function invert(matrix: Affine): Affine {
  const { x, y, z } = matrix;
  const determinant = dot(x, cross(y, z));
  if (Math.abs(determinant) < 1e-12)
    throw new Error("This transform cannot be undone");
  const rows = [cross(y, z), cross(z, x), cross(x, y)].map((row) =>
    times(row, 1 / determinant),
  );
  const linear: Affine = {
    x: [rows[0][0], rows[1][0], rows[2][0]],
    y: [rows[0][1], rows[1][1], rows[2][1]],
    z: [rows[0][2], rows[1][2], rows[2][2]],
    origin: [0, 0, 0],
  };
  return {
    ...linear,
    origin: times(applyVector(linear, matrix.origin), -1),
  };
}
export const instanceMatrix = (instance: {
  position: Vec3;
  rotation: number;
  scale: Vec3;
}): Affine =>
  compose(
    translation(instance.position),
    compose(
      rotationAbout([0, 0, 0], [0, 1, 0], instance.rotation),
      scaleAbout([0, 0, 0], instance.scale),
    ),
  );

const leaves = (recipe: GeometryRecipe): GeometryRecipe[] =>
  recipe.kind === "boolean" && recipe.operation === "union"
    ? [...leaves(recipe.left), ...leaves(recipe.right)]
    : [recipe];
const balanced = (parts: GeometryRecipe[]): GeometryRecipe => {
  if (parts.length === 1) return parts[0];
  const middle = Math.ceil(parts.length / 2);
  return {
    kind: "boolean",
    operation: "union",
    left: balanced(parts.slice(0, middle)),
    right: balanced(parts.slice(middle)),
  };
};
const depth = (recipe: GeometryRecipe): number =>
  recipe.kind === "boolean"
    ? 1 + Math.max(depth(recipe.left), depth(recipe.right))
    : recipe.kind === "transform" || recipe.kind === "edgeTreatment"
      ? 1 + depth(recipe.source)
      : 0;

export const unionAll = (recipes: GeometryRecipe[]) =>
  balanced(recipes.flatMap(leaves));

/** Joins two recipes and keeps the tree shallow enough for the engine. */
export function combine(
  operation: Operation,
  left: GeometryRecipe,
  right: GeometryRecipe,
): GeometryRecipe {
  let result: GeometryRecipe;
  if (operation === "union") result = unionAll([left, right]);
  else if (
    operation === "subtract" &&
    left.kind === "boolean" &&
    left.operation === "subtract"
  )
    result = { ...left, right: unionAll([left.right, right]) };
  else result = { kind: "boolean", operation, left, right };
  if (depth(result) > MAX_DEPTH)
    throw new Error("This solid has too many edits stacked on it");
  return result;
}

const flat = (points: Vec3[]) =>
  points.every((point) => Math.abs(point[1] - points[0][1]) <= EPSILON);

export function prismRecipe({ profile, holes, vector }: Prism): GeometryRecipe {
  const tidied = profile.map(tidy);
  if (
    Math.abs(vector[0]) <= EPSILON &&
    Math.abs(vector[2]) <= EPSILON &&
    flat(tidied)
  ) {
    const lift = Math.min(0, vector[1]);
    const base = Math.round((tidied[0][1] + lift) * 1e9) / 1e9;
    const level = (points: Vec3[]) =>
      points.map((point): Vec3 => {
        const [x, , z] = tidy(point);
        return [x, base, z];
      });
    const normal = ringNormal(tidied);
    return extrusionRecipe(
      level(tidied),
      // The engine only accepts holes that run the same way as the outline.
      holes.map((hole) =>
        level(dot(ringNormal(hole), normal) < 0 ? [...hole].reverse() : hole),
      ),
      Math.round(Math.abs(vector[1]) * 1e9) / 1e9,
    );
  }
  const loft = (points: Vec3[]) =>
    loftRecipe([
      points.map(tidy),
      points.map((point) => tidy(add(point, vector))),
    ]);
  const body = loft(profile);
  return holes.length
    ? {
        kind: "boolean",
        operation: "subtract",
        left: body,
        right: unionAll(holes.map(loft)),
      }
    : body;
}

export function asPrism(recipe: GeometryRecipe): Prism | null {
  if (recipe.kind === "extrusion")
    return {
      profile: recipe.profile,
      holes: recipe.holes,
      vector: [0, recipe.height, 0],
    };
  if (recipe.kind === "transform") return asPrism(bake(recipe, IDENTITY));
  if (recipe.kind === "loft") {
    if (recipe.sections.length !== 2) return null;
    const [base, end] = recipe.sections;
    const vector = sub(end[0], base[0]);
    return base.every((point, index) => near(sub(end[index], point), vector))
      ? { profile: base, holes: [], vector }
      : null;
  }
  if (recipe.kind !== "boolean" || recipe.operation !== "subtract") return null;
  const body = recipe.left.kind === "loft" ? asPrism(recipe.left) : null;
  if (!body) return null;
  const holes: Vec3[][] = [];
  const normal = ringNormal(body.profile);
  for (const part of leaves(recipe.right)) {
    const hole = part.kind === "loft" ? asPrism(part) : null;
    if (
      !hole ||
      !near(hole.vector, body.vector) ||
      hole.profile.some(
        (point) => Math.abs(dot(sub(point, body.profile[0]), normal)) > EPSILON,
      )
    )
      return null;
    holes.push(hole.profile);
  }
  return { ...body, holes };
}

/** Moves, turns or scales a recipe by rewriting its points. */
export function bake(recipe: GeometryRecipe, matrix: Affine): GeometryRecipe {
  const map = (points: Vec3[]) =>
    points.map((point) => tidy(applyPoint(matrix, point)));
  if (recipe.kind === "extrusion")
    return prismRecipe({
      profile: map(recipe.profile),
      holes: recipe.holes.map(map),
      vector: applyVector(matrix, [0, recipe.height, 0]),
    });
  if (recipe.kind === "loft")
    return { kind: "loft", sections: recipe.sections.map(map) };
  if (recipe.kind === "boolean")
    return {
      ...recipe,
      left: bake(recipe.left, matrix),
      right: bake(recipe.right, matrix),
    };
  if (recipe.kind === "transform")
    return bake(
      recipe.source,
      compose(
        matrix,
        instanceMatrix({
          position: recipe.translation,
          rotation: recipe.rotationY,
          scale: recipe.scale,
        }),
      ),
    );
  const scale: Vec3 = [length(matrix.x), length(matrix.y), length(matrix.z)];
  const uniform = scale.every((value) => Math.abs(value - scale[0]) < 1e-6);
  if (recipe.kind === "sweep" && uniform)
    return {
      kind: "sweep",
      profile: map(recipe.profile),
      path: map(recipe.path),
    };
  if (recipe.kind === "revolve" && uniform)
    return {
      ...recipe,
      profile: map(recipe.profile),
      holes: recipe.holes.map(map),
      axisOrigin: tidy(applyPoint(matrix, recipe.axisOrigin)),
      axisDirection: tidy(unit(applyVector(matrix, recipe.axisDirection))),
    };
  // What is left can only keep its shape exactly when it stays upright.
  const upright =
    Math.hypot(matrix.y[0], matrix.y[2]) < EPSILON * scale[1] &&
    matrix.y[1] > 0 &&
    Math.abs(matrix.x[1]) < EPSILON &&
    Math.abs(matrix.z[1]) < EPSILON;
  const square = Math.abs(dot(matrix.x, matrix.z)) < EPSILON;
  if (!upright || !square)
    throw new Error(
      recipe.kind === "edgeTreatment"
        ? "Solids with rounded or bevelled edges can only turn around the vertical axis"
        : "This curved solid cannot be stretched that way",
    );
  if (recipe.kind === "edgeTreatment" && uniform) {
    const source = bake(recipe.source, matrix) as ExtrusionRecipe;
    return { ...recipe, source, distance: recipe.distance * scale[0] };
  }
  return {
    kind: "transform",
    source: structuredClone(recipe),
    translation: tidy(matrix.origin),
    rotationY: Math.atan2(-matrix.x[2], matrix.x[0]),
    scale: tidy(scale),
  };
}

/** Points that bound a recipe; curves are sampled and cuts are ignored. */
export function recipePoints(recipe: GeometryRecipe): Vec3[] {
  if (recipe.kind === "extrusion")
    return [
      ...recipe.profile,
      ...recipe.profile.map((point) => add(point, [0, recipe.height, 0])),
    ];
  if (recipe.kind === "loft") return recipe.sections.flat();
  if (recipe.kind === "sweep")
    return recipe.path.flatMap((step) =>
      recipe.profile.map((point) => add(point, sub(step, recipe.path[0]))),
    );
  if (recipe.kind === "revolve")
    return Array.from({ length: 25 }, (_, index) =>
      rotationAbout(
        recipe.axisOrigin,
        recipe.axisDirection,
        (recipe.angle * index) / 24,
      ),
    ).flatMap((turn) => recipe.profile.map((point) => applyPoint(turn, point)));
  if (recipe.kind === "edgeTreatment") return recipePoints(recipe.source);
  if (recipe.kind === "transform") {
    const matrix = instanceMatrix({
      position: recipe.translation,
      rotation: recipe.rotationY,
      scale: recipe.scale,
    });
    return recipePoints(recipe.source).map((point) =>
      applyPoint(matrix, point),
    );
  }
  return recipe.operation === "union"
    ? [...recipePoints(recipe.left), ...recipePoints(recipe.right)]
    : recipePoints(recipe.left);
}

const footprint = (recipe: GeometryRecipe) => {
  if (recipe.kind === "extrusion")
    return {
      profile: recipe.profile,
      holes: recipe.holes,
      height: recipe.height,
    };
  const points = recipePoints(recipe);
  const range = (axis: 0 | 1 | 2) => {
    let low = Infinity;
    let high = -Infinity;
    for (const point of points) {
      low = Math.min(low, point[axis]);
      high = Math.max(high, point[axis]);
    }
    return [low, Math.max(high, low + 0.001)];
  };
  const [x, y, z] = [range(0), range(1), range(2)];
  return {
    profile: [
      [x[0], y[0], z[0]],
      [x[1], y[0], z[0]],
      [x[1], y[0], z[1]],
      [x[0], y[0], z[1]],
    ] as Vec3[],
    holes: [],
    height: y[1] - y[0],
  };
};

/** Gives a solid a new shape and refreshes its plan outline to match. */
export function withRecipe<T extends SolidLike>(
  solid: T,
  recipe: GeometryRecipe,
): T {
  const clean = structuredClone(recipe);
  return {
    ...solid,
    ...footprint(clean),
    geometry: createGeometryIdentity(
      solid.id,
      clean,
      Math.max(1, (solid.geometry?.revision ?? 0) + 1),
    ),
  };
}

export const ringNormal = (points: Vec3[]): Vec3 => {
  let normal: Vec3 = [0, 0, 0];
  for (let index = 0; index < points.length; index += 1)
    normal = add(
      normal,
      cross(
        sub(points[index], points[0]),
        sub(points[(index + 1) % points.length], points[0]),
      ),
    );
  return unit(normal);
};

/** Two directions in a plane: across, then up the slope of a wall-like face. */
export function planeAxes(normal: Vec3): { u: Vec3; v: Vec3 } {
  const u: Vec3 =
    Math.abs(normal[1]) > 0.9999 ? [1, 0, 0] : unit(cross([0, 1, 0], normal));
  return { u, v: unit(cross(normal, u)) };
}

/** Drops repeated points, points on straight runs and out-and-back spurs. */
export function simplifyRing(points: Vec3[]): Vec3[] {
  const ring = [...points];
  let changed = true;
  while (changed && ring.length > 2) {
    changed = false;
    for (let index = 0; index < ring.length; index += 1) {
      const before = ring[(index + ring.length - 1) % ring.length];
      const after = ring[(index + 1) % ring.length];
      const a = sub(ring[index], before);
      const b = sub(after, ring[index]);
      if (length(a) <= EPSILON || length(cross(unit(a), unit(b))) <= 1e-6) {
        ring.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  return ring;
}

function validRings(profile: Vec3[], holes: Vec3[][], reference: Vec3) {
  const normal = ringNormal(profile);
  if (profile.length < 3 || dot(normal, reference) < 0.5) return false;
  const { u, v } = planeAxes(normal);
  const flatten = (points: Vec3[]) =>
    points.map((point): Vec3 => {
      const offset = sub(point, profile[0]);
      return [dot(offset, u), 0, dot(offset, v)];
    });
  try {
    return Boolean(
      normalizeCompoundProfile(flatten(profile), holes.map(flatten)),
    );
  } catch {
    return false;
  }
}

function pushRing(ring: Vec3[], face: FaceLoop, distance: number) {
  const push = times(face.normal, distance);
  const onFace = (point: Vec3) =>
    Math.abs(dot(sub(point, face.origin), face.normal)) <= 1e-5;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (!onFace(a) || !onFace(b)) continue;
    // Two edges can share one plane; push only the one under the face.
    const along = unit(sub(b, a));
    const span = face.outer.map((point) => dot(sub(point, a), along));
    const overlap =
      Math.min(Math.max(...span), length(sub(b, a))) -
      Math.max(Math.min(...span), 0);
    if (overlap <= EPSILON) continue;
    return simplifyRing([
      ...ring.slice(0, index + 1),
      add(a, push),
      add(b, push),
      ...ring.slice(index + 1),
    ]);
  }
  return null;
}

/** Moves one flat face along its normal; positive distances add material. */
export function pushPullRecipe(
  recipe: GeometryRecipe,
  face: FaceLoop,
  distance: number,
): GeometryRecipe {
  if (Math.abs(distance) < 0.0005) throw new Error("Pull the face further");
  const prism = asPrism(recipe);
  if (prism) {
    const along = unit(prism.vector);
    const facing = dot(along, face.normal);
    if (Math.abs(facing) > 1 - 1e-6) {
      const size = length(prism.vector) + distance;
      if (size <= 0.001) throw new Error("That would remove the whole solid");
      return prismRecipe({
        ...prism,
        profile:
          facing > 0
            ? prism.profile
            : prism.profile.map((point) => add(point, along, -distance)),
        holes:
          facing > 0
            ? prism.holes
            : prism.holes.map((hole) =>
                hole.map((point) => add(point, along, -distance)),
              ),
        vector: times(along, size),
      });
    }
    const reference = ringNormal(prism.profile);
    const outer = pushRing(prism.profile, face, distance);
    if (outer && validRings(outer, prism.holes, reference))
      return prismRecipe({ ...prism, profile: outer });
    for (let index = 0; index < prism.holes.length; index += 1) {
      const hole = pushRing(prism.holes[index], face, distance);
      if (!hole || hole.length < 3) continue;
      const holes = prism.holes.map((ring, at) => (at === index ? hole : ring));
      if (validRings(prism.profile, holes, reference))
        return prismRecipe({ ...prism, holes });
    }
  }
  return combine(
    distance > 0 ? "union" : "subtract",
    recipe,
    prismRecipe({
      profile: face.outer,
      holes: face.holes,
      vector: times(face.normal, distance),
    }),
  );
}

/** Raises a drawn outline out of a face, or cuts it in. */
export function shapeOnFaceRecipe(
  recipe: GeometryRecipe,
  outline: Vec3[],
  normal: Vec3,
  depthAlong: number,
  outlineHoles: Vec3[][] = [],
): GeometryRecipe {
  if (Math.abs(depthAlong) < 0.0005) throw new Error("Give the shape a depth");
  // Corners read from a displayed face are slightly off, and the engine fails
  // when a cut nearly touches a side instead of lying on it.
  if (normal.some((value) => Math.abs(value) > 1 - 1e-6)) {
    const settle = (ring: Vec3[]) =>
      ring.map(
        (point) =>
          point.map((value) => Math.round(value * 1e6) / 1e6 + 0) as Vec3,
      );
    outline = settle(outline);
    outlineHoles = outlineHoles.map(settle);
  }
  const prism = asPrism(recipe);
  if (
    prism &&
    !outlineHoles.length &&
    depthAlong < 0 &&
    Math.abs(dot(unit(prism.vector), normal)) > 1 - 1e-6 &&
    -depthAlong >= length(prism.vector) - 1e-4
  ) {
    // A cut right through stays an editable hole.
    const along = unit(prism.vector);
    const hole = outline.map((point) =>
      tidy(add(point, along, -dot(sub(point, prism.profile[0]), along))),
    );
    const holes = [...prism.holes, hole];
    if (validRings(prism.profile, holes, ringNormal(prism.profile)))
      return prismRecipe({ ...prism, holes });
  }
  return combine(
    depthAlong > 0 ? "union" : "subtract",
    recipe,
    prismRecipe({
      profile: outline,
      holes: outlineHoles,
      vector: times(normal, depthAlong),
    }),
  );
}

/**
 * Carries a profile along a path with mitred corners. Lofted pieces are much
 * faster, but the engine turns a few of them inside out, so a caller that
 * passes `safe: false` must compare the result with `followMeVolume`.
 */
export function followMeRecipe(
  profile: { outer: Vec3[]; holes: Vec3[][] },
  path: Vec3[],
  safe = true,
): GeometryRecipe {
  const closed = path.length > 3 && near(path[0], path[path.length - 1], 1e-4);
  const open = simplifyPath(closed ? path.slice(0, -1) : path, closed);
  const count = open.length;
  if (count < 2) throw new Error("The path needs at least one edge");
  const segments = closed ? count : count - 1;
  if (segments > 200) throw new Error("The path has too many pieces");
  const directions = Array.from({ length: segments }, (_, index) =>
    unit(sub(open[(index + 1) % count], open[index])),
  );
  let points = [profile.outer, ...profile.holes].flat();
  let normal = ringNormal(profile.outer);
  if (dot(normal, directions[0]) < 0) normal = times(normal, -1);
  const center = times(
    profile.outer.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec3),
    1 / profile.outer.length,
  );
  if (dot(normal, directions[0]) > 1 - 1e-6) {
    // Already square to the path: keep it exactly where it was drawn.
    const slide = dot(sub(open[0], profile.outer[0]), directions[0]);
    points = points.map((point) => add(point, directions[0], slide));
  } else {
    const axis = cross(normal, directions[0]);
    const turn =
      length(axis) < 1e-9
        ? IDENTITY
        : rotationAbout(
            center,
            axis,
            Math.acos(Math.max(-1, Math.min(1, dot(normal, directions[0])))),
          );
    points = points.map((point) =>
      add(applyPoint(turn, point), sub(open[0], center)),
    );
  }
  const cutAt = (index: number) => {
    const before =
      closed || index > 0
        ? directions[(index - 1 + segments) % segments]
        : null;
    const after =
      closed || index < segments ? directions[index % segments] : null;
    const bisector = unit(add(before ?? after!, after ?? before!));
    if (dot(bisector, before ?? after!) < 0.1)
      throw new Error("The path turns back on itself too sharply");
    return bisector;
  };
  const project = (from: Vec3[], along: Vec3, at: Vec3, plane: Vec3) =>
    from.map((point) =>
      add(point, along, dot(sub(at, point), plane) / dot(along, plane)),
    );
  const sections = [project(points, directions[0], open[0], cutAt(0))];
  for (let index = 1; index <= segments; index += 1) {
    const along = directions[index - 1];
    const previous = sections[index - 1];
    const next = project(previous, along, open[index % count], cutAt(index));
    if (next.some((point, at) => dot(sub(point, previous[at]), along) <= 1e-5))
      throw new Error("The shape is too wide for a corner on this path");
    sections.push(next);
  }
  const ranges: Array<[number, number]> = [];
  let start = 0;
  for (const ring of [profile.outer, ...profile.holes]) {
    ranges.push([start, start + ring.length]);
    start += ring.length;
  }
  const tube = ([from, to]: [number, number]) =>
    unionAll(
      directions.map((along, index) => {
        const base = sections[index].slice(from, to);
        const end = sections[index + 1].slice(from, to);
        return safe
          ? mitredPrism(base, end, along)
          : loftRecipe([base.map(tidy), end.map(tidy)]);
      }),
    );
  const [outer, ...holes] = ranges.map(tube);
  return holes.length ? combine("subtract", outer, unionAll(holes)) : outer;
}

/** Volume of a lofted Follow Me recipe, by adding up its pieces. */
export function followMeVolume(recipe: GeometryRecipe): number {
  if (recipe.kind === "boolean")
    return (
      followMeVolume(recipe.left) +
      followMeVolume(recipe.right) * (recipe.operation === "union" ? 1 : -1)
    );
  if (recipe.kind !== "loft") return 0;
  const [base, end] = recipe.sections;
  const tetrahedron = (a: Vec3, b: Vec3, c: Vec3) =>
    dot(sub(a, base[0]), cross(sub(b, base[0]), sub(c, base[0]))) / 6;
  let volume = 0;
  for (let at = 0; at < base.length; at += 1) {
    const next = (at + 1) % base.length;
    volume +=
      tetrahedron(base[at], base[next], end[next]) +
      tetrahedron(base[at], end[next], end[at]) +
      tetrahedron(end[0], end[at], end[next]);
  }
  return Math.abs(volume);
}

/**
 * A straight run between two slanted ends. The engine can turn a loft with
 * slanted ends inside out, so this trims a plain prism instead.
 */
function mitredPrism(base: Vec3[], end: Vec3[], along: Vec3): GeometryRecipe {
  const square = (ring: Vec3[]) =>
    ring.every((point) => Math.abs(dot(sub(point, ring[0]), along)) < 1e-6);
  const reach = (ring: Vec3[]) => ring.map((point) => dot(point, along));
  const low = Math.min(...reach(base));
  const high = Math.max(...reach(end));
  const body = prismRecipe({
    profile: base.map((point) => add(point, along, low - dot(point, along))),
    holes: [],
    vector: times(along, high - low),
  });
  const trims = [base, end]
    .filter((ring) => !square(ring))
    .map((ring) => {
      let normal = ringNormal(ring);
      if (dot(normal, along) > 0 === (ring === base))
        normal = times(normal, -1);
      const center = times(
        ring.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec3),
        1 / ring.length,
      );
      const size =
        2 * Math.max(...ring.map((point) => length(sub(point, center)))) + 0.01;
      const { u, v } = planeAxes(normal);
      const corner = (x: number, y: number) =>
        add(add(center, u, x * size), v, y * size);
      return prismRecipe({
        profile: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
        holes: [],
        vector: times(normal, size),
      });
    });
  return trims.length ? combine("subtract", body, unionAll(trims)) : body;
}

function simplifyPath(points: Vec3[], closed: boolean) {
  const kept = points.filter(
    (point, index) => index === 0 || !near(point, points[index - 1], 1e-5),
  );
  return kept.filter((point, index) => {
    // The profile sits at the first point, even partway along an edge.
    if (index === 0 || (!closed && index === kept.length - 1)) return true;
    const before = kept[(index + kept.length - 1) % kept.length];
    const after = kept[(index + 1) % kept.length];
    return (
      length(cross(unit(sub(point, before)), unit(sub(after, point)))) > 1e-5 ||
      dot(sub(point, before), sub(after, point)) < 0
    );
  });
}
