export type XrMode = "immersive-vr" | "immersive-ar";
export type XrSupport = "checking" | "supported" | "unsupported";

export type XrCapabilities = {
  secureContext: boolean;
  browserAvailable: boolean;
  vr: XrSupport;
  ar: XrSupport;
};

export type XrSessionLike = {
  end(): Promise<void>;
  addEventListener(type: "end", listener: () => void): void;
  removeEventListener(type: "end", listener: () => void): void;
};

export type XrHit = { x: number; y: number; z: number };
export type XrHitTestSource = {
  hit(): Promise<XrHit | null>;
  cancel(): void;
};

export interface XrAdapter {
  isSecureContext(): boolean;
  isAvailable(): boolean;
  isSessionSupported(mode: XrMode): Promise<boolean>;
  requestSession(mode: XrMode): Promise<XrSessionLike>;
  createHitTestSource?(session: XrSessionLike): Promise<XrHitTestSource | null>;
}

export type XrTransform = {
  position: XrHit;
  scale: number;
  rotationY: number;
};

export const DEFAULT_XR_TRANSFORM: XrTransform = {
  position: { x: 0, y: 0, z: -1.5 },
  scale: 1,
  rotationY: 0,
};

const finite = (value: number, fallback: number) =>
  Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const boundedXrTransform = (
  current: XrTransform,
  update: Partial<{
    position: XrHit;
    scale: number;
    rotationY: number;
  }>,
): XrTransform => ({
  position: update.position
    ? {
        x: clamp(finite(update.position.x, current.position.x), -20, 20),
        y: clamp(finite(update.position.y, current.position.y), -5, 10),
        z: clamp(finite(update.position.z, current.position.z), -20, 20),
      }
    : { ...current.position },
  scale: clamp(finite(update.scale ?? current.scale, current.scale), 0.05, 20),
  rotationY: clamp(
    finite(update.rotationY ?? current.rotationY, current.rotationY),
    -Math.PI * 2,
    Math.PI * 2,
  ),
});

export type XrControllerState = {
  phase: "idle" | "starting" | "active" | "ending" | "error";
  mode: XrMode | null;
  message: string;
  transform: XrTransform;
  hitTestAvailable: boolean;
};

type XrRuntime = {
  setXrEnabled(enabled: boolean): void;
  bindSession(session: XrSessionLike | null): Promise<void>;
  captureView(): unknown;
  restoreView(snapshot: unknown): void;
  setDesktopControlsEnabled(enabled: boolean): void;
  applyModelTransform(transform: XrTransform): void;
};

