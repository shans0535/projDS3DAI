import type { Project } from "./model";

export const SUPPORTED_IES_ASSET_IDS = new Set(["formai-symmetric-downlight"]);

export type LightingDiagnostic = {
  code:
    | "unlit-interior"
    | "unknown-ies"
    | "extreme-energy"
    | "viewport-ies-approximation"
    | "shadow-disabled";
  severity: "warning" | "error";
  lightId?: string;
  message: string;
};

export const analyzeLighting = (project: Project): LightingDiagnostic[] => {
  const diagnostics: LightingDiagnostic[] = [];
  const enabled = project.visualization.lights.filter(
    (light) => light.enabled && light.luminousPower > 0,
  );
  if (
    project.rooms.length > 0 &&
    enabled.length === 0 &&
    project.visualization.environment.sunIntensity < 0.1 &&
    project.visualization.environment.intensity < 0.1
  )
    diagnostics.push({
      code: "unlit-interior",
      severity: "warning",
      message:
        "Interior rooms have no effective authored or environmental light.",
    });
  for (const light of project.visualization.lights) {
    if (light.iesAssetId && !SUPPORTED_IES_ASSET_IDS.has(light.iesAssetId))
      diagnostics.push({
        code: "unknown-ies",
        severity: "error",
        lightId: light.id,
        message: `Light ${light.name} references unavailable IES asset ${light.iesAssetId}.`,
      });
    if (light.enabled && light.luminousPower > 100_000)
      diagnostics.push({
        code: "extreme-energy",
        severity: "warning",
        lightId: light.id,
        message: `Light ${light.name} exceeds the recommended 100,000 lm review threshold.`,
      });
    if (light.enabled && light.iesAssetId)
      diagnostics.push({
        code: "viewport-ies-approximation",
        severity: "warning",
        lightId: light.id,
        message: `Light ${light.name} uses a bounded cone approximation in WebGL; LuxCore uses its IES distribution.`,
      });
    if (light.enabled && !light.castShadow)
      diagnostics.push({
        code: "shadow-disabled",
        severity: "warning",
        lightId: light.id,
        message: `Light ${light.name} has shadows disabled in the interactive viewport.`,
      });
  }
  return diagnostics;
};
