/// <reference types="node" />
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  EXTERNAL_BUNDLE_SCHEMA,
  EXTERNAL_LIMITS,
  appendExternalAudit,
  exportExternalEvidenceBundle,
  importExternalEvidenceBundle,
  parseExternalEvidenceBundle,
  sealExternalEvidence,
  type ExternalEvidenceBundle,
  type ExternalEvidenceRecord,
  type QualificationBinding,
  type SignatureVerifier,
} from "./external-qualification";

const LOCK_ATTEMPTS = 500;
const LOCK_WAIT_MS = 10;
const sleep = (milliseconds: number) =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));

export class LocalExternalQualificationStore {
  private constructor(
    private readonly filePath: string,
    private readonly lockPath: string,
    private readonly binding: QualificationBinding,
  ) {}

  static async open(
    filePath: string,
    binding: QualificationBinding,
  ): Promise<LocalExternalQualificationStore> {
    const target = resolve(filePath);
    if (!target.toLowerCase().endsWith(".json"))
      throw new Error("Evidence store must be a JSON file");
    await mkdir(dirname(target), { recursive: true });
    const store = new LocalExternalQualificationStore(
      target,
      `${target}.lock`,
      structuredClone(binding),
    );
    await store.withLock(async () => {
      try {
        await store.read();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await store.write({
          schema: EXTERNAL_BUNDLE_SCHEMA,
          binding: structuredClone(binding),
          records: [],
          audit: [],
        });
      }
    });
    return store;
  }

  async read(
    verifySignature?: SignatureVerifier,
  ): Promise<ExternalEvidenceBundle> {
    const info = await stat(this.filePath);
    if (info.size > EXTERNAL_LIMITS.importBytes)
      throw new Error("Evidence store exceeds byte limit");
    return importExternalEvidenceBundle(
      new Uint8Array(await readFile(this.filePath)),
      verifySignature,
    );
  }

  async import(
    bundleBytes: Uint8Array,
    actor: string,
    occurredAt: string,
    verifySignature?: SignatureVerifier,
  ): Promise<ExternalEvidenceBundle> {
    const incoming = await importExternalEvidenceBundle(
      bundleBytes,
      verifySignature,
    );
    this.assertBinding(incoming.binding);
    return this.withLock(async () => {
      const current = await this.read(verifySignature);
      const records = [...current.records];
      let audit = [...current.audit];
      const existing = new Map(
        records.map((record) => [record.evidenceId, record]),
      );
      for (const record of incoming.records) {
        const prior = existing.get(record.evidenceId);
        if (prior && prior.recordSha256 !== record.recordSha256)
          throw new Error(`Evidence ID is immutable: ${record.evidenceId}`);
        if (prior) continue;
        if (records.length >= EXTERNAL_LIMITS.records)
          throw new Error("Evidence record limit exceeded");
        records.push(record);
        audit = await appendExternalAudit(audit, {
          eventId: crypto.randomUUID(),
          occurredAt,
          actor,
          action: "imported",
          evidenceId: record.evidenceId,
          detail: "Imported verified external evidence",
        });
      }
      const result = {
        schema: EXTERNAL_BUNDLE_SCHEMA,
        binding: structuredClone(this.binding),
        records: records.sort((a, b) =>
          a.evidenceId.localeCompare(b.evidenceId),
        ),
        audit,
      } as ExternalEvidenceBundle;
      await this.write(
        await parseExternalEvidenceBundle(result, verifySignature),
      );
      return result;
    });
  }

  async add(
    recordInput: Omit<ExternalEvidenceRecord, "schema" | "recordSha256">,
    actor: string,
    occurredAt: string,
    verifySignature?: SignatureVerifier,
  ): Promise<ExternalEvidenceBundle> {
    const record = await sealExternalEvidence(recordInput);
    this.assertBinding(record.binding);
    const seedAudit = await appendExternalAudit([], {
      eventId: crypto.randomUUID(),
      occurredAt,
      actor,
      action: "imported",
      evidenceId: record.evidenceId,
      detail: "Imported verified external evidence",
    });
    return this.import(
      exportExternalEvidenceBundle({
        schema: EXTERNAL_BUNDLE_SCHEMA,
        binding: this.binding,
        records: [record],
        audit: seedAudit,
      }),
      actor,
      occurredAt,
      verifySignature,
    );
  }

  async revoke(
    evidenceId: string,
    actor: string,
    occurredAt: string,
    reason: string,
    verifySignature?: SignatureVerifier,
  ): Promise<ExternalEvidenceBundle> {
    return this.transition(
      evidenceId,
      actor,
      occurredAt,
      "revoked",
      reason,
      undefined,
      verifySignature,
    );
  }

  async supersede(
    evidenceId: string,
    replacementId: string,
    actor: string,
    occurredAt: string,
    verifySignature?: SignatureVerifier,
  ): Promise<ExternalEvidenceBundle> {
    return this.transition(
      evidenceId,
      actor,
      occurredAt,
      "superseded",
      `Superseded by ${replacementId}`,
      replacementId,
      verifySignature,
    );
  }

  async export(verifySignature?: SignatureVerifier): Promise<Uint8Array> {
    return exportExternalEvidenceBundle(await this.read(verifySignature));
  }

  private async transition(
    evidenceId: string,
    actor: string,
    occurredAt: string,
    lifecycle: "revoked" | "superseded",
    detail: string,
    replacementId?: string,
    verifySignature?: SignatureVerifier,
  ): Promise<ExternalEvidenceBundle> {
    return this.withLock(async () => {
      const current = await this.read(verifySignature);
      const index = current.records.findIndex(
        (record) => record.evidenceId === evidenceId,
      );
      if (index < 0) throw new Error("Evidence record not found");
      if (current.records[index].lifecycle !== "active")
        throw new Error("Evidence record is already terminated");
      if (
        replacementId &&
        (!current.records.some(
          (record) =>
            record.evidenceId === replacementId &&
            record.lifecycle === "active",
        ) ||
          replacementId === evidenceId)
      )
        throw new Error("Active replacement evidence not found");
      const source = current.records[index];
      const {
        schema: _schema,
        recordSha256: _recordSha256,
        ...recordInput
      } = source;
      current.records[index] = await sealExternalEvidence({
        ...recordInput,
        lifecycle,
        ...(lifecycle === "revoked"
          ? { revokedAt: occurredAt, revocationReason: detail }
          : { supersededBy: replacementId }),
      });
      current.audit = await appendExternalAudit(current.audit, {
        eventId: crypto.randomUUID(),
        occurredAt,
        actor,
        action: lifecycle,
        evidenceId,
        detail,
      });
      await this.write(
        await parseExternalEvidenceBundle(current, verifySignature),
      );
      return current;
    });
  }

  private assertBinding(binding: QualificationBinding): void {
    if (JSON.stringify(binding) !== JSON.stringify(this.binding))
      throw new Error("Evidence binding does not match store");
  }

  private async write(bundle: ExternalEvidenceBundle): Promise<void> {
    const bytes = exportExternalEvidenceBundle(bundle);
    const temporary = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await writeFile(temporary, bytes, { flag: "wx" });
    try {
      await rename(temporary, this.filePath);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private async withLock<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
      try {
        const handle = await open(this.lockPath, "wx");
        try {
          return await operation();
        } finally {
          await handle.close();
          await rm(this.lockPath, { force: true });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        await sleep(LOCK_WAIT_MS);
      }
    }
    throw new Error("Evidence store lock timeout");
  }
}
