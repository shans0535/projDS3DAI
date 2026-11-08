export const AI_IMAGE_LIMITS = {
  maxCount: 4,
  maxFileBytes: 5 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
  maxDimension: 4096,
  maxDecodedPixels: 12_000_000,
  maxSanitizedBytes: 6 * 1024 * 1024,
} as const;

export type AiImagePurpose = "screenshot" | "render" | "reference";
export type AiImageAttachment = {
  id: string;
  purpose: AiImagePurpose;
  mediaType: "image/png";
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  projectRevision: string;
  dataBase64: string;
};
export type AiImageProvenance = Omit<AiImageAttachment, "dataBase64">;

export type ImageSanitizer = (input: {
  bytes: Uint8Array;
  declaredType: string;
  detectedType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
}) => Promise<{
  bytes: Uint8Array;
  width: number;
  height: number;
  mediaType: "image/png";
}>;

const signature = (bytes: Uint8Array) => {
  if (
    bytes.length >= 24 &&
    bytes
      .slice(0, 8)
      .every((v, i) => v === [137, 80, 78, 71, 13, 10, 26, 10][i])
  )
    return "image/png" as const;
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  )
    return "image/jpeg" as const;
  if (
    bytes.length >= 16 &&
    new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" &&
    new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp" as const;
  throw new Error("Image signature is not a supported PNG, JPEG, or WebP");
};

const dimensions = (bytes: Uint8Array, type: string): [number, number] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === "image/png") return [view.getUint32(16), view.getUint32(20)];
  if (
    type === "image/webp" &&
    new TextDecoder().decode(bytes.slice(12, 16)) === "VP8X" &&
    bytes.length >= 30
  )
    return [
      1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
      1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16),
    ];
  if (type === "image/jpeg") {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset++] !== 0xff)
        throw new Error("Malformed JPEG marker stream");
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length)
        throw new Error("Malformed JPEG segment");
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker)
      )
        return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
      offset += length;
    }
  }
  throw new Error("Image dimensions could not be verified");
};

const enforceDimensions = (width: number, height: number) => {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > AI_IMAGE_LIMITS.maxDimension ||
    height > AI_IMAGE_LIMITS.maxDimension ||
    width * height > AI_IMAGE_LIMITS.maxDecodedPixels
  )
    throw new Error(
      "Image dimensions or decoded pixel count exceed the bounded limits",
    );
};

export const canvasImageSanitizer: ImageSanitizer = async ({
  bytes,
  detectedType,
  width,
  height,
}) => {
  if (
    typeof createImageBitmap !== "function" ||
    typeof document === "undefined"
  )
    throw new Error(
      "Image metadata sanitization is unavailable in this environment",
    );
  const bitmap = await createImageBitmap(
    new Blob([bytes as BlobPart], { type: detectedType }),
  );
  try {
    if (bitmap.width !== width || bitmap.height !== height)
      throw new Error(
        "Decoded image dimensions differ from the verified header",
      );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Image sanitization canvas is unavailable");
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) =>
          value
            ? resolve(value)
            : reject(new Error("Image sanitization failed")),
        "image/png",
      ),
    );
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width,
      height,
      mediaType: "image/png",
    };
  } finally {
    bitmap.close();
  }
};

const hash = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes as BufferSource),
    ),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export async function sanitizeAiImage(
  file: Pick<File, "size" | "type" | "arrayBuffer">,
  purpose: AiImagePurpose,
  projectRevision: string,
  sanitizer: ImageSanitizer = canvasImageSanitizer,
): Promise<AiImageAttachment> {
  if (!projectRevision)
    throw new Error("Image attachment requires a project revision");
  if (file.size < 1 || file.size > AI_IMAGE_LIMITS.maxFileBytes)
    throw new Error("Image file exceeds the 5 MiB per-file limit");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("Declared image MIME type is unsupported");
  const input = new Uint8Array(await file.arrayBuffer());
  if (input.length !== file.size)
    throw new Error("Image byte length changed while reading");
  const detectedType = signature(input);
  if (detectedType !== file.type)
    throw new Error("Image MIME type does not match its signature");
  const [width, height] = dimensions(input, detectedType);
  enforceDimensions(width, height);
  let output: Awaited<ReturnType<ImageSanitizer>>;
  try {
    output = await sanitizer({
      bytes: input,
      declaredType: file.type,
      detectedType,
      width,
      height,
    });
  } catch (error) {
    throw new Error(
      `Image metadata sanitization cannot be guaranteed: ${String(error)}`,
    );
  }
  enforceDimensions(output.width, output.height);
  if (
    output.mediaType !== "image/png" ||
    signature(output.bytes) !== "image/png"
  )
    throw new Error("Sanitizer did not return a verified PNG");
  if (output.bytes.length > AI_IMAGE_LIMITS.maxSanitizedBytes)
    throw new Error("Sanitized image exceeds the 6 MiB limit");
  const sha256 = await hash(output.bytes);
  return {
    id: `img-${sha256.slice(0, 16)}`,
    purpose,
    mediaType: "image/png",
    width: output.width,
    height: output.height,
    bytes: output.bytes.length,
    sha256,
    projectRevision,
    dataBase64: base64(output.bytes),
  };
}

export function validateAiImageSet(
  images: AiImageAttachment[],
  revision: string,
) {
  if (images.length > AI_IMAGE_LIMITS.maxCount)
    throw new Error("At most 4 images may be attached");
  if (
    images.reduce((sum, image) => sum + image.bytes, 0) >
    AI_IMAGE_LIMITS.maxTotalBytes
  )
    throw new Error("Image attachments exceed the 12 MiB request limit");
  if (images.some((image) => image.projectRevision !== revision))
    throw new Error(
      "Image attachment does not target the current project revision",
    );
}

export const imageProvenance = (
  images: AiImageAttachment[],
): AiImageProvenance[] =>
  images.map(({ dataBase64: _data, ...provenance }) => provenance);
