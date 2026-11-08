import { parseEpwWeather, type WeatherSummary } from "./weather-analysis";
import type { EnergyWeatherProvenance } from "./energy-simulation";

export const WEATHER_CATALOG_SCHEMA_VERSION = 1 as const;
export const WEATHER_IMPORT_SCHEMA_VERSION = 1 as const;
export const WEATHER_CATALOG_LIMITS = {
  manifestBytes: 512 * 1024,
  stations: 2_000,
  epwBytes: 32 * 1024 * 1024,
  selectionDistanceKm: 500,
  coordinateToleranceDegrees: 0.01,
} as const;

export type WeatherStation = {
  id: string;
  name: string;
  location: {
    countryCode: string;
    region: string;
    latitude: number;
    longitude: number;
    elevationM: number;
    timeZoneHours: number;
  };
  source: {
    provider: string;
    dataset: string;
    version: string;
    license: { name: string; url: string };
    provenance: string;
  };
  artifact: {
    format: "EPW";
    fileName: string;
    sha256: string;
    byteLength: number;
  };
};

export type WeatherCatalog = {
  schemaVersion: 1;
  catalogId: string;
  catalogVersion: string;
  createdAt: string;
  stations: WeatherStation[];
};

export type WeatherStationSelection = {
  station: WeatherStation;
  distanceKm: number;
  maximumDistanceKm: number;
  method: "haversine-nearest-then-station-id";
};

export type WeatherStationImport = {
  schemaVersion: 1;
  catalogId: string;
  catalogVersion: string;
  stationId: string;
  artifactSha256: string;
  artifactByteLength: number;
  source: WeatherStation["source"];
  summary: WeatherSummary;
  energyWeather: EnergyWeatherProvenance;
  automaticDownload: false;
};

const ID = /^[a-z0-9][a-z0-9._:-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const FILE_NAME = /^[^\\/\u0000-\u001f\u007f]{1,160}\.epw$/i;
const encoder = new TextEncoder();
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => key in value);
const text = (value: unknown, maximum: number): value is string =>
  typeof value === "string" &&
  value === value.trim() &&
  value.length > 0 &&
  value.length <= maximum &&
  !/[\u0000-\u001f\u007f]/.test(value);
const finite = (value: unknown, minimum: number, maximum: number) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= minimum &&
  value <= maximum;
const integer = (value: unknown, minimum: number, maximum: number) =>
  Number.isInteger(value) && finite(value, minimum, maximum);

const parseStation = (value: unknown): WeatherStation => {
  if (
    !record(value) ||
    !exact(value, ["id", "name", "location", "source", "artifact"])
  )
    throw new Error("Invalid weather station shape");
  if (!text(value.id, 128) || !ID.test(value.id))
    throw new Error("Invalid weather station ID");
  if (!text(value.name, 160)) throw new Error("Invalid weather station name");
  const location = value.location;
  if (
    !record(location) ||
    !exact(location, [
      "countryCode",
      "region",
      "latitude",
      "longitude",
      "elevationM",
      "timeZoneHours",
    ])
  )
    throw new Error("Invalid weather station location");
  if (
    typeof location.countryCode !== "string" ||
    !/^[A-Z]{2}$/.test(location.countryCode) ||
    !text(location.region, 120) ||
    !finite(location.latitude, -90, 90) ||
    !finite(location.longitude, -180, 180) ||
    !finite(location.elevationM, -500, 9000) ||
    !finite(location.timeZoneHours, -12, 14) ||
    Math.round((location.timeZoneHours as number) * 4) !==
      (location.timeZoneHours as number) * 4
  )
    throw new Error("Invalid weather station coordinates or time zone");
  const source = value.source;
  if (
    !record(source) ||
    !exact(source, [
      "provider",
      "dataset",
      "version",
      "license",
      "provenance",
    ]) ||
    !text(source.provider, 120) ||
    !text(source.dataset, 160) ||
    typeof source.version !== "string" ||
    !VERSION.test(source.version) ||
    !text(source.provenance, 500)
  )
    throw new Error("Invalid weather source provenance");
  const license = source.license;
  if (
    !record(license) ||
    !exact(license, ["name", "url"]) ||
    !text(license.name, 160) ||
    !text(license.url, 500)
  )
    throw new Error("Invalid weather source license");
  let licenseUrl: URL;
  try {
    licenseUrl = new URL(license.url as string);
  } catch {
    throw new Error("Invalid weather source license URL");
  }
  if (
    licenseUrl.protocol !== "https:" ||
    licenseUrl.username ||
    licenseUrl.password
  )
    throw new Error("Weather source license URL must be HTTPS");
  const artifact = value.artifact;
  if (
    !record(artifact) ||
    !exact(artifact, ["format", "fileName", "sha256", "byteLength"]) ||
    artifact.format !== "EPW" ||
    typeof artifact.fileName !== "string" ||
    !FILE_NAME.test(artifact.fileName) ||
    typeof artifact.sha256 !== "string" ||
    !SHA256.test(artifact.sha256) ||
    !integer(artifact.byteLength, 1, WEATHER_CATALOG_LIMITS.epwBytes)
  )
    throw new Error("Invalid weather station artifact binding");
  return {
    id: value.id,
    name: value.name,
    location: location as WeatherStation["location"],
    source: {
      provider: source.provider,
      dataset: source.dataset,
      version: source.version,
      license: { name: license.name, url: license.url },
      provenance: source.provenance,
    } as WeatherStation["source"],
    artifact: artifact as WeatherStation["artifact"],
  };
};

