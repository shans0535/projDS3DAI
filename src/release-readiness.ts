export const RELEASE_EVIDENCE_LIMITS = {
  maximumBytes: 5 * 1024 * 1024,
  maximumEvidence: 64,
  allowedExtensions: ["json", "pdf", "txt", "csv", "html", "xml"] as const,
};

export type ReleaseGateGroup =
  | "SketchUp-class authoring"
  | "openBIM / CAD"
  | "rendering / presentation"
  | "CDE / identity / security"
  | "energy / compliance"
  | "terrain / point-cloud"
  | "AI";
export type ReleaseGateStatus = "pass" | "blocked" | "expired" | "revoked";

export type ReleaseGate = {
  id: string;
  group: ReleaseGateGroup;
  title: string;
  requirement: string;
};

export const RELEASE_GATES: readonly ReleaseGate[] = [
  {
    id: "authoring-ux",
    group: "SketchUp-class authoring",
    title: "Professional authoring qualification",
    requirement:
      "Cross-project geometry, undo, accessibility, and device workflow qualification",
  },
  {
    id: "openbim-fixtures",
    group: "openBIM / CAD",
    title: "Licensed interoperability matrix",
    requirement: "Independent IFC/BCF/IDS and native DWG fixture results",
  },
  {
    id: "pdf-validation",
    group: "openBIM / CAD",
    title: "Certified publication output",
    requirement: "Licensed PDF/PDF-A engine and formal validator reports",
  },
  {
    id: "render-runtime",
    group: "rendering / presentation",
    title: "Production rendering qualification",
    requirement:
      "Real renderer binaries, representative scenes, device matrix, and codec licensing",
  },
  {
    id: "xr-devices",
    group: "rendering / presentation",
    title: "Real-device presentation matrix",
    requirement: "AR/VR hardware and accessibility qualification",
  },
  {
    id: "cde-operations",
    group: "CDE / identity / security",
    title: "Production CDE and identity operations",
    requirement:
      "Deployed CDE/IdP, backup/restore, key custody, and recovery evidence",
  },
  {
    id: "security-audit",
    group: "CDE / identity / security",
    title: "Independent security assurance",
    requirement: "Penetration test and independent security audit closure",
  },
  {
    id: "energy-benchmark",
    group: "energy / compliance",
    title: "Qualified energy workflow",
    requirement:
      "Qualified engine, licensed weather sources, benchmark evidence, and professional sign-off",
  },
  {
    id: "code-approval",
    group: "energy / compliance",
    title: "Jurisdictional compliance approval",
    requirement: "Licensed code datasets and professional approval workflow",
  },
  {
    id: "survey-qualification",
    group: "terrain / point-cloud",
    title: "Survey and civil qualification",
    requirement:
      "Measured accuracy against representative terrain and point-cloud datasets",
  },
  {
    id: "ai-evaluation",
    group: "AI",
    title: "AI release evaluation",
    requirement:
      "Pinned-model acceptance, red-team, privacy, and human-oversight evidence",
  },
  {
    id: "ai-operations",
    group: "AI",
    title: "AI operational governance",
    requirement:
      "Model license, incident response, monitoring, and change-control approval",
  },
] as const;

export type EvidenceFile = {
  id: string;
  gateId: string;
  name: string;
  mediaType: string;
  size: number;
  sha256: string;
  importedAt: string;
  reviewedAt: string;
  reviewer: string;
  provenance: string;
  expiresAt?: string;
  revokedAt?: string;
  revocationReason?: string;
};

export type GateDecision = {
  gateId: string;
  blocker: string;
  evidence?: EvidenceFile;
};
export type ReleaseReadinessState = {
  schemaVersion: 1;
  projectId: string;
  projectRevision: string;
  decisions: GateDecision[];
};

export interface LocalEvidenceReader {
  read(file: File, maximumBytes: number): Promise<ArrayBuffer>;
}

export const browserLocalEvidenceReader: LocalEvidenceReader = {
  async read(file, maximumBytes) {
    if (file.size > maximumBytes)
      throw new Error(`Evidence exceeds ${maximumBytes} byte limit`);
    return file.arrayBuffer();
  },
};

export const createReleaseReadiness = (
  projectId: string,
  projectRevision: string,
): ReleaseReadinessState => ({
  schemaVersion: 1,
  projectId,
  projectRevision,
  decisions: RELEASE_GATES.map(({ id }) => ({
    gateId: id,
    blocker: "Required external evidence has not been reviewed.",
  })),
});

