import { describe, expect, it } from "vitest";
import {
  AI_IMAGE_LIMITS,
  imageProvenance,
  sanitizeAiImage,
  validateAiImageSet,
  type ImageSanitizer,
} from "./ai-images";

const png = (width = 2, height = 3) => {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};
const file = (bytes: Uint8Array, type = "image/png") => ({
  size: bytes.length,
  type,
  arrayBuffer: async () => Uint8Array.from(bytes).buffer,
});
const sanitizer: ImageSanitizer = async ({ width, height }) => ({
  bytes: png(width, height),
  width,
  height,
  mediaType: "image/png",
});

describe("bounded multimodal image context", () => {
  it("sanitizes and binds a valid image without retaining source bytes in provenance", async () => {
    const image = await sanitizeAiImage(
      file(png()),
      "screenshot",
      "revision-1",
      sanitizer,
    );
    expect(image).toMatchObject({
      mediaType: "image/png",
      width: 2,
      height: 3,
      projectRevision: "revision-1",
    });
    expect(image.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(imageProvenance([image])[0]).not.toHaveProperty("dataBase64");
  });

  it("rejects spoofed MIME, malformed/polyglot, oversized dimensions and bytes", async () => {
    await expect(
      sanitizeAiImage(file(png(), "image/jpeg"), "reference", "r", sanitizer),
    ).rejects.toThrow("does not match");
    await expect(
      sanitizeAiImage(
        file(new Uint8Array([1, 2, 3]), "image/png"),
        "reference",
        "r",
        sanitizer,
      ),
    ).rejects.toThrow("signature");
    await expect(
      sanitizeAiImage(file(png(4097, 2)), "render", "r", sanitizer),
    ).rejects.toThrow("dimensions");
    await expect(
      sanitizeAiImage(
        {
          size: AI_IMAGE_LIMITS.maxFileBytes + 1,
          type: "image/png",
          arrayBuffer: async () => new ArrayBuffer(0),
        },
        "render",
        "r",
        sanitizer,
      ),
    ).rejects.toThrow("5 MiB");
  });

  it("fails explicitly when sanitization cannot be guaranteed", async () => {
    await expect(
      sanitizeAiImage(file(png()), "screenshot", "r", async () => {
        throw new Error("no decoder");
      }),
    ).rejects.toThrow("cannot be guaranteed");
  });

  it("rejects stale revisions and excess attachment count", async () => {
    const image = await sanitizeAiImage(
      file(png()),
      "screenshot",
      "revision-1",
      sanitizer,
    );
    expect(() => validateAiImageSet([image], "revision-2")).toThrow(
      "current project revision",
    );
    expect(() =>
      validateAiImageSet(Array(5).fill(image), "revision-1"),
    ).toThrow("At most 4");
  });
});
