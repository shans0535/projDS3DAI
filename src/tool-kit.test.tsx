// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { useEntry, useTool, type ToolContext } from "./tool-kit";

afterEach(cleanup);

/** A tool that is under way from the first press until Escape. */
function mount() {
  const calls: string[] = [];
  const host = createRef<HTMLDivElement>() as { current: HTMLDivElement };
  const context: ToolContext = {
    host,
    viewMode: "perspective",
    step: 0.1,
    camera: { current: null },
    model: { current: new THREE.Group() },
    overlay: { current: new THREE.Group() },
    needsFrame: { current: false },
    setHint: () => undefined,
    busy: () => false,
    cuts: () => [],
    previewCuts: () => undefined,
  };
  function Tool() {
    let active = false;
    const { node, api } = useEntry({
      label: "Size",
      units: "m",
      submit: (text) => calls.push(`submit ${text}`),
    });
    useTool(context, () => ({
      down: () => {
        active = true;
        api.show("1.500");
        return true;
      },
      up: () => void calls.push("up"),
      active: () => active,
      key: (event) => {
        if (!active || event.key !== "Escape") return false;
        active = false;
        calls.push("cancel");
        return true;
      },
    }));
    return node;
  }
  render(
    <div ref={host}>
      <canvas data-testid="canvas" />
      <Tool />
    </div>,
  );
  return calls;
}
const press = () =>
  fireEvent.pointerDown(screen.getByTestId("canvas"), { button: 0 });

it("keeps clicks and keys in the size box away from the model", () => {
  const calls = mount();
  press();
  fireEvent.pointerUp(window, { button: 0 });
  expect(calls).toEqual(["up"]);
  const box = screen.getByLabelText<HTMLInputElement>("Size");
  fireEvent.pointerDown(box, { button: 0 });
  fireEvent.pointerUp(box, { button: 0 });
  const app = vi.fn();
  window.addEventListener("keydown", app);
  fireEvent.keyDown(box, { key: "a", ctrlKey: true });
  fireEvent.keyDown(box, { key: "d", ctrlKey: true });
  window.removeEventListener("keydown", app);
  fireEvent.keyDown(box, { key: "Delete" });
  expect(app).not.toHaveBeenCalled();
  expect(calls).toEqual(["up"]);
  fireEvent.change(box, { target: { value: "0.75" } });
  fireEvent.submit(box.form!);
  expect(calls).toEqual(["up", "submit 0.75"]);
});

it("cancels what is under way before the app's own shortcuts run", () => {
  const calls = mount();
  press();
  const app = vi.fn((event: KeyboardEvent) => event.key);
  window.addEventListener("keydown", app);
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(app).not.toHaveBeenCalled();
  press();
  fireEvent.keyDown(window, { key: "Delete" });
  window.removeEventListener("keydown", app);
  expect(app).toHaveReturnedWith("Delete");
  expect(calls).toEqual(["cancel", "cancel"]);
});
