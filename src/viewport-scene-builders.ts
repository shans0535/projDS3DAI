import * as THREE from "three";
import type {
  HostedOpening,
  ProjectVisualization,
  RoadCorridor,
  Roof,
  Stair,
  Vec3,
  Wall,
} from "./model";
import { MATERIAL_CATALOG } from "./materials";
import { materialFor } from "./viewport-helpers";
import { roadMesh } from "./road-corridor";

export function createRoadMesh(road: RoadCorridor) {
  const meshData = roadMesh(road);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(meshData.positions, 3),
  );
  geometry.setIndex(meshData.indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: 0x34383d,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  mesh.userData.viewportRole = "road-corridor";
  mesh.userData.roadId = road.id;
  mesh.receiveShadow = true;
  return mesh;
}

export function createLabelSprite(
  text: string,
  position: [number, number, number],
  id: string,
  scale = 1,
) {
  const lines = text.split("\n");
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = lines.length > 1 ? 160 : 96;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgba(24, 25, 26, 0.88)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#d6d0c5";
  context.lineWidth = 3;
  context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  context.fillStyle = "#f2eee5";
  context.font = "500 34px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  lines.forEach((line, index) =>
    context.fillText(line, canvas.width / 2, 48 + index * 54),
  );
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthTest: false,
    }),
  );
  sprite.position.set(...position);
  sprite.scale.set(
    2.8 * scale,
    (canvas.height / canvas.width) * 2.8 * scale,
    1,
  );
  sprite.userData.elementId = id;
  sprite.renderOrder = 10;
  return sprite;
}

export function addStair(
  group: THREE.Group,
  stair: Stair,
  levelElevation: number,
  material: THREE.Material,
) {
  const dx = stair.end[0] - stair.start[0];
  const dz = stair.end[2] - stair.start[2];
  const length = Math.hypot(dx, dz);
  if (length < 0.01) return;
  const ux = dx / length;
  const uz = dz / length;
  const angle = -Math.atan2(dz, dx);
  const count = Math.max(3, Math.round(stair.riserCount));
  const run = Math.min(stair.treadDepth, length / count);
  const rise = stair.height / count;
  for (let index = 0; index < count; index++) {
    const distance = Math.min(
      length - run / 2,
      index * (length / count) + run / 2,
    );
    const height = rise * (index + 1);
    const tread = new THREE.Mesh(
      new THREE.BoxGeometry(run, height, stair.width),
      material,
    );
    tread.position.set(
      stair.start[0] + ux * distance,
      levelElevation + height / 2,
      stair.start[2] + uz * distance,
    );
    tread.rotation.y = angle;
    tread.userData.elementId = stair.id;
    tread.castShadow = true;
    tread.receiveShadow = true;
    group.add(tread);
  }
}

export function addRoof(
  group: THREE.Group,
  roof: Roof,
  levelElevation: number,
  material: THREE.Material,
) {
  const x0 = Math.min(roof.start[0], roof.end[0]);
  const x1 = Math.max(roof.start[0], roof.end[0]);
  const z0 = Math.min(roof.start[2], roof.end[2]);
  const z1 = Math.max(roof.start[2], roof.end[2]);
  const ridge = roof.gableAxis === "x" ? (z0 + z1) / 2 : (x0 + x1) / 2;
  const base = levelElevation + roof.baseElevation;
  const planes: [Vec3, Vec3, Vec3, Vec3][] =
    roof.gableAxis === "x"
      ? [
          [
            [x0, base, z0],
            [x1, base, z0],
            [x1, base + roof.rise, ridge],
            [x0, base + roof.rise, ridge],
          ],
          [
            [x0, base + roof.rise, ridge],
            [x1, base + roof.rise, ridge],
            [x1, base, z1],
            [x0, base, z1],
          ],
        ]
      : [
          [
            [x0, base, z0],
            [ridge, base + roof.rise, z0],
            [ridge, base + roof.rise, z1],
            [x0, base, z1],
          ],
          [
            [ridge, base + roof.rise, z0],
            [x1, base, z0],
            [x1, base, z1],
            [ridge, base + roof.rise, z1],
          ],
        ];
  for (const corners of planes) {
    const vertices = [
      ...corners,
      ...corners.map(([x, y, z]) => [x, y - roof.thickness, z] as Vec3),
    ];
    const indices = [
      0, 1, 2, 0, 2, 3, 7, 6, 5, 7, 5, 4, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2,
      6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
    ];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices.flat(), 3),
    );
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.elementId = roof.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

export function presentationMaterial(
  kind: string,
  anisotropy = 1,
  visualization?: Pick<ProjectVisualization, "materialBindings">,
): THREE.MeshPhysicalMaterial {
  return materialFor(
    kind in MATERIAL_CATALOG ? kind : "shadow-gap",
    false,
    anisotropy,
    visualization,
  );
}

export function addOpeningVisual(
  group: THREE.Group,
  opening: HostedOpening,
  wall: Wall,
  center: [number, number],
  levelElevation: number,
  angle: number,
  selected: boolean,
  anisotropy = 1,
  visualization?: Pick<ProjectVisualization, "materialBindings">,
) {
  const assembly = new THREE.Group();
  const frameWidth = Math.min(0.11, opening.width * 0.09);
  const frameDepth = wall.thickness + 0.055;
  const panelWidth = Math.max(0.08, opening.width - frameWidth * 2);
  const panelHeight = Math.max(0.08, opening.height - frameWidth * 2);
  const frameMaterial = materialFor(
    opening.type === "window" ? "frame" : "timber",
    selected,
    anisotropy,
    visualization,
  );
  const addMember = (width: number, height: number, x: number, y: number) => {
    const member = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, frameDepth),
      frameMaterial,
    );
    member.position.set(x, y, 0);
    member.castShadow = true;
    member.receiveShadow = true;
    member.userData.elementId = opening.id;
    assembly.add(member);
  };
  addMember(frameWidth, opening.height, -opening.width / 2 + frameWidth / 2, 0);
  addMember(frameWidth, opening.height, opening.width / 2 - frameWidth / 2, 0);
  addMember(panelWidth, frameWidth, 0, opening.height / 2 - frameWidth / 2);
  addMember(panelWidth, frameWidth, 0, -opening.height / 2 + frameWidth / 2);

  if (opening.type === "window") {
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(panelWidth, panelHeight, 0.022),
      materialFor("glass", selected, anisotropy, visualization),
    );
    glass.userData.elementId = opening.id;
    glass.receiveShadow = true;
    assembly.add(glass);
    if (opening.width > 1.25) addMember(0.055, panelHeight, 0, 0);
    if (opening.width > 2.4) {
      addMember(0.05, panelHeight, -panelWidth / 4, 0);
      addMember(0.05, panelHeight, panelWidth / 4, 0);
    }
  } else {
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(
        panelWidth,
        panelHeight,
        Math.max(0.055, wall.thickness * 0.34),
      ),
      materialFor("timber", selected, anisotropy, visualization),
    );
    door.userData.elementId = opening.id;
    door.castShadow = true;
    assembly.add(door);
    const handle = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 14, 10),
      materialFor("aluminum", selected, anisotropy, visualization),
    );
    handle.position.set(panelWidth * 0.34, 0, frameDepth / 2 + 0.035);
    handle.userData.elementId = opening.id;
    assembly.add(handle);
  }

  assembly.position.set(
    center[0],
    levelElevation + opening.sillHeight + opening.height / 2,
    center[1],
  );
  assembly.rotation.y = angle;
  assembly.userData.elementId = opening.id;
  group.add(assembly);
}
