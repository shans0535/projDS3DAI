import { sha256CanonicalSync } from "./deterministic-hash";

export const LOCAL_VOICE_LIMITS = {
  bytes: 10_000_000,
  seconds: 300,
  transcriptChars: 20_000,
} as const;
export type LocalTranscriber = (request: {
  audio: Uint8Array;
  mimeType: string;
  language?: string;
  maxTranscriptChars: number;
}) => Promise<{ text: string; durationSeconds: number }>;
export type VoiceTranscription = {
  text: string;
  audioHash: string;
  provenanceHash: string;
  mimeType: string;
  language?: string;
  durationSeconds: number;
  local: true;
};

export async function transcribeLocalVoice(
  input: {
    audio: Uint8Array;
    mimeType: string;
    consent: boolean;
    requestId: string;
    projectId: string;
    revision: string;
    language?: string;
  },
  transcribe: LocalTranscriber,
): Promise<VoiceTranscription> {
  if (input.consent !== true)
    throw new Error("Per-request voice transcription consent is required");
  if (
    !(input.audio instanceof Uint8Array) ||
    !input.audio.length ||
    input.audio.byteLength > LOCAL_VOICE_LIMITS.bytes
  )
    throw new Error("Audio is empty or exceeds its byte limit");
  if (!input.mimeType.startsWith("audio/") || input.mimeType.length > 100)
    throw new Error("Audio MIME type is invalid");
  const audioHash = sha256CanonicalSync(Array.from(input.audio));
  const result = await transcribe({
    audio: input.audio.slice(),
    mimeType: input.mimeType,
    language: input.language,
    maxTranscriptChars: LOCAL_VOICE_LIMITS.transcriptChars,
  });
  const text = result.text.trim();
  if (
    !text ||
    text.length > LOCAL_VOICE_LIMITS.transcriptChars ||
    !Number.isFinite(result.durationSeconds) ||
    result.durationSeconds < 0 ||
    result.durationSeconds > LOCAL_VOICE_LIMITS.seconds
  )
    throw new Error("Transcription result is invalid or exceeds its limit");
  const base = {
    text,
    audioHash,
    mimeType: input.mimeType,
    language: input.language,
    durationSeconds: result.durationSeconds,
    local: true as const,
    requestId: input.requestId,
    projectId: input.projectId,
    revision: input.revision,
  };
  return {
    text,
    audioHash,
    mimeType: input.mimeType,
    language: input.language,
    durationSeconds: result.durationSeconds,
    local: true,
    provenanceHash: sha256CanonicalSync(base),
  };
}
