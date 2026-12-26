// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LazyWorkspaceBoundary } from "./LazyWorkspaceBoundary";

// Test files share one page, so nothing may be left behind.
afterEach(cleanup);

function Broken(): never {
  throw new Error("chunk unavailable");
}

describe("LazyWorkspaceBoundary", () => {
  it("announces accessible loading status", () => {
    render(
      <LazyWorkspaceBoundary label="production workspace" loading>
        <span>ready</span>
      </LazyWorkspaceBoundary>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading production workspace…",
    );
  });

  it("announces load failures and permits a retry", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <LazyWorkspaceBoundary label="production workspace">
        <Broken />
      </LazyWorkspaceBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "production workspace could not be loaded",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
