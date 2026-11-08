// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyProject } from "./model";
import { OpenBimWorkspace } from "./OpenBimWorkspace";

afterEach(cleanup);

describe("OpenBimWorkspace", () => {
  it("preflights and applies reviewed bounded semantics through undo", () => {
    const project = createEmptyProject("openBIM UI");
    const replace = vi.fn();
    render(
      <OpenBimWorkspace project={project} replaceProjectUndoable={replace} />,
    );
    const editor = screen.getByLabelText("openBIM authoring JSON");
    const value = JSON.parse((editor as HTMLTextAreaElement).value);
    value.propertyTemplates = [
      { id: "tpl", name: "Wall", applicableEntity: "IfcWall", properties: [] },
    ];
    fireEvent.change(editor, { target: { value: JSON.stringify(value) } });
    fireEvent.click(
      screen.getByRole("button", { name: "Run openBIM preflight" }),
    );
    expect(screen.getByText(/REPLACE|ADD/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed openBIM changes" }),
    );
    expect(replace.mock.calls[0][0].propertyTemplates[0].id).toBe("tpl");
  });

  it("blocks unsupported collections and does not claim certification", () => {
    render(
      <OpenBimWorkspace
        project={createEmptyProject()}
        replaceProjectUndoable={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("openBIM authoring JSON"), {
      target: { value: '{"unknown":[]}' },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Run openBIM preflight" }),
    );
    expect(screen.getByText(/accepts only supported/i)).toBeTruthy();
    expect(
      screen.getByText(/not complete IFC schema validation/i),
    ).toBeTruthy();
  });
});
