import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import { liveViewportCamera, projectWithLiveCamera } from "./live-camera";

describe("projectWithLiveCamera", () => {
  it("writes the live viewport pose into the active camera", () => {
    const project = createInitialProject();
    const camera = project.visualization.cameras.find(
      (item) => item.id === project.visualization.activeCameraId,
    )!;
    liveViewportCamera.current = {
      id: camera.id,
      position: [4, 5, 6],
      target: [0, 1, 0],
      fieldOfView: 50,
    };
    const next = projectWithLiveCamera(project);
    expect(
      next.visualization.cameras.find((item) => item.id === camera.id),
    ).toMatchObject({
      position: [4, 5, 6],
      target: [0, 1, 0],
      fieldOfView: 50,
    });
    expect(camera.position).not.toEqual([4, 5, 6]);
    liveViewportCamera.current = null;
  });
});
