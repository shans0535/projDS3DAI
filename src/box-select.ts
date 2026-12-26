export type ScreenPoint = [number, number];
export type ScreenBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export const boxBetween = (a: ScreenPoint, b: ScreenPoint): ScreenBox => ({
  left: Math.min(a[0], b[0]),
  right: Math.max(a[0], b[0]),
  top: Math.min(a[1], b[1]),
  bottom: Math.max(a[1], b[1]),
});

export const inBox = ([x, y]: ScreenPoint, box: ScreenBox) =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/** Whether a line on screen passes through the box. */
export function lineTouchesBox(
  [ax, ay]: ScreenPoint,
  [bx, by]: ScreenPoint,
  box: ScreenBox,
) {
  let from = 0;
  let to = 1;
  for (const [start, change, low, high] of [
    [ax, bx - ax, box.left, box.right],
    [ay, by - ay, box.top, box.bottom],
  ]) {
    if (Math.abs(change) < 1e-9) {
      if (start < low || start > high) return false;
      continue;
    }
    const a = (low - start) / change;
    const b = (high - start) / change;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
    if (from > to) return false;
  }
  return true;
}

/** Whether a triangle on screen covers any part of the box. */
export function triangleTouchesBox(
  a: ScreenPoint,
  b: ScreenPoint,
  c: ScreenPoint,
  box: ScreenBox,
) {
  if (
    lineTouchesBox(a, b, box) ||
    lineTouchesBox(b, c, box) ||
    lineTouchesBox(c, a, box)
  )
    return true;
  const side = (p: ScreenPoint, q: ScreenPoint) =>
    Math.sign(
      (q[0] - p[0]) * (box.top - p[1]) - (q[1] - p[1]) * (box.left - p[0]),
    );
  const sides = [side(a, b), side(b, c), side(c, a)];
  return sides[0] !== 0 && sides.every((value) => value === sides[0]);
}