const extension = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

export async function importReleaseEvidence(input: {
  state: ReleaseReadinessState;
  gateId: string;
  file: File;
  reader: LocalEvidenceReader;
  reviewer: string;
  provenance: string;
  expiresAt?: string;
  now: string;
}): Promise<ReleaseReadinessState> {
  if (!RELEASE_GATES.some(({ id }) => id === input.gateId))
    throw new Error("Unknown release gate");
  if (!input.reviewer.trim() || !input.provenance.trim())
    throw new Error("Reviewer and provenance are required");
  if (
    !RELEASE_EVIDENCE_LIMITS.allowedExtensions.includes(
      extension(input.file.name) as never,
    )
  )
    throw new Error("Unsupported evidence file type");
  const total = input.state.decisions.filter(({ evidence }) => evidence).length;
  if (total >= RELEASE_EVIDENCE_LIMITS.maximumEvidence)
    throw new Error("Evidence register is full");
  const bytes = await input.reader.read(
    input.file,
    RELEASE_EVIDENCE_LIMITS.maximumBytes,
  );
  if (
    bytes.byteLength !== input.file.size ||
    bytes.byteLength > RELEASE_EVIDENCE_LIMITS.maximumBytes
  )
    throw new Error("Evidence reader returned an invalid byte count");
  const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
  const evidence: EvidenceFile = {
    id: `${input.gateId}:${sha256}`,
    gateId: input.gateId,
    name: input.file.name,
    mediaType: input.file.type || "application/octet-stream",
    size: bytes.byteLength,
    sha256,
    importedAt: input.now,
    reviewedAt: input.now,
    reviewer: input.reviewer.trim(),
    provenance: input.provenance.trim(),
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
  };
  return {
    ...input.state,
    decisions: input.state.decisions.map((decision) =>
      decision.gateId === input.gateId
        ? { gateId: decision.gateId, blocker: "", evidence }
        : decision,
    ),
  };
}

export function gateStatus(
  decision: GateDecision,
  now: string,
): ReleaseGateStatus {
  if (decision.evidence?.revokedAt) return "revoked";
  if (decision.evidence?.expiresAt && decision.evidence.expiresAt <= now)
    return "expired";
  return decision.evidence && !decision.blocker ? "pass" : "blocked";
}

export const setGateBlocker = (
  state: ReleaseReadinessState,
  gateId: string,
  blocker: string,
): ReleaseReadinessState => ({
  ...state,
  decisions: state.decisions.map((decision) =>
    decision.gateId === gateId
      ? {
          ...decision,
          blocker: blocker.trim() || "Release owner review required.",
        }
      : decision,
  ),
});

export const removeReleaseEvidence = (
  state: ReleaseReadinessState,
  gateId: string,
): ReleaseReadinessState => ({
  ...state,
  decisions: state.decisions.map((decision) => {
    if (decision.gateId !== gateId) return decision;
    if (decision.evidence?.revokedAt)
      throw new Error("Revoked evidence is retained for audit");
    return {
      gateId,
      blocker: "Required external evidence has not been reviewed.",
    };
  }),
});

export const revokeReleaseEvidence = (
  state: ReleaseReadinessState,
  gateId: string,
  reason: string,
  now: string,
): ReleaseReadinessState => {
  if (!reason.trim()) throw new Error("Revocation reason is required");
  return {
    ...state,
    decisions: state.decisions.map((decision) =>
      decision.gateId === gateId && decision.evidence
        ? {
            ...decision,
            blocker: reason.trim(),
            evidence: {
              ...decision.evidence,
              revokedAt: now,
              revocationReason: reason.trim(),
            },
          }
        : decision,
    ),
  };
};

export function exportReleaseReadinessReport(
  state: ReleaseReadinessState,
  generatedAt: string,
): string {
  const gates = RELEASE_GATES.map((gate) => {
    const decision = state.decisions.find(({ gateId }) => gateId === gate.id)!;
    return {
      id: gate.id,
      group: gate.group,
      title: gate.title,
      requirement: gate.requirement,
      status: gateStatus(decision, generatedAt),
      blocker: decision.blocker || null,
      evidence: decision.evidence ? { ...decision.evidence } : null,
    };
  });
  return JSON.stringify(
    {
      schemaVersion: 1,
      kind: "formai.release-readiness",
      generatedAt,
      project: { id: state.projectId, revision: state.projectRevision },
      qualified: gates.every(({ status }) => status === "pass"),
      gates,
    },
    null,
    2,
  );
}
