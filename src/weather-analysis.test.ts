import { describe, expect, it } from "vitest";
import { parseEpwWeather } from "./weather-analysis";

const epw = [
  "LOCATION,Test City,State,Country,Source,12345,51.5,-0.1,0,25",
  "DESIGN CONDITIONS,0",
  "TYPICAL/EXTREME PERIODS,0",
  "GROUND TEMPERATURES,0",
  "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0",
  "COMMENTS 1,Test fixture",
  "COMMENTS 2,Original fixture",
  "DATA PERIODS,1,1,Data,Sunday,1/1,12/31",
  "2026,1,1,1,60,flags,10,5,80,101325,0,0,0,100,200,50",
  "2026,1,1,2,60,flags,30,10,40,101325,0,0,0,300,400,100",
].join("\n");

describe("EPW weather analysis", () => {
  it("parses location and climate summary values", () => {
    const result = parseEpwWeather(epw, "test.epw");
    expect(result.locationName).toBe("Test City, State, Country");
    expect(result.recordCount).toBe(2);
    expect(result.dryBulbMean).toBe(20);
    expect(result.dryBulbMinimum).toBe(10);
    expect(result.dryBulbMaximum).toBe(30);
    expect(result.relativeHumidityMean).toBe(60);
    expect(result.globalHorizontalRadiation).toBe(400);
    expect(result.heatingDegreeHours).toBe(8);
    expect(result.coolingDegreeHours).toBe(6);
  });

  it("rejects files without an EPW location header", () => {
    expect(() => parseEpwWeather("invalid", "bad.epw")).toThrow(/LOCATION/);
  });
});
