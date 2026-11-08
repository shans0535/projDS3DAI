// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavigationControls } from "./NavigationControls";

afterEach(cleanup);

describe("NavigationControls", () => {
  it("exposes accessible modes and enters walk navigation", () => {
    const onModeChange = vi.fn();
    render(
      <NavigationControls
        mode="orbit"
        reducedMotion={false}
        onModeChange={onModeChange}
        onReducedMotionChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Orbit" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Walk" }));
    expect(onModeChange).toHaveBeenCalledWith("walk");
  });

  it("toggles active walk/fly modes back to orbit", () => {
    const onModeChange = vi.fn();
    const { rerender } = render(
      <NavigationControls
        mode="walk"
        reducedMotion={false}
        onModeChange={onModeChange}
        onReducedMotionChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Walk" }));
    expect(onModeChange).toHaveBeenLastCalledWith("orbit");

    rerender(
      <NavigationControls
        mode="fly"
        reducedMotion={false}
        onModeChange={onModeChange}
        onReducedMotionChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fly" }));
    expect(onModeChange).toHaveBeenLastCalledWith("orbit");
  });

  it("reveals and updates reduced-motion control during locomotion", () => {
    const onReducedMotionChange = vi.fn();
    render(
      <NavigationControls
        mode="fly"
        reducedMotion={false}
        onModeChange={vi.fn()}
        onReducedMotionChange={onReducedMotionChange}
      />,
    );

    const reducedMotion = screen.getByRole("checkbox", {
      name: "Reduced motion",
    });
    expect(reducedMotion).not.toBeChecked();
    fireEvent.click(reducedMotion);
    expect(onReducedMotionChange).toHaveBeenCalledWith(true);
  });
});
