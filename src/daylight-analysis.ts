import type { HostedOpening, Project, Room, Vec3, Wall } from "./model";

export type SolarPosition = {
  altitude: number;
  azimuth: number;
  direction: Vec3;
  aboveHorizon: boolean;
};

export type RoomDaylightResult = {
  roomId: string;
  roomName: string;
  windowArea: number;
  windowToFloorRatio: number;
  solarExposure: number;
  daylightPotential: "low" | "moderate" | "high";
};

export type SolarPathSample = {
  instant: string;
  solar: SolarPosition;
};

export type SolarPath = {
  samples: SolarPathSample[];
  sunrise: string | null;
  solarNoon: string;
  sunset: string | null;
  daylightHours: number;
};

export type DaylightAnalysis = {
  calculatedAt: string;
  solar: SolarPosition;
  solarPath: SolarPath;
  rooms: RoomDaylightResult[];
  assumptions: string[];
};

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (value: number) => (value * 180) / Math.PI;
const normalizeDegrees = (value: number) => ((value % 360) + 360) % 360;

export const calculateSolarPosition = (
  latitude: number,
  longitude: number,
  instant: Date,
): SolarPosition => {
  const elapsedDays =
    (instant.valueOf() - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const meanLongitude = normalizeDegrees(280.46 + 0.9856474 * elapsedDays);
  const meanAnomaly = normalizeDegrees(357.528 + 0.9856003 * elapsedDays);
  const eclipticLongitude = radians(
    normalizeDegrees(
      meanLongitude +
        1.915 * Math.sin(radians(meanAnomaly)) +
        0.02 * Math.sin(radians(2 * meanAnomaly)),
    ),
  );
  const obliquity = radians(23.439 - 0.0000004 * elapsedDays);
  const rightAscension = Math.atan2(
    Math.cos(obliquity) * Math.sin(eclipticLongitude),
    Math.cos(eclipticLongitude),
  );
  const declination = Math.asin(
    Math.sin(obliquity) * Math.sin(eclipticLongitude),
  );
  const julianDate = instant.valueOf() / 86_400_000 + 2440587.5;
  const sidereal = radians(
    normalizeDegrees(
      280.46061837 + 360.98564736629 * (julianDate - 2451545) + longitude,
    ),
  );
  const hourAngle = sidereal - rightAscension;
  const latitudeRadians = radians(latitude);
  const altitudeRadians = Math.asin(
    Math.sin(latitudeRadians) * Math.sin(declination) +
      Math.cos(latitudeRadians) * Math.cos(declination) * Math.cos(hourAngle),
  );
  const azimuthRadians =
    Math.atan2(
      Math.sin(hourAngle),
      Math.cos(hourAngle) * Math.sin(latitudeRadians) -
        Math.tan(declination) * Math.cos(latitudeRadians),
    ) + Math.PI;
  const altitude = degrees(altitudeRadians);
  const azimuth = normalizeDegrees(degrees(azimuthRadians));
  const cosAltitude = Math.cos(altitudeRadians);
  return {
    altitude,
    azimuth,
    direction: [
      -Math.sin(radians(azimuth)) * cosAltitude,
      -Math.sin(altitudeRadians),
      -Math.cos(radians(azimuth)) * cosAltitude,
    ],
    aboveHorizon: altitude > 0,
  };
};

export const calculateSolarPath = (
  latitude: number,
  longitude: number,
  instant: Date,
  intervalMinutes = 30,
): SolarPath => {
  const dayStart = new Date(instant);
  dayStart.setUTCHours(0, 0, 0, 0);
  const samples: SolarPathSample[] = [];
  for (let minute = 0; minute <= 24 * 60; minute += intervalMinutes) {
    const sampleInstant = new Date(dayStart.valueOf() + minute * 60_000);
    samples.push({
      instant: sampleInstant.toISOString(),
      solar: calculateSolarPosition(latitude, longitude, sampleInstant),
    });
  }
  const aboveHorizon = samples.filter(({ solar }) => solar.aboveHorizon);
  const solarNoon = samples.reduce((highest, sample) =>
    sample.solar.altitude > highest.solar.altitude ? sample : highest,
  );
  return {
    samples,
    sunrise: aboveHorizon[0]?.instant ?? null,
    solarNoon: solarNoon.instant,
    sunset: aboveHorizon.length
      ? aboveHorizon[aboveHorizon.length - 1].instant
      : null,
    daylightHours: (aboveHorizon.length * intervalMinutes) / 60,
  };
};

const wallNormal = (wall: Wall): [number, number] => {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[2] - wall.start[2];
  const length = Math.hypot(dx, dz) || 1;
  return [-dz / length, dx / length];
};

const openingPosition = (
  project: Project,
  opening: HostedOpening,
): [number, number] | null => {
  const wall = project.walls.find(({ id }) => id === opening.hostWallId);
  if (!wall) return null;
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[2] - wall.start[2];
  const length = Math.hypot(dx, dz);
  if (length < 0.001) return null;
  return [
    wall.start[0] + (dx / length) * opening.offset,
    wall.start[2] + (dz / length) * opening.offset,
  ];
};

const pointInBoundary = (point: [number, number], boundary: Vec3[]) => {
  let inside = false;
  for (
    let index = 0, previous = boundary.length - 1;
    index < boundary.length;
    previous = index++
  ) {
    const [xi, , zi] = boundary[index];
    const [xj, , zj] = boundary[previous];
    if (
      zi > point[1] !== zj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - zi)) / (zj - zi) + xi
    )
      inside = !inside;
  }
  return inside;
};

