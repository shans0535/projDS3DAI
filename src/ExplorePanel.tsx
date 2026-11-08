import { Eye, EyeOff, Pause, Play, RotateCcw, X } from "lucide-react";
import type { Level } from "./model";
import type { ExploreStop } from "./explore";

export function ExplorePanel({
  stops,
  activeStopId,
  levels,
  activeLevelId,
  touring,
  showRoofs,
  isolateLevel,
  onSelectStop,
  onSelectLevel,
  onToggleTour,
  onToggleRoofs,
  onToggleIsolation,
  onReset,
  onExit,
}: {
  stops: ExploreStop[];
  activeStopId: string;
  levels: Level[];
  activeLevelId: string;
  touring: boolean;
  showRoofs: boolean;
  isolateLevel: boolean;
  onSelectStop: (id: string) => void;
  onSelectLevel: (id: string) => void;
  onToggleTour: () => void;
  onToggleRoofs: () => void;
  onToggleIsolation: () => void;
  onReset: () => void;
  onExit: () => void;
}) {
  const active = stops.find((stop) => stop.id === activeStopId) ?? stops[0];
  return (
    <aside className="explore-panel" aria-label="Explore model">
      <header>
        <div>
          <span>Immersive presentation</span>
          <strong>{active?.label ?? "Explore"}</strong>
        </div>
        <button
          onClick={onExit}
          title="Exit Explore mode"
          aria-label="Exit Explore mode"
        >
          <X size={16} />
        </button>
      </header>
      <p>{active?.description}</p>
      <div className="explore-actions">
        <button className={touring ? "active" : ""} onClick={onToggleTour}>
          {touring ? <Pause size={14} /> : <Play size={14} />}
          {touring ? "Pause tour" : "Guided tour"}
        </button>
        <button onClick={onReset}>
          <RotateCcw size={14} /> Reset view
        </button>
      </div>
      <label>
        <span>Viewpoint</span>
        <select
          value={activeStopId}
          onChange={(event) => onSelectStop(event.target.value)}
        >
          {stops.map((stop) => (
            <option key={stop.id} value={stop.id}>
              {stop.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Active level</span>
        <select
          value={activeLevelId}
          onChange={(event) => onSelectLevel(event.target.value)}
        >
          {levels.map((level) => (
            <option key={level.id} value={level.id}>
              {level.name} · {level.elevation.toFixed(1)}m
            </option>
          ))}
        </select>
      </label>
      <div className="explore-visibility">
        <button className={showRoofs ? "active" : ""} onClick={onToggleRoofs}>
          {showRoofs ? <Eye size={14} /> : <EyeOff size={14} />}
          Roofs
        </button>
        <button
          className={isolateLevel ? "active" : ""}
          onClick={onToggleIsolation}
        >
          {isolateLevel ? <Eye size={14} /> : <EyeOff size={14} />}
          Active level
        </button>
      </div>
      <footer>
        <kbd>W A S D</kbd> walk <kbd>Q E</kbd> height · drag to look · wheel to
        zoom
      </footer>
    </aside>
  );
}
