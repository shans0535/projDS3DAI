export const softwareRenderer = (name: string) =>
  /swiftshader|llvmpipe|softpipe|microsoft basic render|\bwarp\b|software|lavapipe|virtualbox|virgl|svga3d/i.test(
    name,
  );
export const hardwareCandidate = (name: string) =>
  !softwareRenderer(name) &&
  /nvidia|geforce|radeon|\bamd\b|intel|apple (gpu|[am]\d)|adreno|mali|powervr/i.test(
    name,
  );

const frames = 120;
export function frameStats(samples: number[], elapsed: number) {
  if (
    samples.length !== frames ||
    !samples.every((t) => Number.isFinite(t) && t > 0) ||
    !Number.isFinite(elapsed) ||
    elapsed <= 0
  )
    throw Error("Incomplete frame sample");
  const p95 = [...samples].sort((a, b) => a - b)[Math.ceil(frames * 0.95) - 1];
  const fps = (frames * 1000) / elapsed;
  return {
    fps,
    p95,
    pass: p95 <= 1000 / 30 + 1e-6 && fps >= 30 - 1e-6,
  };
}

export function gpuValidator(
  gl: WebGL2RenderingContext,
  name: string,
  report: (message: string) => void,
) {
  let active = false,
    timeout = 0,
    width = 0,
    height = 0,
    warmup = 0,
    start = 0,
    last = 0,
    fenceDelayed = false;
  let fence: WebGLSync | null = null;
  const samples: number[] = [];
  function finish(message: string) {
    active = false;
    window.clearTimeout(timeout);
    document.removeEventListener("visibilitychange", interrupt);
    if (fence) gl.deleteSync(fence);
    fence = null;
    report(message);
  }
  function interrupt() {
    finish("Interrupted. Keep this view visible and unchanged.");
  }
  function run() {
    if (active) return finish("");
    if (!hardwareCandidate(name))
      return finish("Hardware unverified · " + (name || "Renderer hidden"));
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR)
      return finish("Failed · Full-quality WebGL unavailable");
    width = gl.drawingBufferWidth;
    height = gl.drawingBufferHeight;
    warmup = 10;
    fenceDelayed = false;
    samples.length = 0;
    active = true;
    document.addEventListener("visibilitychange", interrupt);
    timeout = window.setTimeout(() => finish("Failed · GPU timed out"), 20000);
    report("Measuring 120 frames…");
  }
  function frame(fullQuality: boolean) {
    if (!active) return;
    if (
      document.hidden ||
      !width ||
      !height ||
      width !== gl.drawingBufferWidth ||
      height !== gl.drawingBufferHeight
    )
      return interrupt();
    if (!fullQuality || gl.isContextLost())
      return finish("Failed · Full-quality WebGL unavailable");
    const now = performance.now();
    if (warmup > 0) {
      warmup--;
      start = last = now;
      return;
    }
    if (!fence) {
      const delta = now - last;
      if (!Number.isFinite(delta) || delta <= 0)
        return finish("Failed · Clock unavailable");
      samples.push(delta);
      last = now;
      if (samples.length === frames) {
        fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!fence) return finish("Failed · Cannot verify GPU completion");
        gl.flush();
      }
      return;
    }
    const status = gl.clientWaitSync(fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) {
      fenceDelayed = true;
      return;
    }
    if (status !== gl.CONDITION_SATISFIED && status !== gl.ALREADY_SIGNALED)
      return finish("Failed · GPU fence error");
    if (gl.getError() !== gl.NO_ERROR)
      return finish("Failed · Full-quality WebGL unavailable");
    let stats: ReturnType<typeof frameStats>;
    try {
      // Only include post-submission drain time when the GPU was still busy on the next frame.
      stats = frameStats(samples, (fenceDelayed ? now : last) - start);
    } catch {
      return finish("Failed · Incomplete frame sample");
    }
    const { pass, fps, p95 } = stats;
    finish(
      [
        pass ? "Passed" : "Below target",
        name,
        width + "×" + height,
        "120 frames",
        fps.toFixed(1) + " fps",
        "p95 " + p95.toFixed(2) + " ms",
      ].join(" · "),
    );
  }
  return {
    run,
    frame,
    get rendering() {
      return active && !fence;
    },
    get active() {
      return active;
    },
    dispose() {
      finish("");
    },
  };
}
