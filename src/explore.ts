import type { Project, Room, Vec3 } from "./model";
import type { CameraView } from "./Viewport";

export type ExploreStop = CameraView & {
  id: string;
  description: string;
  levelId?: string;
  roomId?: string;
  showRoofs?: boolean;
  isolateLevel?: boolean;
};

const elevationFor = (project: Project, levelId: string) =>
  project.levels.find((level) => level.id === levelId)?.elevation ?? 0;

export const roomCenter = (room: Room): Vec3 => [
  room.boundary.reduce((sum, point) => sum + point[0], 0) /
    room.boundary.length,
  0,
  room.boundary.reduce((sum, point) => sum + point[2], 0) /
    room.boundary.length,
];

export function roomCameraView(project: Project, room: Room): ExploreStop {
  const center = roomCenter(room);
  const elevation = elevationFor(project, room.levelId);
  return {
    id: `room-${room.id}`,
    label: room.name,
    description: `${room.area.toFixed(1)} m² · interior room view`,
    position: [center[0] - 2.5, elevation + 1.65, center[2] + 2.1],
    target: [center[0] + 1.2, elevation + 1.45, center[2] - 0.8],
    levelId: room.levelId,
    roomId: room.id,
    showRoofs: false,
    isolateLevel: true,
  };
}

export function createExploreStops(project: Project): ExploreStop[] {
  const maximumElevation = Math.max(
    ...project.levels.map((level) => level.elevation),
  );
  const exterior: ExploreStop[] = [
    {
      id: "arrival",
      label: "Arrival court",
      description: "South façade, sheltered entry and balcony",
      position: [10.5, 5.8, 13.5],
      target: [0, 2.6, 0],
      showRoofs: true,
      isolateLevel: false,
    },
    {
      id: "garden",
      label: "Garden terrace",
      description: "North façade, timber deck and reflecting pool",
      position: [-9.5, 4.2, -13],
      target: [0, 2.1, -1.2],
      showRoofs: true,
      isolateLevel: false,
    },
    {
      id: "aerial",
      label: "Architectural overview",
      description: "Roof form, structure and landscaped thresholds",
      position: [12, maximumElevation + 11, 14],
      target: [0, maximumElevation / 2, 0],
      showRoofs: true,
      isolateLevel: false,
    },
  ];
  return [
    ...exterior,
    ...project.rooms.map((room) => roomCameraView(project, room)),
  ];
}
