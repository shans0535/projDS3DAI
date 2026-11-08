import { Footprints, Hand, Orbit } from "lucide-react";

export type NavigationMode = "orbit" | "pan" | "walk" | "fly";

export function NavigationControls({
  mode,
  reducedMotion,
  onModeChange,
  onReducedMotionChange,
}: {
  mode: NavigationMode;
  reducedMotion: boolean;
  onModeChange: (mode: NavigationMode) => void;
  onReducedMotionChange: (enabled: boolean) => void;
}) {
  const selectMode = (next: NavigationMode) =>
    onModeChange(
      next === mode && (next === "walk" || next === "fly") ? "orbit" : next,
    );

  return (
    <>
      <button
        className={mode === "orbit" ? "active" : ""}
        aria-pressed={mode === "orbit"}
        title="Orbit: drag to rotate"
        onClick={() => selectMode("orbit")}
      >
        <Orbit size={15} /> Orbit
      </button>
      <button
        className={mode === "pan" ? "active" : ""}
        aria-pressed={mode === "pan"}
        title="Pan: drag to move"
        onClick={() => selectMode("pan")}
      >
        <Hand size={15} /> Pan
      </button>
      <button
        className={mode === "walk" ? "active" : ""}
        aria-pressed={mode === "walk"}
        title="Walk: W/A/S/D or arrow keys; Escape disables"
        onClick={() => selectMode("walk")}
      >
        <Footprints size={15} /> Walk
      </button>
      <button
        className={mode === "fly" ? "active" : ""}
        aria-pressed={mode === "fly"}
        title="Fly: W/A/S/D, Q/E; Escape disables"
        onClick={() => selectMode("fly")}
      >
        Fly
      </button>
      {(mode === "walk" || mode === "fly") && (
        <label title="Reduce navigation speed and disable sprint">
          <input
            type="checkbox"
            checked={reducedMotion}
            onChange={(event) => onReducedMotionChange(event.target.checked)}
          />
          Reduced motion
        </label>
      )}
    </>
  );
}
