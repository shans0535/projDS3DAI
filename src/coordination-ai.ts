import type { ModelClash } from "./clash-detection";
import type { CoordinationIssue, Project, Vec3 } from "./model";
import type { ModelTransaction } from "./model-command";

export type CoordinationAdvice = {
  clashId: string;
  explanation: string;
  recommendation: string;
  confidence: "high" | "medium";
  issue: CoordinationIssue;
  resolution: ModelTransaction | null;
  resolutionBlockedReason?: string;
};

const overlapVolume = (overlap: Vec3) => overlap[0] * overlap[1] * overlap[2];
const center = (minimum: number, maximum: number) => (minimum + maximum) / 2;

export function createCoordinationAdvice(
  project: Project,
  clash: ModelClash,
  timestamp = new Date().toISOString(),
): CoordinationAdvice {
  const volume = overlapVolume(clash.overlap);
  const priority = clash.severity === "error" ? "high" : "medium";
  const explanation = `${clash.first.name} (${clash.first.kind}) intersects ${clash.second.name} (${clash.second.kind}) on ${clash.levelId}. The detected overlap is ${clash.overlap.map((value) => `${value.toFixed(3)} m`).join(" × ")} (${volume.toFixed(4)} m³).`;
  const issue: CoordinationIssue = {
    id: `issue-${clash.id}`,
    title: clash.title,
    description: `${explanation} Verify the proposed clearance against design intent before applying it.`,
    status: "open",
    priority,
    assignedTo: "Structural",
    sourceClashId: clash.id,
    comments: [
      {
        id: `comment-${clash.id}-ai-draft`,
        author: "FORM AI Studio",
        text: "AI coordination draft: review ownership, clearance, and downstream structural impact.",
        createdAt: timestamp,
      },
    ],
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  if (clash.second.id.startsWith("federated-")) {
    return {
      clashId: clash.id,
      explanation,
      recommendation:
        "Coordinate the change with the linked structural model owner; linked geometry is read-only.",
      confidence: "high",
      issue,
      resolution: null,
      resolutionBlockedReason:
        "The structural element belongs to a read-only federated model.",
    };
  }

  const horizontalAxis = clash.overlap[0] <= clash.overlap[2] ? 0 : 2;
  const firstCenter = center(
    clash.first.bounds.minimum[horizontalAxis],
    clash.first.bounds.maximum[horizontalAxis],
  );
  const secondCenter = center(
    clash.second.bounds.minimum[horizontalAxis],
    clash.second.bounds.maximum[horizontalAxis],
  );
  const positiveClearance =
    clash.first.bounds.maximum[horizontalAxis] -
    clash.second.bounds.minimum[horizontalAxis] +
    0.05;
  const negativeClearance =
    clash.second.bounds.maximum[horizontalAxis] -
    clash.first.bounds.minimum[horizontalAxis] +
    0.05;
  const direction =
    positiveClearance === negativeClearance
      ? secondCenter >= firstCenter
        ? 1
        : -1
      : positiveClearance < negativeClearance
        ? 1
        : -1;
  const clearance = direction > 0 ? positiveClearance : negativeClearance;
  const delta: Vec3 = [0, 0, 0];
  delta[horizontalAxis] = Number((direction * clearance).toFixed(3));
  const axisName = horizontalAxis === 0 ? "X" : "Z";

  return {
    clashId: clash.id,
    explanation,
    recommendation: `Move ${clash.second.name} ${Math.abs(delta[horizontalAxis]).toFixed(3)} m along ${axisName} to provide a 0.050 m modeled clearance. Re-run clash detection after review.`,
    confidence: "medium",
    issue,
    resolution: {
      schemaVersion: 1,
      expectedUpdatedAt: project.updatedAt,
      label: `Resolve ${clash.title}`,
      source: "ai",
      commands: [
        {
          schemaVersion: 1,
          type: "move_entity",
          entityId: clash.second.id,
          delta,
        },
      ],
    },
  };
}
