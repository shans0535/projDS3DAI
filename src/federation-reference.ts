import type { FederatedModelReference, Project } from "./model";

export type FederatedSourceState = "current" | "changed";

export async function sha256Text(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function withoutNestedFederation(
  project: Project,
): Omit<Project, "federatedModels"> {
  const { federatedModels: _nestedReferences, ...content } = project;
  return content;
}

export function sourceState(
  reference: FederatedModelReference,
  sourceChecksum: string,
): FederatedSourceState {
  return reference.sourceChecksum === sourceChecksum ? "current" : "changed";
}

export function refreshedFederatedReference(
  reference: FederatedModelReference,
  linkedProject: Project,
  sourceChecksum: string,
  reloadedAt = new Date().toISOString(),
): FederatedModelReference {
  return {
    ...reference,
    content: withoutNestedFederation(linkedProject),
    sourceChecksum,
    reloadedAt,
  };
}
