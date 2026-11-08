import { describe, expect, it } from "vitest";
import {
  boundedXrTransform,
  detectXrCapabilities,
  XrController,
  type XrAdapter,
  type XrSessionLike,
  type XrTransform,
} from "./xr";

class Session implements XrSessionLike {
  listeners = new Set<() => void>();
  ended = 0;
  async end() {
    this.ended++;
    this.listeners.forEach((listener) => listener());
  }
  addEventListener(_type: "end", listener: () => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "end", listener: () => void) {
    this.listeners.delete(listener);
  }
}

const adapter = (overrides: Partial<XrAdapter> = {}): XrAdapter => ({
  isSecureContext: () => true,
  isAvailable: () => true,
  isSessionSupported: async () => true,
  requestSession: async () => new Session(),
  ...overrides,
});

const runtime = () => {
  const events: string[] = [];
  let transform: XrTransform | null = null;
  return {
    events,
    get transform() {
      return transform;
    },
    value: {
      setXrEnabled: (enabled: boolean) => events.push(`xr:${enabled}`),
      bindSession: async (session: XrSessionLike | null) => {
        events.push(`bind:${Boolean(session)}`);
      },
      captureView: () => {
        events.push("capture");
        return "desktop-view";
      },
      restoreView: (snapshot: unknown) => events.push(`restore:${snapshot}`),
      setDesktopControlsEnabled: (enabled: boolean) =>
        events.push(`controls:${enabled}`),
      applyModelTransform: (next: XrTransform) => {
        transform = next;
        events.push("transform");
      },
    },
  };
};

describe("WebXR foundation", () => {
  it("detects VR and AR support independently", async () => {
    const capabilities = await detectXrCapabilities(
      adapter({
        isSessionSupported: async (mode) => mode === "immersive-vr",
      }),
    );
    expect(capabilities).toMatchObject({ vr: "supported", ar: "unsupported" });
  });

  it("reports unsupported and does not probe an unavailable browser", async () => {
    let probes = 0;
    const capabilities = await detectXrCapabilities(
      adapter({
        isSecureContext: () => false,
        isAvailable: () => false,
        isSessionSupported: async () => {
          probes++;
          return true;
        },
      }),
    );
    expect(capabilities).toMatchObject({
      secureContext: false,
      browserAvailable: false,
      vr: "unsupported",
      ar: "unsupported",
    });
    expect(probes).toBe(0);
  });

  it("cleans up and restores after a denied session", async () => {
    const host = runtime();
    const controller = new XrController(
      adapter({
        requestSession: async () => {
          throw new Error("permission denied");
        },
      }),
      host.value,
    );
    await expect(controller.start("immersive-vr")).rejects.toThrow(
      "permission denied",
    );
    expect(controller.getState()).toMatchObject({ phase: "error", mode: null });
    expect(host.events).toContain("restore:desktop-view");
    expect(host.events).toContain("xr:false");
  });

  it("rejects concurrent starts", async () => {
    let resolveSession!: (session: XrSessionLike) => void;
    const pending = new Promise<XrSessionLike>((resolve) => {
      resolveSession = resolve;
    });
    const controller = new XrController(
      adapter({ requestSession: () => pending }),
      runtime().value,
    );
    const first = controller.start("immersive-vr");
    await expect(controller.start("immersive-ar")).rejects.toThrow(
      "already starting or active",
    );
    resolveSession(new Session());
    await first;
    await controller.end();
  });

  it("runs a successful lifecycle and restores camera and controls", async () => {
    const session = new Session();
    const host = runtime();
    const controller = new XrController(
      adapter({ requestSession: async () => session }),
      host.value,
    );
    await controller.start("immersive-vr");
    expect(controller.getState()).toMatchObject({
      phase: "active",
      mode: "immersive-vr",
    });
    await controller.end();
    expect(host.events).toEqual(
      expect.arrayContaining([
        "capture",
        "controls:false",
        "xr:true",
        "bind:true",
        "bind:false",
        "xr:false",
        "controls:true",
        "restore:desktop-view",
      ]),
    );
  });

  it("bounds AR placement, scale, and rotation and uses hit tests", async () => {
    const source = {
      hit: async () => ({ x: 999, y: -99, z: 2 }),
      cancel: () => undefined,
    };
    const host = runtime();
    const controller = new XrController(
      adapter({ createHitTestSource: async () => source }),
      host.value,
    );
    await controller.start("immersive-ar");
    expect(await controller.placeFromHit()).toBe(true);
    controller.setTransform({ scale: 100, rotationY: 100 });
    expect(host.transform).toMatchObject({
      position: { x: 20, y: -5, z: 2 },
      scale: 20,
      rotationY: Math.PI * 2,
    });
    await controller.end();
  });

  it("cleans renderer state after binding errors and on dispose", async () => {
    const host = runtime();
    let binding = true;
    host.value.bindSession = async (session) => {
      host.events.push(`bind:${Boolean(session)}`);
      if (session && binding) {
        binding = false;
        throw new Error("bind failed");
      }
    };
    const controller = new XrController(adapter(), host.value);
    await expect(controller.start("immersive-vr")).rejects.toThrow(
      "bind failed",
    );
    await controller.dispose();
    expect(host.events).toContain("bind:false");
    expect(host.events).toContain("xr:false");
    expect(host.events).toContain("controls:true");
  });

  it("sanitizes non-finite transform input", () => {
    expect(
      boundedXrTransform(
        { position: { x: 1, y: 2, z: 3 }, scale: 1, rotationY: 0 },
        {
          position: { x: Number.NaN, y: 2, z: 3 },
          scale: Number.POSITIVE_INFINITY,
        },
      ),
    ).toMatchObject({ position: { x: 1, y: 2, z: 3 }, scale: 1 });
  });
});
