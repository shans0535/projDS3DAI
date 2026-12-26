import { withoutStandIns } from "./component-session";
import type { Project, Vec3 } from "./model";

export type LiveViewportCamera = {
  id: string;
  position: Vec3;
  target: Vec3;
  fieldOfView: number;
};

export const liveViewportCamera: { current: LiveViewportCamera | null } = {
  current: null,
};

const sameVec = (left: Vec3, right: Vec3) =>
  left[0] === right[0] && left[1] === right[1] && left[2] === right[2];

/** The project as it should be saved or exported right now. */
export function projectWithLiveCamera(current: Project): Project {
  const project = withoutStandIns(current);
  const live = liveViewportCamera.current;
  if (!live || live.id !== project.visualization.activeCameraId) return project;
  const camera = project.visualization.cameras.find(
    (camera) => camera.id === live.id,
  );
  if (
    !camera ||
    (camera.fieldOfView === live.fieldOfView &&
      sameVec(camera.position, live.position) &&
      sameVec(camera.target, live.target))
  )
    return project;
  return {
    ...project,
    visualization: {
      ...project.visualization,
      cameras: project.visualization.cameras.map((camera) =>
        camera.id === live.id
          ? {
              ...camera,
              position: live.position,
              target: live.target,
              fieldOfView: live.fieldOfView,
            }
          : camera,
      ),
    },
  };
}