export function parseWeatherCatalog(input: string | unknown): WeatherCatalog {
  if (
    encoder.encode(typeof input === "string" ? input : JSON.stringify(input))
      .byteLength > WEATHER_CATALOG_LIMITS.manifestBytes
  )
    throw new Error("Weather catalog manifest is too large");
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      throw new Error("Weather catalog manifest is not valid JSON");
    }
  }
  if (
    !record(value) ||
    !exact(value, [
      "schemaVersion",
      "catalogId",
      "catalogVersion",
      "createdAt",
      "stations",
    ])
  )
    throw new Error("Invalid weather catalog manifest shape");
  if (value.schemaVersion !== WEATHER_CATALOG_SCHEMA_VERSION)
    throw new Error("Unsupported weather catalog schema version");
  if (!text(value.catalogId, 128) || !ID.test(value.catalogId))
    throw new Error("Invalid weather catalog ID");
  if (
    typeof value.catalogVersion !== "string" ||
    !VERSION.test(value.catalogVersion)
  )
    throw new Error("Invalid weather catalog version");
  if (
    typeof value.createdAt !== "string" ||
    value.createdAt.length > 32 ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(
      value.createdAt,
    ) ||
    !Number.isFinite(Date.parse(value.createdAt))
  )
    throw new Error("Invalid weather catalog creation time");
  if (
    !Array.isArray(value.stations) ||
    value.stations.length > WEATHER_CATALOG_LIMITS.stations
  )
    throw new Error("Weather catalog station limit exceeded");
  const stations = value.stations.map(parseStation);
  if (new Set(stations.map(({ id }) => id)).size !== stations.length)
    throw new Error("Duplicate weather station ID");
  return {
    schemaVersion: 1,
    catalogId: value.catalogId,
    catalogVersion: value.catalogVersion,
    createdAt: value.createdAt,
    stations,
  };
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
export const stationDistanceKm = (
  latitude: number,
  longitude: number,
  station: WeatherStation,
) => {
  if (!finite(latitude, -90, 90) || !finite(longitude, -180, 180))
    throw new Error("Selection coordinates are invalid");
  const deltaLatitude = radians(station.location.latitude - latitude);
  const deltaLongitude = radians(station.location.longitude - longitude);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(radians(latitude)) *
      Math.cos(radians(station.location.latitude)) *
      Math.sin(deltaLongitude / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export function selectNearestWeatherStation(
  catalog: WeatherCatalog,
  latitude: number,
  longitude: number,
  maximumDistanceKm: number,
): WeatherStationSelection | null {
  if (!finite(maximumDistanceKm, 0, WEATHER_CATALOG_LIMITS.selectionDistanceKm))
    throw new Error(
      `Selection distance must be between 0 and ${WEATHER_CATALOG_LIMITS.selectionDistanceKm} km`,
    );
  const candidates = catalog.stations
    .map((station) => ({
      station,
      distanceKm: stationDistanceKm(latitude, longitude, station),
    }))
    .filter(({ distanceKm }) => distanceKm <= maximumDistanceKm)
    .sort(
      (a, b) =>
        a.distanceKm - b.distanceKm || a.station.id.localeCompare(b.station.id),
    );
  return candidates.length
    ? {
        ...candidates[0],
        maximumDistanceKm,
        method: "haversine-nearest-then-station-id",
      }
    : null;
}

const hash = async (bytes: Uint8Array) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes as BufferSource),
    ),
  ]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

/** Imports caller-supplied local bytes only. This module performs no network access or automatic download. */
export async function importWeatherStationFile(
  catalog: WeatherCatalog,
  stationId: string,
  bytes: Uint8Array,
): Promise<WeatherStationImport> {
  const station = catalog.stations.find(({ id }) => id === stationId);
  if (!station)
    throw new Error("Weather station ID is not present in the catalog");
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 1 ||
    bytes.byteLength > WEATHER_CATALOG_LIMITS.epwBytes
  )
    throw new Error("Local EPW file size is outside the supported range");
  if (bytes.byteLength !== station.artifact.byteLength)
    throw new Error("Local EPW byte length does not match the catalog binding");
  const actualHash = await hash(bytes);
  if (actualHash !== station.artifact.sha256)
    throw new Error("Local EPW SHA-256 does not match the catalog binding");
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Local EPW file is not valid UTF-8");
  }
  const summary = parseEpwWeather(content, station.artifact.fileName);
  if (
    Math.abs(summary.latitude - station.location.latitude) >
      WEATHER_CATALOG_LIMITS.coordinateToleranceDegrees ||
    Math.abs(summary.longitude - station.location.longitude) >
      WEATHER_CATALOG_LIMITS.coordinateToleranceDegrees ||
    Math.abs(summary.elevation - station.location.elevationM) > 1 ||
    Math.abs(summary.timeZone - station.location.timeZoneHours) > 0.001
  )
    throw new Error(
      "EPW LOCATION metadata does not match the selected station",
    );
  const energyWeather: EnergyWeatherProvenance = {
    fileName: station.artifact.fileName,
    sha256: actualHash,
    byteLength: bytes.byteLength,
    location: summary.locationName,
    latitude: summary.latitude,
    longitude: summary.longitude,
    timeZone: summary.timeZone,
    elevationM: summary.elevation,
    recordCount: summary.recordCount,
  };
  return {
    schemaVersion: WEATHER_IMPORT_SCHEMA_VERSION,
    catalogId: catalog.catalogId,
    catalogVersion: catalog.catalogVersion,
    stationId: station.id,
    artifactSha256: actualHash,
    artifactByteLength: bytes.byteLength,
    source: structuredClone(station.source),
    summary,
    energyWeather,
    automaticDownload: false,
  };
}
