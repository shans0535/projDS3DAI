import type { ClimateSummary } from "./model";

export type WeatherSummary = ClimateSummary & {
  latitude: number;
  longitude: number;
  timeZone: number;
  elevation: number;
};

const finite = (value: string, label: string) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed))
    throw new Error(`EPW ${label} must be numeric.`);
  return parsed;
};

export const parseEpwWeather = (
  content: string,
  sourceName: string,
): WeatherSummary => {
  const lines = content
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => line.trim());
  if (!lines.length || !lines[0].startsWith("LOCATION,"))
    throw new Error("EPW file must begin with a LOCATION header.");
  if (lines.length < 9)
    throw new Error("EPW file does not contain weather records.");
  const location = lines[0].split(",");
  if (location.length < 10)
    throw new Error("EPW LOCATION header is incomplete.");

  let dryBulbTotal = 0;
  let dryBulbMinimum = Number.POSITIVE_INFINITY;
  let dryBulbMaximum = Number.NEGATIVE_INFINITY;
  let humidityTotal = 0;
  let globalHorizontalRadiation = 0;
  let directNormalRadiation = 0;
  let diffuseHorizontalRadiation = 0;
  let heatingDegreeHours = 0;
  let coolingDegreeHours = 0;
  let recordCount = 0;

  for (const line of lines.slice(8)) {
    const fields = line.split(",");
    if (fields.length < 16) continue;
    const dryBulb = finite(fields[6], "dry-bulb temperature");
    const humidity = finite(fields[8], "relative humidity");
    if (humidity < 0 || humidity > 110)
      throw new Error("EPW relative humidity is outside the supported range.");
    const globalRadiation = Math.max(
      0,
      finite(fields[13], "global horizontal radiation"),
    );
    const directRadiation = Math.max(
      0,
      finite(fields[14], "direct normal radiation"),
    );
    const diffuseRadiation = Math.max(
      0,
      finite(fields[15], "diffuse horizontal radiation"),
    );
    dryBulbTotal += dryBulb;
    dryBulbMinimum = Math.min(dryBulbMinimum, dryBulb);
    dryBulbMaximum = Math.max(dryBulbMaximum, dryBulb);
    humidityTotal += humidity;
    globalHorizontalRadiation += globalRadiation;
    directNormalRadiation += directRadiation;
    diffuseHorizontalRadiation += diffuseRadiation;
    heatingDegreeHours += Math.max(0, 18 - dryBulb);
    coolingDegreeHours += Math.max(0, dryBulb - 24);
    recordCount += 1;
  }
  if (!recordCount)
    throw new Error("EPW file has no valid hourly weather records.");

  return {
    sourceName,
    locationName: [location[1], location[2], location[3]]
      .filter(Boolean)
      .join(", "),
    latitude: finite(location[6], "latitude"),
    longitude: finite(location[7], "longitude"),
    timeZone: finite(location[8], "time zone"),
    elevation: finite(location[9], "elevation"),
    recordCount,
    dryBulbMean: dryBulbTotal / recordCount,
    dryBulbMinimum,
    dryBulbMaximum,
    relativeHumidityMean: humidityTotal / recordCount,
    globalHorizontalRadiation,
    directNormalRadiation,
    diffuseHorizontalRadiation,
    heatingDegreeHours,
    coolingDegreeHours,
  };
};