const distanceToSegment = (point: [number, number], start: Vec3, end: Vec3) => {
  const dx = end[0] - start[0];
  const dz = end[2] - start[2];
  const lengthSquared = dx * dx + dz * dz;
  const projection =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            ((point[0] - start[0]) * dx + (point[1] - start[2]) * dz) /
              lengthSquared,
          ),
        );
  return Math.hypot(
    point[0] - (start[0] + projection * dx),
    point[1] - (start[2] + projection * dz),
  );
};

const roomContainsOpening = (
  project: Project,
  room: Room,
  opening: HostedOpening,
) => {
  if (opening.levelId !== room.levelId || room.boundary.length < 3)
    return false;
  const position = openingPosition(project, opening);
  if (!position) return false;
  if (pointInBoundary(position, room.boundary)) return true;
  const tolerance = 0.15;
  return room.boundary.some(
    (start, index) =>
      distanceToSegment(
        position,
        start,
        room.boundary[(index + 1) % room.boundary.length],
      ) <= tolerance,
  );
};

const resultForRoom = (
  project: Project,
  room: Room,
  solar: SolarPosition,
): RoomDaylightResult => {
  const windows = project.openings.filter(
    (opening) =>
      opening.type === "window" && roomContainsOpening(project, room, opening),
  );
  const windowArea = windows.reduce(
    (sum, opening) => sum + opening.width * opening.height,
    0,
  );
  const exposure = windows.reduce((sum, opening) => {
    const wall = project.walls.find(({ id }) => id === opening.hostWallId);
    if (!wall || !solar.aboveHorizon) return sum;
    const normal = wallNormal(wall);
    const horizontalSun: [number, number] = [
      -solar.direction[0],
      -solar.direction[2],
    ];
    return (
      sum +
      opening.width *
        opening.height *
        Math.max(
          0,
          Math.abs(normal[0] * horizontalSun[0] + normal[1] * horizontalSun[1]),
        )
    );
  }, 0);
  const windowToFloorRatio = room.area > 0 ? windowArea / room.area : 0;
  const score =
    windowToFloorRatio * 0.7 +
    (windowArea > 0 ? exposure / windowArea : 0) * 0.3;
  return {
    roomId: room.id,
    roomName: room.name,
    windowArea,
    windowToFloorRatio,
    solarExposure: exposure,
    daylightPotential:
      score >= 0.25 ? "high" : score >= 0.12 ? "moderate" : "low",
  };
};

export const analyzeDaylight = (
  project: Project,
  instant: Date,
): DaylightAnalysis => {
  const location = project.site?.location ?? {
    latitude: 0,
    longitude: 0,
    elevation: 0,
    trueNorth: 0,
    timeZone: "UTC",
  };
  const solar = calculateSolarPosition(
    location.latitude,
    location.longitude,
    instant,
  );
  const solarPath = calculateSolarPath(
    location.latitude,
    location.longitude,
    instant,
  );
  if (location.trueNorth !== 0) {
    const angle = radians(location.trueNorth);
    const [x, y, z] = solar.direction;
    solar.direction = [
      x * Math.cos(angle) - z * Math.sin(angle),
      y,
      x * Math.sin(angle) + z * Math.cos(angle),
    ];
  }
  return {
    calculatedAt: instant.toISOString(),
    solar,
    solarPath,
    rooms: project.rooms.map((room) => resultForRoom(project, room, solar)),
    assumptions: [
      "Clear-sky geometric solar position; weather files and obstructions are not included.",
      "Room potential uses boundary-associated window area, floor area, and host-wall solar orientation.",
      "Results are early-design guidance and are not regulatory compliance evidence.",
    ],
  };
};