const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
) => {
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = globalThis.setTimeout(
      () => reject(new Error(`${label} timed out`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    globalThis.clearTimeout(timer);
  }
};

let activeOwner: XrController | null = null;

export async function detectXrCapabilities(
  adapter: XrAdapter,
  timeoutMs = 3000,
): Promise<XrCapabilities> {
  const secureContext = adapter.isSecureContext();
  const browserAvailable = adapter.isAvailable();
  if (!secureContext || !browserAvailable)
    return {
      secureContext,
      browserAvailable,
      vr: "unsupported",
      ar: "unsupported",
    };
  const support = async (mode: XrMode): Promise<XrSupport> => {
    try {
      return (await withTimeout(
        adapter.isSessionSupported(mode),
        timeoutMs,
        `${mode} detection`,
      ))
        ? "supported"
        : "unsupported";
    } catch {
      return "unsupported";
    }
  };
  const [vr, ar] = await Promise.all([
    support("immersive-vr"),
    support("immersive-ar"),
  ]);
  return { secureContext, browserAvailable, vr, ar };
}

export class XrController {
  private session: XrSessionLike | null = null;
  private hitSource: XrHitTestSource | null = null;
  private snapshot: unknown;
  private listeners = new Set<(state: XrControllerState) => void>();
  private disposed = false;
  private state: XrControllerState = {
    phase: "idle",
    mode: null,
    message: "XR ready",
    transform: DEFAULT_XR_TRANSFORM,
    hitTestAvailable: false,
  };

  constructor(
    private readonly adapter: XrAdapter,
    private readonly runtime: XrRuntime,
    private readonly timeoutMs = 5000,
  ) {}

  getState = () => this.state;
  subscribe = (listener: (state: XrControllerState) => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private update(patch: Partial<XrControllerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener(this.state));
  }

  async start(mode: XrMode) {
    if (this.disposed) throw new Error("XR controller is disposed");
    if (this.state.phase !== "idle" && this.state.phase !== "error")
      throw new Error("An XR session is already starting or active");
    if (activeOwner && activeOwner !== this)
      throw new Error("Another XR session is already active");
    activeOwner = this;
    this.snapshot = this.runtime.captureView();
    this.runtime.setDesktopControlsEnabled(false);
    this.update({ phase: "starting", mode, message: `Starting ${mode}…` });
    try {
      const session = await withTimeout(
        this.adapter.requestSession(mode),
        this.timeoutMs,
        `${mode} session start`,
      );
      if (this.disposed) {
        await withTimeout(session.end(), this.timeoutMs, "orphan session end");
        throw new Error("XR controller was disposed during start");
      }
      this.session = session;
      session.addEventListener("end", this.onSessionEnd);
      this.runtime.setXrEnabled(true);
      await withTimeout(
        this.runtime.bindSession(session),
        this.timeoutMs,
        "XR renderer binding",
      );
      if (mode === "immersive-ar" && this.adapter.createHitTestSource) {
        try {
          this.hitSource = await withTimeout(
            this.adapter.createHitTestSource(session),
            this.timeoutMs,
            "AR hit test setup",
          );
        } catch {
          this.hitSource = null;
        }
      }
      this.update({
        phase: "active",
        message:
          mode === "immersive-ar"
            ? this.hitSource
              ? "AR active · placement hit testing available"
              : "AR active · fixed placement"
            : "VR active · fixed walkthrough start",
        hitTestAvailable: Boolean(this.hitSource),
      });
    } catch (error) {
      if (this.session) {
        try {
          await withTimeout(
            this.session.end(),
            this.timeoutMs,
            "failed session end",
          );
        } catch {
          // Cleanup below remains mandatory when the platform rejects session end.
        }
      }
      await this.cleanup(
        "error",
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  async placeFromHit() {
    if (this.state.mode !== "immersive-ar" || !this.hitSource) return false;
    const hit = await withTimeout(
      this.hitSource.hit(),
      this.timeoutMs,
      "AR hit test",
    );
    if (!hit) return false;
    this.setTransform({ position: hit });
    return true;
  }

  setTransform(update: Parameters<typeof boundedXrTransform>[1]) {
    const transform = boundedXrTransform(this.state.transform, update);
    this.runtime.applyModelTransform(transform);
    this.update({ transform });
  }

  async end() {
    if (!this.session) {
      await this.cleanup("idle", "XR ready");
      return;
    }
    this.update({ phase: "ending", message: "Ending XR…" });
    try {
      await withTimeout(this.session.end(), this.timeoutMs, "XR session end");
    } finally {
      await this.cleanup("idle", "XR ended");
    }
  }

  private onSessionEnd = () => {
    void this.cleanup("idle", "XR ended");
  };

  private async cleanup(phase: "idle" | "error", message: string) {
    const session = this.session;
    this.session = null;
    session?.removeEventListener("end", this.onSessionEnd);
    this.hitSource?.cancel();
    this.hitSource = null;
    try {
      await withTimeout(
        this.runtime.bindSession(null),
        this.timeoutMs,
        "XR renderer cleanup",
      );
    } catch {
      // Continue restoring the desktop view even if the renderer rejects cleanup.
    }
    this.runtime.setXrEnabled(false);
    this.runtime.setDesktopControlsEnabled(true);
    if (this.snapshot !== undefined) this.runtime.restoreView(this.snapshot);
    this.snapshot = undefined;
    if (activeOwner === this) activeOwner = null;
    this.update({ phase, mode: null, message, hitTestAvailable: false });
  }

  async dispose() {
    this.disposed = true;
    try {
      if (this.session)
        await withTimeout(this.session.end(), this.timeoutMs, "XR dispose");
    } catch {
      // Cleanup below is mandatory even when the platform does not end cleanly.
    }
    await this.cleanup("idle", "XR unavailable");
    this.listeners.clear();
  }
}

export const browserXrAdapter = (): XrAdapter => {
  const nav = navigator as Navigator & {
    xr?: {
      isSessionSupported(mode: XrMode): Promise<boolean>;
      requestSession(mode: XrMode, options?: object): Promise<XrSessionLike>;
    };
  };
  return {
    isSecureContext: () => globalThis.isSecureContext === true,
    isAvailable: () => Boolean(nav.xr),
    isSessionSupported: (mode) =>
      nav.xr?.isSessionSupported(mode) ?? Promise.resolve(false),
    requestSession: (mode) => {
      if (!nav.xr) return Promise.reject(new Error("WebXR is unavailable"));
      const options =
        mode === "immersive-ar"
          ? {
              requiredFeatures: ["local"],
              optionalFeatures: ["hit-test", "dom-overlay"],
            }
          : {
              requiredFeatures: ["local-floor"],
              optionalFeatures: ["bounded-floor"],
            };
      return nav.xr.requestSession(mode, options);
    },
  };
};
