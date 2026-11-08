import { describe, expect, it } from "vitest";
import {
  assessCapabilities,
  capabilitySummary,
  parseProductCapabilities,
  PRODUCT_CAPABILITIES,
} from "./product-capabilities";

describe("product capability qualification", () => {
  it("strictly migrates legacy records and rejects duplicates, cycles, unknown references, and future assessment", () => {
    const legacy = PRODUCT_CAPABILITIES.map(
      ({
        subCapabilities: _subCapabilities,
        dependencies: _dependencies,
        requiredEvidence: _requiredEvidence,
        externalGates: _externalGates,
        lastAssessedAt: _lastAssessedAt,
        ...capability
      }) => capability,
    );
    const migrated = parseProductCapabilities(legacy);
    expect(
      migrated.every(({ lastAssessedAt }) => lastAssessedAt.startsWith("1970")),
    ).toBe(true);

    expect(() =>
      parseProductCapabilities([
        ...PRODUCT_CAPABILITIES,
        PRODUCT_CAPABILITIES[0],
      ]),
    ).toThrow(/Duplicate capability/);
    expect(() =>
      parseProductCapabilities(
        PRODUCT_CAPABILITIES.map((item, index) =>
          index === 0 ? { ...item, dependencies: ["missing"] } : item,
        ),
      ),
    ).toThrow(/unknown missing/);
    expect(() =>
      parseProductCapabilities(
        PRODUCT_CAPABILITIES.map((item, index) =>
          index === 0 ? { ...item, dependencies: [item.id] } : item,
        ),
      ),
    ).toThrow(/cycle/);
    expect(() =>
      parseProductCapabilities(
        PRODUCT_CAPABILITIES.map((item, index) =>
          index === 0
            ? { ...item, lastAssessedAt: "2999-01-01T00:00:00.000Z" }
            : item,
        ),
      ),
    ).toThrow(/assessment time/);
  });

  it("rejects future, expired, and duplicate evidence records", () => {
    const now = "2026-10-26T00:00:00.000Z";
    expect(() =>
      assessCapabilities(
        PRODUCT_CAPABILITIES,
        [{ id: "authoring-tests", issuedAt: "2026-10-27T00:00:00.000Z" }],
        now,
      ),
    ).toThrow(/future/);
    expect(() =>
      assessCapabilities(
        PRODUCT_CAPABILITIES,
        [
          {
            id: "authoring-tests",
            issuedAt: "2026-10-20T00:00:00.000Z",
            expiresAt: "2026-10-25T00:00:00.000Z",
          },
        ],
        now,
      ),
    ).toThrow(/expired/);
    expect(() =>
      assessCapabilities(
        PRODUCT_CAPABILITIES,
        ["authoring-tests", "authoring-tests"],
        now,
      ),
    ).toThrow(/duplicated/);
  });

  it("fails closed when qualification evidence, children, or external gates are outstanding", () => {
    const assessed = assessCapabilities(PRODUCT_CAPABILITIES, [
      "authoring-tests",
    ]);
    const modeling = assessed.find(({ id }) => id === "direct-modeling");
    const skp = assessed.find(({ id }) => id === "skp");
    expect(modeling?.effectiveStatus).toBe("partial");
    expect(modeling?.blockers).toContain(
      "child not qualified: dynamic-components",
    );
    expect(skp?.blockers).toContain("external gate: licensed-skp-sdk");
    expect(assessed.map(({ id }) => id)).toEqual(
      [...assessed.map(({ id }) => id)].sort(),
    );
  });

  it("tracks every studio domain without claiming unqualified parity", () => {
    expect(new Set(PRODUCT_CAPABILITIES.map(({ group }) => group))).toEqual(
      new Set([
        "modeling",
        "documentation",
        "visualization",
        "openBIM",
        "studio",
        "ai",
      ]),
    );
    expect(capabilitySummary().complete).toBe(false);
    expect(capabilitySummary().partial).toBeGreaterThan(0);
    const ai = PRODUCT_CAPABILITIES.find(({ id }) => id === "ai-assistant");
    expect(ai).toMatchObject({ group: "ai", status: "partial" });
    expect(ai?.evidence).toContain(
      "strict versioned bounded internal AI evaluation/red-team suites plus deterministic adversarial corpus for revision replay, unknown fields/commands, malformed geometry, absent references, operation bounds, and prompt-shaped payload fields",
    );
    expect(ai?.evidence).toContain(
      "strict opt-in local retrieval-source contract with exact per-request consent, sensitivity policy, deterministic personal-data redaction, content hashes, source/project revision binding, and sanitized provenance",
    );
    expect(ai?.evidence).toContain(
      "persistent bounded project-bound audit dashboard with policy decisions, sanitized provenance, current/prior revision filtering, strict versioned parsing, and a SHA-256 hash chain that hides all evidence on tamper or storage failure",
    );
    expect(ai?.evidence).toContain(
      "internal runner evidence only; not an independent AI, security, architectural, or professional assessment",
    );
    expect(ai?.evidence).toContain(
      "strict deterministic review-only specialist templates for architecture, structure, MEP, envelope, cost, and sequencing, each with explicit evidence, assumptions, staged dependencies, confidence, verification hold points, and professional disclaimers",
    );
    expect(ai?.evidence).toContain(
      "planning remains partial: templates are curated workflow guidance, not architecture/engineering design, system sizing, envelope certification, cost advice, construction means-and-methods, safety planning, or professional validation",
    );
  });

  it("reports bounded issue, revision, title-block, and schedule output foundations", () => {
    const documentation = PRODUCT_CAPABILITIES.find(
      ({ id }) => id === "documentation",
    );
    expect(documentation).toMatchObject({ status: "partial" });
    expect(documentation?.evidence).toContain(
      "strict bounded durable drawing issue register with purpose/status/author/checker metadata and exact sheet-revision bindings",
    );
    expect(documentation?.evidence).toContain(
      "deterministic selected-sheet publishing with project/revision identity, complete ordered revision histories, filtered issue-register metadata, schedule rows, title-block metadata, warnings, and SHA-256 sheet/package integrity",
    );
    expect(documentation?.evidence).toContain(
      "documentation remains partial; no bundled certified PDF or standards compliance claim",
    );
  });

  it("reports production sweep and loft workflow with stable topology identity", () => {
    const modeling = PRODUCT_CAPABILITIES.find(
      ({ id }) => id === "direct-modeling",
    );
    expect(modeling?.evidence).toContain(
      "production follow-path sweep and compatible-section loft preview/review/apply workflow with strict finite-coordinate, minimum-input, aggregate-point, stale-preview, persistence, and editor-undo validation",
    );
    expect(modeling?.evidence).toContain(
      "stable body identity and deterministic geometry-derived subshape identity across recipe regeneration, with legacy revision-scoped topology tokens preserved",
    );
  });

  it("keeps bounded terrain authoring partial with explicit gaps", () => {
    const terrain = PRODUCT_CAPABILITIES.find(({ id }) => id === "terrain");
    expect(terrain?.status).toBe("partial");
    expect(terrain?.evidence).toContain(
      "durable road corridors with XZ alignments, vertical profiles, width, crossfall, side slopes, material, stable IDs, and provenance",
    );
    expect(terrain?.evidence).toContain(
      "bounded deterministic point CRUD, regional flattening, and direct raise/lower and smoothing terrain brushes with linear or smooth falloff",
    );
    expect(terrain?.evidence).toContain(
      "bounded GeoJSON elevation-coordinate, ESRI ASCII Grid DEM, and LandXML TIN ingestion with declared CRS/unit conversion, deterministic stable-ID local terrain points, referenced-face validation, and explicit no-data handling",
    );
    expect(terrain?.evidence).toContain(
      "strict provider-neutral licensed binary raster DEM adapter for GeoTIFF, COG, and IMG sampling with source/result hashes, request binding, resource limits, timeout/cancellation, provenance, and deterministic local-point normalization",
    );
    expect(terrain?.evidence).toContain(
      "integrated production raster UX hashes local files, configures format/band/CRS/no-data and sample bounds, exposes injected-runtime availability, reviews licensed provenance, supports cancellation, and applies replace/append output through the undoable project boundary",
    );
    expect(terrain?.evidence).toContain(
      "direct point-mesh editing plus GeoJSON, ASCII-grid DEM, LandXML TIN, and binary-raster adapter foundations are available; bundled raster decoding, survey qualification, and hosted geospatial providers are not bundled",
    );
  });

  it("describes assisted point-cloud terrain drafting without parity claims", () => {
    const pointCloud = PRODUCT_CAPABILITIES.find(
      ({ id }) => id === "point-cloud",
    );
    expect(pointCloud?.status).toBe("partial");
    expect(pointCloud?.evidence).toContain(
      "integrated review-required bounded low-surface terrain draft proposals and separate semantic/registration proposal review controls",
    );
    expect(pointCloud?.evidence).toContain(
      "strict provider-neutral licensed binary LAS/LAZ/E57 adapter contract with exact schemas, source/request/output SHA-256 binding, advertised resource bounds, timeout/cancellation, provenance, deterministic IDs, and explicit CRS-to-local conversion",
    );
    expect(pointCloud?.evidence).toContain(
      "deterministic bounded point-to-point rigid ICP in XZ or 3D with sampling, distance, iteration, trimming, degeneracy, convergence, RMS-history, inlier-ratio, and confidence diagnostics",
    );
    expect(pointCloud?.evidence).toContain(
      "arbitrary national-grid and vertical/grid-shift operations require a separately installed and qualified PROJ sidecar plus locally available licensed grids; binary LAS/LAZ/E57 decoding likewise requires a separately installed licensed provider adapter; no PDAL/decoder runtime, grids, dependency download, semantic segmentation, survey qualification, or unbounded black-box registration is bundled",
    );
  });

  it("reports bounded CAD semantics without native DWG claims", () => {
    const cad = PRODUCT_CAPABILITIES.find(({ id }) => id === "dwg");
    expect(cad).toMatchObject({ status: "partial" });
    expect(cad?.evidence).toContain(
      "bounded ASCII DXF LINE, POINT, XLINE, RAY, LWPOLYLINE (including planar bulges), classic POLYLINE, CIRCLE, ARC, ELLIPSE, rational and non-rational B-spline SPLINE, MESH face boundaries, SOLID, TRACE, polyline and line/arc/ellipse/spline-edge HATCH boundaries, 3DFACE, TEXT, and MTEXT import with group/entity/degree/knot/weight/control-point/face/vertex/boundary/output-line/text resource limits",
    );
    expect(cad?.evidence).toContain(
      "normalized layers, line/polyline with bulges, circle/arc/ellipse, rational spline, indexed mesh, face, point, hatch boundaries, block/insert, text, and units interchange with deterministic fake transport, strict geometry bounds, and DXF fallback",
    );
    expect(cad?.evidence).toContain(
      "native DWG remains partial and unavailable until a separately licensed real adapter is installed and qualified",
    );
  });

  it("reports only the tested extension SDK foundation as partial", () => {
    const extensions = PRODUCT_CAPABILITIES.find(
      ({ id }) => id === "extensions",
    );
    expect(extensions).toMatchObject({ status: "partial" });
    expect(extensions?.evidence).toContain(
      "immutable revision-bearing sanitized project snapshots",
    );
    expect(extensions?.evidence).toContain(
      "bounded lifecycle timeouts and message byte/rate quotas with fail-closed termination",
    );
    expect(extensions?.evidence).toContain(
      "bounded offline catalogs and scoped expiring/revocable local publisher-key trust",
    );
    expect(extensions?.evidence).toContain(
      "locally controlled strict bounded archive loading through an injected decoder, with traversal/portable-duplicate/unknown/oversized-file rejection and catalog-bound manifest, entrypoint, asset hashes, sandbox load plan, and rollback state",
    );
    expect(extensions?.evidence).toContain(
      "integrated local signed-catalog/package UI exposes injected decoder/trust availability, host compatibility, permission escalation, verified change plans, atomic install/update, installed versions, and registry rollback without fetching or executing code",
    );
    expect(extensions?.evidence).toContain(
      "hosted marketplace, operational key custody, broad compatibility qualification, and external audit remain unqualified",
    );
  });

  it("describes bounded energy estimates without simulation parity claims", () => {
    const energy = PRODUCT_CAPABILITIES.find(({ id }) => id === "energy");
    expect(energy).toMatchObject({ status: "partial" });
    expect(energy?.evidence).toContain(
      "explicit kWh assumptions, provenance, limitations, and sanitized invalid geometry",
    );
    expect(energy?.evidence).toContain(
      "strict versioned provider-neutral weather station catalogs with stable IDs, location, source license/provenance, bounded entries, and exact SHA-256/byte artifact binding",
    );
    expect(energy?.evidence).toContain(
      "deterministic bounded nearest-station selection and explicit local EPW import with station-location verification; no automatic download or weather dataset is bundled",
    );
    expect(energy?.evidence).toContain(
      "deterministic monthly and annual error evidence with explicit CVRMSE/NMBE formulas, informational-only thresholds, SHA-256 evidence, and hash-linked calibration iteration audit records",
    );
    expect(energy?.evidence).toContain(
      "test-only fake adapter; no EnergyPlus, OpenStudio, benchmark dataset, weather file, qualified engine, calibration certification, or professional validation is bundled or claimed",
    );
    expect(energy?.evidence).toContain(
      "not compliance, dynamic simulation, or simulation-engine parity",
    );
  });

  it("keeps network-ready collaboration and identity evidence partial", () => {
    const collaboration = PRODUCT_CAPABILITIES.find(
      ({ id }) => id === "collaboration",
    );
    expect(collaboration).toMatchObject({ status: "partial" });
    expect(collaboration?.evidence).toContain(
      "provider-neutral OIDC Authorization Code + PKCE S256 boundary with strict configuration, callback validation, ephemeral token handling, and verified-claims role ceilings",
    );
    expect(collaboration?.evidence).toContain(
      "bounded offline RS256/ES256 JWKS verification with issuer-bound provenance, exact kid selection, and fail-closed rotation",
    );
    expect(collaboration?.evidence).toContain(
      "injectable HTTPS OIDC discovery/JWKS transport with explicit host allowlists, issuer and discovered-JWKS binding, no redirects, JSON/content/byte validation, bounded caching, timeout, cancellation, and deterministic tests",
    );
    expect(collaboration?.evidence).toContain(
      "strict versioned provider-neutral backend OIDC exchange/session broker contract with exact issuer/client/redirect/state/nonce binding, short-lived one-time tickets, bounded schemas, cancellation/timeouts, backend-only tokens, provider/version provenance, and JWKS rotation metadata",
    );
    expect(collaboration?.evidence).toContain(
      "strict versioned CDE deployment manifest with HTTPS public origin and CORS binding, OIDC host allowlisting, encrypted-storage requirement, backup/audit retention, request/rate/session limits, and exact-schema validation",
    );
    expect(collaboration?.evidence).toContain(
      "provider-neutral durable CDE contract foundation with migration-version checks, optimistic revisions, append-only hash-linked audit, content-addressed objects, manifest-hashed backup verification, bounded cancellable jobs, capability advertisement, and exact request/result binding",
    );
    expect(collaboration?.evidence).toContain(
      "concrete Node filesystem reference adapter with bounded root-relative paths, atomic replacement, cross-instance locking, restart persistence, hash-verified backup/restore, injected cancellable jobs, and v0-to-v1 migration",
    );
    expect(collaboration?.evidence).toContain(
      "configurable backend OIDC reference handler with strict issuer/client/redirect and issuer-origin endpoint binding, backend-memory-only credentials and tokens, in-memory revocation, truthful operation support, and JWKS key-rotation metadata",
    );
    expect(collaboration?.evidence).toContain(
      "local/reference test evidence only; no hosted backend, production IdP credentials, operational key custody, external database/object store/queue, distributed sessions, refresh operations, crash-lock recovery guarantee, operations, load qualification, penetration testing, or independent security audit is bundled",
    );
  });

  it("keeps presentation partial and limits export claims", () => {
    const presentation = PRODUCT_CAPABILITIES.find(
      ({ id }) => id === "presentation",
    );
    expect(presentation).toMatchObject({ status: "partial" });
    expect(presentation?.evidence).toContain(
      "deterministic bounded camera-animation manifest and frame-sequence export",
    );
    expect(presentation?.evidence).toContain(
      "browser-dependent MediaRecorder WebM export with provenance; codec bytes are not deterministic",
    );
    expect(presentation?.evidence).toContain(
      "bounded WebXR immersive VR/AR foundation with secure-context and capability detection, one-session lifecycle, timeout/error cleanup, and desktop camera/control restoration",
    );
    expect(presentation?.evidence).toContain(
      "accessible toolbar Walk/Fly modes bind W/A/S/D and arrow movement, Q/E fly elevation, Shift sprint, Escape exit, and reduced-motion behavior through the deterministic locomotion contract to the live Three.js perspective camera",
    );
    expect(presentation?.evidence).toContain(
      "deterministic bounded ordered render-queue manifests bind saved cameras or camera-animation frames to render settings and SHA-256 identities; image-sequence scheduling only",
    );
    expect(presentation?.evidence).toContain(
      "partial pending broad collision scenes, device/browser matrices, and production interaction/accessibility qualification; no real-device, certified media-pipeline, or codec qualification claim",
    );
  });

  it("requires evidence for every qualified capability", () => {
    for (const capability of PRODUCT_CAPABILITIES.filter(
      ({ status }) => status === "qualified",
    )) {
      expect(capability.evidence.length, capability.id).toBeGreaterThan(0);
    }
  });

  it("reports completion only with explicit external qualification and evidence", () => {
    const qualified = PRODUCT_CAPABILITIES.map((capability) => ({
      ...capability,
      status: "qualified" as const,
      implementationStatus: "implemented" as const,
      qualificationStatus: "externally-qualified" as const,
      evidence: capability.evidence.length ? capability.evidence : ["verified"],
      subCapabilities: [],
      externalGates: [],
    }));
    const evidence = qualified.flatMap(
      ({ requiredEvidence }) => requiredEvidence,
    );
    expect(capabilitySummary(qualified, new Set(evidence)).complete).toBe(true);
    expect(
      capabilitySummary(
        qualified.map((capability, index) =>
          index === 0
            ? {
                ...capability,
                qualificationStatus: "internally-qualified" as const,
              }
            : capability,
        ),
        new Set(evidence),
      ).complete,
    ).toBe(false);
  });
});
