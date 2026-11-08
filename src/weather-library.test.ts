import { describe, expect, it } from "vitest";
import {
  importWeatherStationFile,
  parseWeatherCatalog,
  selectNearestWeatherStation,
  WEATHER_CATALOG_LIMITS,
} from "./weather-library";

const epw = (latitude = 51.5, longitude = -0.1) =>
  [
    `LOCATION,Test City,State,Country,Source,12345,${latitude},${longitude},0,25`,
    "DESIGN CONDITIONS,0",
    "TYPICAL/EXTREME PERIODS,0",
    "GROUND TEMPERATURES,0",
    "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0",
    "COMMENTS 1,Test fixture",
    "COMMENTS 2,Original fixture",
    "DATA PERIODS,1,1,Data,Sunday,1/1,12/31",
    "2026,1,1,1,60,flags,10,5,80,101325,0,0,0,100,200,50",
  ].join("\n");
const bytes = new TextEncoder().encode(epw());
const digest = async (value: Uint8Array) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", value as BufferSource),
    ),
  ]
    .map((item) => item.toString(16).padStart(2, "0"))
    .join("");
const catalog = async () => ({
  schemaVersion: 1,
  catalogId: "example.catalog",
  catalogVersion: "2026.1",
  createdAt: "2026-10-26T00:00:00Z",
  stations: [
    {
      id: "gb-test-001",
      name: "Test City",
      location: {
        countryCode: "GB",
        region: "State",
        latitude: 51.5,
        longitude: -0.1,
        elevationM: 25,
        timeZoneHours: 0,
      },
      source: {
        provider: "Example Provider",
        dataset: "Licensed test catalog",
        version: "2026.1",
        license: { name: "Example terms", url: "https://example.test/license" },
        provenance: "Catalog publisher record fixture; no dataset is bundled.",
      },
      artifact: {
        format: "EPW",
        fileName: "test.epw",
        sha256: await digest(bytes),
        byteLength: bytes.byteLength,
      },
    },
  ],
});

describe("weather library catalog", () => {
  it("strictly parses versioned station, license, provenance, and artifact bindings", async () => {
    expect(parseWeatherCatalog(await catalog()).stations[0]).toMatchObject({
      id: "gb-test-001",
      artifact: { byteLength: bytes.byteLength },
    });
  });
  it.each([
    [
      "unknown property",
      async () => ({
        ...(await catalog()),
        downloadUrl: "https://example.test/weather.epw",
      }),
    ],
    [
      "unsupported version",
      async () => ({ ...(await catalog()), schemaVersion: 2 }),
    ],
    [
      "insecure license URL",
      async () => {
        const value = await catalog();
        value.stations[0].source.license.url = "http://example.test/license";
        return value;
      },
    ],
    [
      "duplicate station ID",
      async () => {
        const value = await catalog();
        value.stations.push(structuredClone(value.stations[0]));
        return value;
      },
    ],
    [
      "path artifact",
      async () => {
        const value = await catalog();
        value.stations[0].artifact.fileName = "../test.epw";
        return value;
      },
    ],
  ])("rejects %s", async (_label, make) => {
    const value = await make();
    expect(() => parseWeatherCatalog(value)).toThrow();
  });
  it("bounds catalog station count and selection distance", async () => {
    const value = await catalog();
    value.stations = Array.from(
      { length: WEATHER_CATALOG_LIMITS.stations + 1 },
      (_, index) => ({
        ...structuredClone(value.stations[0]),
        id: `station-${index}`,
      }),
    );
    expect(() => parseWeatherCatalog(value)).toThrow(/too large|limit/);
    const parsed = parseWeatherCatalog(await catalog());
    expect(() => selectNearestWeatherStation(parsed, 0, 0, 501)).toThrow(
      /between/,
    );
  });
  it("selects deterministically by distance then stable station ID and returns null outside the bound", async () => {
    const value = await catalog();
    value.stations.push({
      ...structuredClone(value.stations[0]),
      id: "aa-equal",
      name: "Equal",
    });
    const parsed = parseWeatherCatalog(value);
    expect(
      selectNearestWeatherStation(parsed, 51.5, -0.1, 10)?.station.id,
    ).toBe("aa-equal");
    expect(selectNearestWeatherStation(parsed, 0, 0, 10)).toBeNull();
  });
  it("imports explicit local bytes with exact hash, length, station metadata, and simulation provenance", async () => {
    const parsed = parseWeatherCatalog(await catalog());
    const result = await importWeatherStationFile(parsed, "gb-test-001", bytes);
    expect(result).toMatchObject({
      stationId: "gb-test-001",
      automaticDownload: false,
      artifactByteLength: bytes.byteLength,
      energyWeather: { recordCount: 1 },
    });
  });
  it("fails closed on wrong ID, bytes, hash binding, and EPW location spoofing", async () => {
    const parsed = parseWeatherCatalog(await catalog());
    await expect(
      importWeatherStationFile(parsed, "missing", bytes),
    ).rejects.toThrow(/station ID/);
    await expect(
      importWeatherStationFile(parsed, "gb-test-001", bytes.slice(0, -1)),
    ).rejects.toThrow(/byte length/);
    const corrupt = bytes.slice();
    corrupt[corrupt.length - 1] ^= 1;
    await expect(
      importWeatherStationFile(parsed, "gb-test-001", corrupt),
    ).rejects.toThrow(/SHA-256/);
    const spoofBytes = new TextEncoder().encode(epw(40, -0.1));
    const spoofCatalog = await catalog();
    spoofCatalog.stations[0].artifact.byteLength = spoofBytes.byteLength;
    spoofCatalog.stations[0].artifact.sha256 = await digest(spoofBytes);
    await expect(
      importWeatherStationFile(
        parseWeatherCatalog(spoofCatalog),
        "gb-test-001",
        spoofBytes,
      ),
    ).rejects.toThrow(/LOCATION metadata/);
  });
});
