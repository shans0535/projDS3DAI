import { describe, expect, it } from "vitest";
import { exportProjectDxf, parseDxfLines } from "./dxf";
import { createEmptyProject } from "./model";

describe("DXF interoperability", () => {
  it("round-trips wall centerlines through ASCII DXF", () => {
    const project = createEmptyProject("DXF test");
    project.walls = [
      {
        id: "wall",
        name: "Wall",
        start: [1, 0, 2],
        end: [8, 0, 5],
        height: 3,
        thickness: 0.2,
        material: "plaster",
        levelId: project.activeLevelId,
      },
    ];
    const dxf = exportProjectDxf(project);
    expect(dxf).toContain("AC1027");
    expect(dxf).toContain("A-WALL-");
    expect(parseDxfLines(dxf).lines).toEqual([
      expect.objectContaining({ start: [1, 0, 2], end: [8, 0, 5] }),
    ]);
  });

  it("imports closed lightweight polylines and converts declared units to meters", () => {
    const content =
      "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nA-WALL\n70\n1\n10\n0\n20\n0\n10\n1000\n20\n0\n10\n1000\n20\n2000\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.units).toBe("millimeters");
    expect(result.scaleToMeters).toBe(0.001);
    expect(result.lines).toHaveLength(3);
    expect(result.lines[1]).toEqual({
      layer: "A-WALL",
      start: [1, 0, 0],
      end: [1, 0, 2],
    });
    expect(result.lines[2].end).toEqual([0, 0, 0]);
  });

  it("imports a closed classic polyline with header elevation", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nPOLYLINE\n8\nOLD\n70\n1\n30\n3\n0\nVERTEX\n10\n0\n20\n0\n30\n0\n0\nVERTEX\n10\n2\n20\n0\n30\n0\n0\nVERTEX\n10\n2\n20\n4\n30\n0\n0\nSEQEND\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]).toEqual({
      layer: "OLD",
      start: [0, 3, 0],
      end: [2, 3, 0],
    });
    expect(result.lines[2].end).toEqual([0, 3, 0]);
  });

  it("tessellates circles deterministically while preserving units and mapping", () => {
    const content =
      "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n5\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\nROUND\n10\n100\n20\n200\n30\n300\n40\n50\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.units).toBe("centimeters");
    expect(result.lines).toHaveLength(24);
    expect(result.lines[0].start).toEqual([1.5, 3, 2]);
    expect(result.lines[result.lines.length - 1].end[0]).toBeCloseTo(1.5);
    expect(result.lines[result.lines.length - 1].end[1]).toBeCloseTo(3);
    expect(result.lines[result.lines.length - 1].end[2]).toBeCloseTo(2);
  });

  it("tessellates counter-clockwise arcs that wrap through zero degrees", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nARC\n8\nARC\n10\n0\n20\n0\n40\n2\n50\n350\n51\n10\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0].start[0]).toBeCloseTo(
      2 * Math.cos((350 * Math.PI) / 180),
    );
    expect(result.lines[0].start[2]).toBeCloseTo(
      2 * Math.sin((350 * Math.PI) / 180),
    );
    expect(result.lines[1].end[0]).toBeCloseTo(
      2 * Math.cos((10 * Math.PI) / 180),
    );
    expect(result.lines[1].end[2]).toBeCloseTo(
      2 * Math.sin((10 * Math.PI) / 180),
    );
  });

  it("tessellates bounded ellipses from major-axis and ratio parameters", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nELLIPSE\n8\nOVAL\n10\n1\n20\n2\n30\n3\n11\n2\n21\n0\n31\n0\n40\n0.5\n41\n0\n42\n3.141592653589793\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toHaveLength(12);
    expect(result.lines[0].start).toEqual([3, 3, 2]);
    expect(result.lines[result.lines.length - 1].end[0]).toBeCloseTo(-1);
    expect(result.lines[result.lines.length - 1].end[1]).toBeCloseTo(3);
    expect(result.lines[result.lines.length - 1].end[2]).toBeCloseTo(2);
  });

  it("imports triangular and quadrilateral 3DFACE boundaries", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\n3DFACE\n8\nFACES\n10\n0\n20\n0\n30\n1\n11\n2\n21\n0\n31\n1\n12\n2\n22\n2\n32\n1\n13\n0\n23\n2\n33\n1\n0\n3DFACE\n8\nFACES\n10\n0\n20\n0\n11\n1\n21\n0\n12\n0\n22\n1\n13\n0\n23\n1\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toHaveLength(7);
    expect(result.lines[0]).toEqual({
      layer: "FACES",
      start: [0, 1, 0],
      end: [2, 1, 0],
    });
    expect(result.lines[3].end).toEqual([0, 1, 0]);
    expect(result.lines[6].end).toEqual([0, 0, 0]);
  });

  it("rejects malformed ellipse parameters without partial geometry", () => {
    const result = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nELLIPSE\n10\n0\n20\n0\n11\n1\n21\n0\n40\n2\n0\nENDSEC\n0\nEOF\n",
    );
    expect(result.lines).toEqual([]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Malformed DXF ELLIPSE"),
      ]),
    );
  });

  it("round-trips bounded text annotations and dimension linework", () => {
    const project = createEmptyProject("Documentation DXF");
    project.annotations = [
      {
        id: "note",
        name: "Note",
        text: "Lobby note",
        position: [2, 0, 3],
        fontSize: 12,
        levelId: project.activeLevelId,
      },
    ];
    project.dimensions = [
      {
        id: "dim",
        name: "Dimension",
        start: [0, 0, 0],
        end: [5, 0, 0],
        offset: 0.5,
        levelId: project.activeLevelId,
      },
    ];
    const parsed = parseDxfLines(exportProjectDxf(project));
    expect(parsed.lines).toEqual([
      expect.objectContaining({
        layer: "A-ANNO-DIMS",
        start: [0, 0, 0],
        end: [5, 0, 0],
      }),
    ]);
    expect(parsed.texts).toEqual([
      expect.objectContaining({
        layer: "A-ANNO-TEXT",
        position: [2, 0, 3],
        text: "Lobby note",
      }),
    ]);
    expect(parsed.texts[0].height).toBeCloseTo(12 * 0.000352778);
  });

  it("imports TEXT and multiline MTEXT with unit conversion", () => {
    const content =
      "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nTEXT\n8\nNOTES\n10\n1000\n20\n2000\n30\n3000\n40\n250\n1\nEntry\n50\n30\n0\nMTEXT\n8\nNOTES\n10\n0\n20\n0\n40\n100\n3\nFirst\\P\n1\nSecond\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.texts).toEqual([
      {
        layer: "NOTES",
        position: [1, 3, 2],
        text: "Entry",
        height: 0.25,
        rotationDegrees: 30,
      },
      {
        layer: "NOTES",
        position: [0, 0, 0],
        text: "First\nSecond",
        height: 0.1,
        rotationDegrees: 0,
      },
    ]);
  });

  it("tessellates lightweight polyline bulges deterministically", () => {
    const result = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nCURVE\n90\n2\n10\n0\n20\n0\n42\n1\n10\n2\n20\n0\n0\nENDSEC\n0\nEOF\n",
    );
    expect(result.lines).toHaveLength(12);
    expect(result.lines[0].start).toEqual([0, 0, 0]);
    expect(result.lines[result.lines.length - 1].end).toEqual([2, 0, 0]);
    expect(
      Math.max(
        ...result.lines.flatMap(({ start, end }) => [
          Math.abs(start[2]),
          Math.abs(end[2]),
        ]),
      ),
    ).toBeCloseTo(1);
  });

  it("imports bounded polyline HATCH loops as boundary linework", () => {
    const result = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nHATCH\n8\nFILL\n91\n1\n92\n2\n93\n4\n72\n0\n73\n1\n10\n0\n20\n0\n10\n2\n20\n0\n10\n2\n20\n1\n10\n0\n20\n1\n0\nENDSEC\n0\nEOF\n",
    );
    expect(result.lines).toHaveLength(4);
    expect(result.lines.every(({ layer }) => layer === "FILL")).toBe(true);
    expect(result.lines[result.lines.length - 1].end).toEqual([0, 0, 0]);
  });

  it("rejects malformed hatch counts and non-finite bulges without partial geometry", () => {
    const hatch = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nHATCH\n91\n2\n92\n2\n93\n2\n73\n1\n10\n0\n20\n0\n10\n1\n20\n0\n0\nENDSEC\n0\nEOF\n",
    );
    expect(hatch.lines).toEqual([]);
    expect(hatch.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("boundary count must match"),
      ]),
    );
    const bulge = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n10\n0\n20\n0\n42\nNaN\n10\n1\n20\n0\n0\nENDSEC\n0\nEOF\n",
    );
    expect(bulge.lines).toEqual([]);
    expect(bulge.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining("vertex or bulge")]),
    );
  });

  it("imports bounded splines deterministically", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nSPLINE\n8\nCURVES\n70\n0\n71\n2\n72\n6\n73\n3\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n10\n0\n20\n0\n10\n1\n20\n2\n10\n2\n20\n0\n0\nENDSEC\n0\nEOF\n";
    const first = parseDxfLines(content);
    const second = parseDxfLines(content);
    expect(first).toEqual(second);
    expect(first.lines).toHaveLength(12);
    expect(first.lines[0]).toEqual(
      expect.objectContaining({ layer: "CURVES", start: [0, 0, 0] }),
    );
    expect(first.lines[11].end).toEqual([2, 0, 0]);
  });

  it("imports bounded mesh face boundaries", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nMESH\n8\nSURFACE\n91\n4\n92\n5\n10\n0\n20\n0\n30\n0\n10\n2\n20\n0\n30\n0\n10\n2\n20\n1\n30\n1\n10\n0\n20\n1\n30\n1\n90\n4\n90\n0\n90\n1\n90\n2\n90\n3\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toHaveLength(4);
    expect(result.lines[0]).toEqual({
      layer: "SURFACE",
      start: [0, 0, 0],
      end: [2, 0, 0],
    });
    expect(result.lines[3].end).toEqual([0, 0, 0]);
  });

  it("imports connected line and spline HATCH edge paths", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nHATCH\n8\nFILL\n91\n1\n92\n0\n93\n2\n72\n1\n10\n0\n20\n0\n11\n2\n21\n0\n72\n4\n71\n1\n72\n4\n73\n2\n40\n0\n40\n0\n40\n1\n40\n1\n10\n2\n20\n0\n10\n0\n20\n0\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toHaveLength(13);
    expect(result.lines[0].start).toEqual([0, 0, 0]);
    expect(result.lines[result.lines.length - 1].end).toEqual([0, 0, 0]);
  });

  it("rejects adversarial spline, mesh, and disconnected hatch data without partial geometry", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nSPLINE\n71\n12\n72\n0\n73\n10001\n0\nMESH\n91\n3\n92\n4\n10\n0\n20\n0\n30\n0\n10\n1\n20\n0\n30\n0\n10\n0\n20\n1\n30\n0\n90\n3\n90\n0\n90\n1\n90\n9\n0\nHATCH\n91\n1\n92\n0\n93\n2\n72\n1\n10\n0\n20\n0\n11\n1\n21\n0\n72\n1\n10\n2\n20\n0\n11\n0\n21\n0\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toEqual([]);
    expect(result.warnings).toEqual([
      expect.stringContaining("Malformed DXF SPLINE"),
      expect.stringContaining("Malformed DXF MESH"),
      expect.stringContaining("Malformed or unsupported DXF HATCH"),
      "No supported DXF entities were found.",
    ]);
  });

  it("imports bounded point, solid, trace, xline, and ray geometry", () => {
    const result = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nPOINT\n8\nMARK\n10\n1\n20\n2\n30\n3\n0\nSOLID\n10\n0\n20\n0\n11\n2\n21\n0\n12\n2\n22\n1\n13\n0\n23\n1\n0\nTRACE\n10\n3\n20\n0\n11\n4\n21\n0\n12\n4\n22\n1\n13\n3\n23\n1\n0\nXLINE\n10\n0\n20\n0\n11\n2\n21\n0\n0\nRAY\n10\n0\n20\n0\n11\n0\n21\n2\n0\nENDSEC\n0\nEOF\n",
    );
    expect(result.points).toEqual([{ layer: "MARK", position: [1, 3, 2] }]);
    expect(result.lines).toHaveLength(10);
    expect(result.lines[8]).toEqual({
      layer: "0",
      start: [-1_000_000, 0, 0],
      end: [1_000_000, 0, 0],
    });
    expect(result.lines[9]).toEqual({
      layer: "0",
      start: [0, 0, 0],
      end: [0, 0, 1_000_000],
    });
  });

  it("imports arc and ellipse HATCH edges and rational splines deterministically", () => {
    const hatch = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nHATCH\n91\n1\n92\n0\n93\n2\n72\n2\n10\n0\n20\n0\n40\n1\n50\n0\n51\n180\n73\n1\n72\n3\n10\n0\n20\n0\n11\n1\n21\n0\n40\n0.5\n50\n180\n51\n360\n73\n1\n0\nENDSEC\n0\nEOF\n",
    );
    expect(hatch.lines).toHaveLength(24);
    expect(hatch.warnings).toEqual([]);
    const spline =
      "0\nSECTION\n2\nENTITIES\n0\nSPLINE\n70\n4\n71\n2\n72\n6\n73\n3\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n41\n1\n41\n0.5\n41\n1\n10\n0\n20\n0\n10\n1\n20\n2\n10\n2\n20\n0\n0\nENDSEC\n0\nEOF\n";
    expect(parseDxfLines(spline)).toEqual(parseDxfLines(spline));
    expect(parseDxfLines(spline).lines).toHaveLength(12);
  });

  it("rejects malformed bounded additions without partial geometry", () => {
    const result = parseDxfLines(
      "0\nSECTION\n2\nENTITIES\n0\nXLINE\n10\n0\n20\n0\n11\n0\n21\n0\n0\nSPLINE\n70\n4\n71\n1\n72\n4\n73\n2\n40\n0\n40\n0\n40\n1\n40\n1\n41\n1\n41\n0\n10\n0\n20\n0\n10\n1\n20\n0\n0\nENDSEC\n0\nEOF\n",
    );
    expect(result.lines).toEqual([]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("XLINE"),
        expect.stringContaining("Malformed DXF SPLINE"),
      ]),
    );
  });

  it("warns and fails closed for malformed numeric data, text, and unterminated polylines", () => {
    const content =
      "0\nSECTION\n2\nENTITIES\n0\nLINE\n10\ninvalid\n20\n2\n11\n3\n21\n4\n0\nCIRCLE\n10\n0\n20\n0\n40\nNaN\n0\nTEXT\n10\n0\n20\n0\n40\n-2\n1\nBad\n0\nPOLYLINE\n70\n0\n0\nVERTEX\n10\n0\n20\n0\n0\nVERTEX\n10\n1\n20\n0\n0\nENDSEC\n0\nEOF\n";
    const result = parseDxfLines(content);
    expect(result.lines).toEqual([]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("group 10 must be a finite number"),
        expect.stringContaining("CIRCLE"),
        expect.stringContaining("insertion, height, and rotation"),
        expect.stringContaining("without SEQEND"),
      ]),
    );
  });
});
