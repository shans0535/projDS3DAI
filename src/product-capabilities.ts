export type CapabilityStatus = "qualified" | "partial" | "planned";
export type CapabilityImplementationStatus =
  "implemented" | "partial" | "planned";
export type CapabilityQualificationStatus =
  "internally-qualified" | "externally-qualified" | "unqualified";

export type CapabilityEvidence = {
  id: string;
  issuedAt: string;
  expiresAt?: string;
};

export type ProductCapability = {
  id: string;
  group:
    | "modeling"
    | "documentation"
    | "visualization"
    | "openBIM"
    | "studio"
    | "ai";
  title: string;
  /** Legacy implementation label retained for schema compatibility. */
  status: CapabilityStatus;
  implementationStatus: CapabilityImplementationStatus;
  qualificationStatus: CapabilityQualificationStatus;
  evidence: string[];
  subCapabilities: string[];
  dependencies: string[];
  requiredEvidence: string[];
  externalGates: string[];
  lastAssessedAt: string;
};

type LegacyProductCapability = Omit<
  ProductCapability,
  | "implementationStatus"
  | "qualificationStatus"
  | "subCapabilities"
  | "dependencies"
  | "requiredEvidence"
  | "externalGates"
  | "lastAssessedAt"
>;

const BASE_PRODUCT_CAPABILITIES: LegacyProductCapability[] = [
  {
    id: "release-readiness",
    group: "studio",
    title: "Release qualification evidence readiness",
    status: "partial",
    evidence: [
      "local-only fail-closed register covering every documented external authoring, interoperability, presentation, CDE/security, energy/compliance, terrain/point-cloud, and AI gate",
      "strict deterministic operational runtime-readiness assessment for OCCT, LuxCore, IFC, licensed DWG with verified DXF fallback, and AI provider/retrieval/voice/workflow adapters using fresh bounded version/license/latency/provenance probes, per-capability SHA-256 identities, explicit blockers, and integrated local review UI",
      "runtime health is operational evidence only and never fabricates certification, licensed-fixture results, security review, or professional approval",
      "bounded injected evidence-byte reads with SHA-256, reviewer, provenance, expiry, removal, immutable revocation, blocker detail, and deterministic revision-bound JSON report export",
      "workflow evidence only; artifact authenticity, external certification, independent approval, and qualification remain release-owner responsibilities",
    ],
  },
  {
    id: "ai-assistant",
    group: "ai",
    title: "Native architectural AI assistant",
    status: "partial",
    evidence: [
      "offline and explicitly configured cloud providers",
      "secure credential storage",
      "privacy-scoped sanitized BIM context",
      "strict opt-in local retrieval-source contract with exact per-request consent, sensitivity policy, deterministic personal-data redaction, content hashes, source/project revision binding, and sanitized provenance",
      "project-wide deterministic hybrid keyword/vector retrieval over caller-supplied sources with injected embeddings, bounded dimensions/source counts, citations, exact revision/content-hash binding, and explicit prompt-injection separation",
      "integrity-checked revision-bound context-source management plus local conversation search, pinning, rename, branch/archive/export/delete workflows",
      "governed reusable manual/event automation recipes with bounded persistence, trigger matching, dry-run, explicit approval, action/cost budgets, cancellation, reverse-order atomic rollback, and tamper-evident audit",
      "consent-per-request local voice transcription through an injected runtime with bounded audio/transcript duration and byte budgets plus audio/provenance hashes; no model or provider bundled",
      "capability health explanations expose healthy/degraded/unavailable states, runtime boundary availability, deterministic proof digests, and verified manual fallback guidance",
      "bounded sanitized revision-bound image context with per-request external consent; no URL retrieval, OCR, or raw-image audit persistence",
      "locally controlled AI policy foundation for retrieval, external providers, sensitivity, redaction, and images",
      "persistent bounded project-bound audit dashboard with policy decisions, sanitized provenance, current/prior revision filtering, strict versioned parsing, and a SHA-256 hash chain that hides all evidence on tamper or storage failure",
      "bounded read-only architectural tools",
      "revision-bound constrained model commands",
      "strict versioned bounded internal AI evaluation/red-team suites plus deterministic adversarial corpus for revision replay, unknown fields/commands, malformed geometry, absent references, operation bounds, and prompt-shaped payload fields",
      "deterministic aggregate metrics plus canonical suite, scenario, proposal, project-state, and report SHA-256 provenance; no provider runtime or network required",
      "internal runner evidence only; not an independent AI, security, architectural, or professional assessment",
      "proposal impact review and explicit confirmation",
      "cancellable requests",
      "atomic apply and one-step undo",
      "sanitized durable AI transaction provenance",
      "clash explanations and issue drafts",
      "bounded reviewed clash-resolution proposals",
      "deterministic on-device design review aggregating documentation, clash, climate-gated daylight/early-energy, BIM data, and accessibility heuristics",
      "stable revision-bound findings with bounded filtering and fail-closed malformed-data handling",
      "strict versioned compliance rule-pack foundation with bounded publisher/source/content-hash/license provenance, jurisdiction/edition/effective metadata, citation URLs, allowlisted rules, unit normalization, stable evidence, deterministic status, stale detection, bounds, and JSON export",
      "construction evidence foundation with immutable SHA-256 records, project/evidence revision binding, explicit reviewer approval/rejection, append-only hash-linked audit, tamper detection, and durable v1-to-v2 migration",
      "workflow evidence only; no jurisdiction dataset, authority acceptance, or professional approval is bundled or claimed",
      "built-in profile is illustrative; room headroom and stair guards report insufficient data until modeled",
      "partial early-design screening only; not a certified code checker, approval, or professional compliance determination",
      "bounded authoring proposals for walls, slabs, roofs, hosted openings, columns, beams, dimensions, annotations, room tags, and constrained edits",
      "local deterministic proposals for safe BIM naming and modeled door-width review findings",
      "strict revision-bound bounded architectural plans with validated DAG stages, references, risks, confidence, verification criteria, per-stage approval, cancellation, sanitized audit, and constrained proposal handoff",
      "strict deterministic review-only specialist templates for architecture, structure, MEP, envelope, cost, and sequencing, each with explicit evidence, assumptions, staged dependencies, confidence, verification hold points, and professional disclaimers",
      "specialist templates create only separately approved review annotations; planning never mutates the model and stale revisions or missing evidence fail closed",
      "planning remains partial: templates are curated workflow guidance, not architecture/engineering design, system sizing, envelope certification, cost advice, construction means-and-methods, safety planning, or professional validation",
      "advisory heuristics only; no code-compliance claim",
    ],
  },
  {
    id: "direct-modeling",
    group: "modeling",
    title: "Direct architectural modeling",
    status: "partial",
    evidence: [
      "profiles",
      "push-pull",
      "persistent hierarchical level/type outliner with bounded stable tags, visibility, isolation, and selection",
      "persistent scenes/pages atomically restoring camera, style, section planes, tag visibility, and selection",
      "strict typed move/rotate/scale with copy and deterministic 128-copy linear/radial array bounds",
      "injectable solid boolean union/subtract/intersect preview with revision-bound stale rejection and atomic editor-undo apply",
      "bounded local searchable component catalog with favorites, deterministic placement, and project embedding",
      "production follow-path sweep and compatible-section loft preview/review/apply workflow with strict finite-coordinate, minimum-input, aggregate-point, stale-preview, persistence, and editor-undo validation",
      "stable body identity and deterministic geometry-derived subshape identity across recipe regeneration, with legacy revision-scoped topology tokens preserved",
      "openings",
      "components",
      "snapping",
      "undo",
    ],
  },
  {
    id: "precision-kernel",
    group: "modeling",
    title: "Precision geometry and booleans",
    status: "partial",
    evidence: ["OCCT sidecar", "versioned recipes", "validated meshes"],
  },
  {
    id: "terrain",
    group: "modeling",
    title: "Terrain and geolocation authoring",
    status: "partial",
    evidence: [
      "durable geolocation",
      "terrain TIN",
      "bounded deterministic point CRUD, regional flattening, and direct raise/lower and smoothing terrain brushes with linear or smooth falloff",
      "bounded GeoJSON elevation-coordinate, ESRI ASCII Grid DEM, and LandXML TIN ingestion with declared CRS/unit conversion, deterministic stable-ID local terrain points, referenced-face validation, and explicit no-data handling",
      "strict provider-neutral licensed binary raster DEM adapter for GeoTIFF, COG, and IMG sampling with source/result hashes, request binding, resource limits, timeout/cancellation, provenance, and deterministic local-point normalization",
      "durable road corridors with XZ alignments, vertical profiles, width, crossfall, side slopes, material, stable IDs, and provenance",
      "deterministic stationing, offset edges, viewport meshes, daylight-bounded grading previews, affected points, cut/fill quantities, stale checks, atomic apply, and undo",
      "integrated bounded terrain workspace composing sculpt and validated road vertical-profile edits with deterministic previews, diagnostics, revision/hash binding, cancel, atomic store commit, and controller undo",
      "deterministic bounded adaptive long-edge midpoint remesh proposals with stable point IDs, provenance, revision/hash binding, tamper/stale rejection, reviewed atomic apply, and editor undo",
      "contours",
      "cut/fill analysis",
      "integrated production raster UX hashes local files, configures format/band/CRS/no-data and sample bounds, exposes injected-runtime availability, reviews licensed provenance, supports cancellation, and applies replace/append output through the undoable project boundary",
      "direct point-mesh editing plus GeoJSON, ASCII-grid DEM, LandXML TIN, and binary-raster adapter foundations are available; bundled raster decoding, survey qualification, and hosted geospatial providers are not bundled",
    ],
  },
  {
    id: "dynamic-components",
    group: "modeling",
    title: "Dynamic parametric components",
    status: "partial",
    evidence: [
      "linked components",
      "bounded deterministic numeric parameters and per-instance overrides",
      "safe parsed formulas for scale, rotation, and solid height with dependency and cycle validation",
      "resolved viewport and render-scene output",
      "validation-first property-panel authoring for parameter CRUD, formulas, overrides, ranges, units, linked-instance previews, and atomic undo",
      "strict bounded versioned behavior metadata for visibility, allowlisted material choice, and integer repeat properties with safe numeric formulas, deterministic evaluation, stable property identity, optimistic revision checks, atomic edits, and legacy-safe persistence",
      "property inspector UI authors revision-checked typed behavior definitions and instance visibility, material, and repeat overrides through the existing atomic component transaction boundary",
      "exact parsed-identifier rename rewriting and fail-closed referenced-parameter removal",
      "no SketchUp Dynamic Components format or behavioral compatibility claim",
      "bounded supertall generator",
    ],
  },
  {
    id: "documentation",
    group: "documentation",
    title: "Plans, sections, schedules, and sheets",
    status: "partial",
    evidence: [
      "sheet views",
      "dimensions",
      "annotations",
      "integrated graphical A3 title-block designer for template identity, metadata, live margin preview, and revision-bound atomic apply plus room-schedule definition name/scope editing",
      "strict bounded durable drawing issue register with purpose/status/author/checker metadata and exact sheet-revision bindings",
      "deterministic selected-sheet publishing with project/revision identity, complete ordered revision histories, filtered issue-register metadata, schedule rows, title-block metadata, warnings, and SHA-256 sheet/package integrity",
      "fail-closed preflight gates printable multi-sheet HTML and package JSON export",
      "strict versioned PDF renderer boundary with bounded I/O, timeout/cancel, stale-revision and manifest/page/dimension binding, structural preflight, SHA-256 output identity, diagnostics, provenance, and cleanup",
      "bundled browser route preserves explicit Print → Save as PDF because safe PDF bytes are not exposed",
      "PDF/A metadata is requested intent only; basic validation is not standards certification",
      "externally-certified status requires a separately licensed qualified renderer plus formal validator evidence",
      "documentation remains partial; no bundled certified PDF or standards compliance claim",
    ],
  },
  {
    id: "photoreal",
    group: "visualization",
    title: "Photoreal rendering",
    status: "partial",
    evidence: [
      "LuxCoreRender",
      "PBR materials",
      "HDR lighting",
      "OIDN",
      "AOV contract",
    ],
  },
  {
    id: "presentation",
    group: "visualization",
    title: "Scenes, animation, AR, and VR",
    status: "partial",
    evidence: [
      "saved cameras",
      "explore tour",
      "deterministic bounded camera-animation manifest and frame-sequence export",
      "bounded saved-camera playback with restoration",
      "browser-dependent MediaRecorder WebM export with provenance; codec bytes are not deterministic",
      "bounded WebXR immersive VR/AR foundation with secure-context and capability detection, one-session lifecycle, timeout/error cleanup, and desktop camera/control restoration",
      "pure injectable XR controller tests require no hardware and collect or transmit no sensor data",
      "AR offers bounded placement/scale/rotation with optional hit-test abstraction",
      "accessible toolbar Walk/Fly modes bind W/A/S/D and arrow movement, Q/E fly elevation, Shift sprint, Escape exit, and reduced-motion behavior through the deterministic locomotion contract to the live Three.js perspective camera",
      "deterministic bounded ordered render-queue manifests bind saved cameras or camera-animation frames to render settings and SHA-256 identities; image-sequence scheduling only",
      "partial pending broad collision scenes, device/browser matrices, and production interaction/accessibility qualification; no real-device, certified media-pipeline, or codec qualification claim",
    ],
  },
  {
    id: "ifc",
    group: "openBIM",
    title: "IFC4 semantic exchange",
    status: "partial",
    evidence: [
      "IfcOpenShell import/export",
      "stable identity-derived IFC GlobalIds plus exact authored IDs on re-import",
      "bounded editable geometry round-trip for walls, slabs, roofs, rooms, stairs, openings, columns, beams, structural grids, direct extrusion solids, and component instances represented as IfcBuildingElementProxy, with standard third-party IFC geometry converted to the closest supported primitive",
      "bounded authored property-set and BIM-type association round-trip with string, integer, finite floating-point, and boolean values, deterministic ordering, private exchange-payload limits, and fail-closed diagnostics",
      "bounded deterministic IFC4 profile semantics plus reviewed UI authoring for property templates/quantity mappings, project/site/building/storey hierarchy metadata, zones/groups, validated connected distribution systems/ports, material layer/profile/constituent association metadata, base quantities, document-to-product/task references, owner/application metadata, and schedule/task predecessor relationships with strict relation, text, depth, and payload limits",
      "revision-bound deterministic openBIM change-set comparison and conflict-detecting merge review, plus Reference View, Design Transfer, and coordination-subset preflight with stable unsupported diagnostics; this is supported-subset evidence, not complete schema/MVD validation or certification",
      "direct-solid and component-instance exchange preserves authored geometry identities and component definitions with stable GlobalIds, bounded profile/solid counts, and explicit rejection of unsupported non-unit instance scale",
      "foreign proxy geometry without FORM AI exchange metadata is skipped with bounded deterministic diagnostics rather than guessed",
      "round-trip and adversarial tests",
      "versioned bounded synthetic and explicitly licensed user-supplied local fixture conformance harness with checksums, provenance, semantic/property/quantity invariants, resource limits, stable machine-readable evidence, and deterministic vendor/product/version compatibility matrices",
      "user-supplied fixture evidence remains local and declarative; results are not buildingSMART certification or broad vendor qualification",
      "generic strict local qualification matrix profiles bind openBIM vendor evidence and remaining external CAD, PDF/PDF-A, geospatial, energy, operations, device/accessibility, extension, AI, security, and professional artifacts by hash, expected outcome, exact schema, capability/runtime version, assertions, and resource bounds with deterministic fail-closed reports",
      "qualification matrix output records repository-controlled evidence depth but does not confer certification, compliance, professional approval, or vendor endorsement",
      "strict versioned external qualification records and atomic local import/export bind licensed runtimes, vendor fixtures, devices/browsers/accessibility, audits, approvals, datasets/licenses, hosted operations, backup/restore, and certification to exact project/product/release/version and gate IDs with issuer/reviewer, dates, artifact hashes, provenance, revocation/supersession, and append-only audit",
      "deterministic readiness fails closed for stale, expired, future, tampered, revoked, superseded, cross-boundary, unsigned-unverified, oversized, or incomplete evidence; the framework stores supplied evidence and never fabricates external artifacts or qualification",
      "durable non-destructive IFC links",
      "rendered linked coordination geometry",
      "undoable reference transforms and visibility",
      "source checksums and change detection",
      "undoable linked-content reload",
      "federated clash inputs",
    ],
  },
  {
    id: "ids-bcf",
    group: "openBIM",
    title: "IDS and BCF coordination",
    status: "partial",
    evidence: [
      "bounded IDS revision-bound validation-result canonical export/import with stable run identities, deterministic specification/entity ordering, strict input/count/text limits, stale-project rejection, and adversarial tests",
      "BCF 3 .bcfzip export and bounded project-bound import with markup, comments, perspective and orthogonal viewpoints, component selection/visibility/coloring, signature-validated PNG/JPEG snapshots, deterministic conflict handling, atomic apply, undo, and focused round-trip/adversarial tests",
      "versioned synthetic and explicitly licensed user-supplied local BCF/IDS fixture harness with expected supported/rejected outcomes, checksums, source provenance, resource bounds, deterministic report ordering, evidence links, and vendor/product/version compatibility matrices",
      "BCF remains partial pending broad licensed vendor fixtures and independent qualification; harness results are not buildingSMART certification",
      "AABB broad-phase clash detection with explicit approximation labels",
      "OCCT exact B-rep intersection qualification for supported host elements",
      "stable clash identities",
      "durable issue lifecycle",
      "assignment and comments",
      "qualification issues",
    ],
  },
  {
    id: "classification",
    group: "openBIM",
    title: "Classification, types, properties, and quantities",
    status: "partial",
    evidence: [
      "BIM types",
      "property sets",
      "quantity schedules",
      "bounded IFC4 classification systems, references, and per-product associations with stable identities, strict count/text/assignment limits, deterministic fail-closed diagnostics, and focused round-trip/adversarial tests",
      "classification and extended semantic coverage is limited to the documented authored IFC4 profile; it is not complete IFC schema support and does not imply buildingSMART certification or broad vendor qualification",
    ],
  },
  {
    id: "point-cloud",
    group: "studio",
    title: "Point-cloud modeling workflow",
    status: "partial",
    evidence: [
      "bounded ASCII XYZ/CSV and ASCII PLY ingestion",
      "strict provider-neutral licensed binary LAS/LAZ/E57 adapter contract with exact schemas, source/request/output SHA-256 binding, advertised resource bounds, timeout/cancellation, provenance, deterministic IDs, and explicit CRS-to-local conversion",
      "durable datasets with visibility and undoable removal",
      "manual reset, XZ centering, and level-elevation alignment",
      "persisted bounded project/site georeference with CRS identifier, units, provenance, confidence, and accuracy",
      "deterministic local/projected transforms plus explicit EPSG:4326 longitude/latitude ↔ EPSG:3857 easting/northing formulas with units, latitude clamp, bounds, round-trip provenance, and unsupported-CRS errors",
      "bounded deterministic GeoJSON Point/LineString/Polygon reprojection helpers and safe explicitly-declared point-cloud CRS conversion",
      "provider-neutral versioned out-of-process CRS boundary for a separately installed PROJ sidecar, with strict schemas, engine/license advertisement, grid manifests, hashes, resource bounds, diagnostics, accuracy, ballpark flags, and provenance",
      "revision-bound point-cloud CRS preview/apply with deterministic source/output SHA-256 binding, stale rejection, atomic commit, and undo",
      "bounded control-point rigid registration with optional explicitly labeled uniform scale, RMS residual, and confidence",
      "deterministic bounded point-to-point rigid ICP in XZ or 3D with sampling, distance, iteration, trimming, degeneracy, convergence, RMS-history, inlier-ratio, and confidence diagnostics",
      "revision-bound ICP preview/provenance with stale rejection and atomic XZ apply/undo against a deterministic reference cloud",
      "review-gated survey-registration workflow around ICP with explicit RMS/confidence thresholds, stable proposal identity, project/dataset revision binding, tamper/stale rejection, provenance, atomic apply, and editor undo",
      "deterministic bounded local geometry-rule semantic candidate segmentation with stable segment/point identity, provenance, revision binding, tamper/stale rejection, review, atomic persistence, and editor undo",
      "registered Three.js point rendering",
      "integrated review-required bounded low-surface terrain draft proposals and separate semantic/registration proposal review controls",
      "integrated semantic candidate and survey-registration apply controls with editor undo",
      "PDAL exchange pipeline",
      "arbitrary national-grid and vertical/grid-shift operations require a separately installed and qualified PROJ sidecar plus locally available licensed grids; binary LAS/LAZ/E57 decoding likewise requires a separately installed licensed provider adapter; no PDAL/decoder runtime, grids, dependency download, semantic segmentation, survey qualification, or unbounded black-box registration is bundled",
      "decoder runtime, representative production data, measured accuracy and survey qualification, plus external certification remain explicit release gates for the new review foundations",
    ],
  },
  {
    id: "energy",
    group: "studio",
    title: "Daylight and energy analysis",
    status: "partial",
    evidence: [
      "solar position",
      "room-window topology",
      "interactive daily solar timeline",
      "sunrise/noon/sunset presets",
      "viewport solar synchronization",
      "durable EPW climate summaries",
      "strict versioned provider-neutral weather station catalogs with stable IDs, location, source license/provenance, bounded entries, and exact SHA-256/byte artifact binding",
      "deterministic bounded nearest-station selection and explicit local EPW import with station-location verification; no automatic download or weather dataset is bundled",
      "degree-hour metrics",
      "deterministic early-design component demand estimates for walls, windows, roofs, floors, air exchange, internal gains, and orientation-adjusted shaded glazing",
      "explicit kWh assumptions, provenance, limitations, and sanitized invalid geometry",
      "strict provider-neutral external simulation protocol with capability/license/version advertisement, deterministic normalized JSON export, revision/model/weather binding, resource limits, timeout and cancellation",
      "validated annual/monthly end uses, peak loads, unmet hours, unit normalization, convergence diagnostics, engine provenance, and informational early-estimate comparison",
      "strict bounded user-supplied benchmark/measured references with kWh units, HTTPS provenance/license metadata, and exact project-revision/weather/engine binding",
      "deterministic monthly and annual error evidence with explicit CVRMSE/NMBE formulas, informational-only thresholds, SHA-256 evidence, and hash-linked calibration iteration audit records",
      "test-only fake adapter; no EnergyPlus, OpenStudio, benchmark dataset, weather file, qualified engine, calibration certification, or professional validation is bundled or claimed",
      "window-to-floor ratio",
      "not compliance, dynamic simulation, or simulation-engine parity",
      "partial foundation only; formal compliance depends on a qualified engine, applicable weather/regulatory method, and professional review",
    ],
  },
  {
    id: "collaboration",
    group: "studio",
    title: "Local-first collaboration exchange and CDE foundation",
    status: "partial",
    evidence: [
      "immutable revision-bound package manifests with SHA-256 document integrity",
      "bounded project-bound JSON import/export",
      "role-gated append-only coordination issue events",
      "atomic persistent issue updates with undo",
      "bounded network-ready sync with opaque expiring sessions, locking, offline replay, conflicts, status, and hash-chained audit evidence",
      "provider-neutral OIDC Authorization Code + PKCE S256 boundary with strict configuration, callback validation, ephemeral token handling, and verified-claims role ceilings",
      "bounded offline RS256/ES256 JWKS verification with issuer-bound provenance, exact kid selection, and fail-closed rotation",
      "injectable HTTPS OIDC discovery/JWKS transport with explicit host allowlists, issuer and discovered-JWKS binding, no redirects, JSON/content/byte validation, bounded caching, timeout, cancellation, and deterministic tests",
      "strict versioned provider-neutral backend OIDC exchange/session broker contract with exact issuer/client/redirect/state/nonce binding, short-lived one-time tickets, bounded schemas, cancellation/timeouts, backend-only tokens, provider/version provenance, and JWKS rotation metadata",
      "strict versioned CDE deployment manifest with HTTPS public origin and CORS binding, OIDC host allowlisting, encrypted-storage requirement, backup/audit retention, request/rate/session limits, and exact-schema validation",
      "provider-neutral durable CDE contract foundation with migration-version checks, optimistic revisions, append-only hash-linked audit, content-addressed objects, manifest-hashed backup verification, bounded cancellable jobs, capability advertisement, and exact request/result binding",
      "concrete Node filesystem reference adapter with bounded root-relative paths, atomic replacement, cross-instance locking, restart persistence, hash-verified backup/restore, injected cancellable jobs, and v0-to-v1 migration",
      "configurable backend OIDC reference handler with strict issuer/client/redirect and issuer-origin endpoint binding, backend-memory-only credentials and tokens, in-memory revocation, truthful operation support, and JWKS key-rotation metadata",
      "local/reference test evidence only; no hosted backend, production IdP credentials, operational key custody, external database/object store/queue, distributed sessions, refresh operations, crash-lock recovery guarantee, operations, load qualification, penetration testing, or independent security audit is bundled",
    ],
  },
  {
    id: "skp",
    group: "studio",
    title: "SKP scene interoperability",
    status: "partial",
    evidence: [
      "strict provider-neutral formai.skp-adapter/1 runtime boundary with licensed capability, SKP-version, operation, feature, and exact resource-limit advertisement",
      "revision/job-bound import and export manifests with SHA-256 input/output identity, timeout/cancellation, diagnostics, provider/version provenance, and bounded nested scene graph exchange",
      "durable local tags/layers, nested group/component nodes, component definitions, scenes/pages, styles, section planes, visibility and material mappings with deterministic legacy layer IDs",
      "integrated production review/apply UI uses only an injected runtime and keeps import as one undoable project change",
      "compatibility profile and deterministic adversarial, timeout, migration, persistence, and UI fixture tests",
      "no proprietary SKP parser, SDK, runtime, license, SketchUp plugin host, Dynamic Components compatibility, or official SKP/plugin compatibility is bundled or claimed; exact version/plugin interoperability remains external until a separately licensed adapter passes user-supplied fixture qualification",
    ],
  },
  {
    id: "dwg",
    group: "studio",
    title: "DWG/DXF interoperability",
    status: "partial",
    evidence: [
      "bounded ASCII DXF LINE, POINT, XLINE, RAY, LWPOLYLINE (including planar bulges), classic POLYLINE, CIRCLE, ARC, ELLIPSE, rational and non-rational B-spline SPLINE, MESH face boundaries, SOLID, TRACE, polyline and line/arc/ellipse/spline-edge HATCH boundaries, 3DFACE, TEXT, and MTEXT import with group/entity/degree/knot/weight/control-point/face/vertex/boundary/output-line/text resource limits",
      "deterministic bounded circle, arc, planar ellipse, rational B-spline and lightweight-polyline bulge tessellation plus MESH, SOLID/TRACE, complex-HATCH and 3DFACE boundary conversion, bounded XLINE/RAY visualization, point preservation, fail-closed connectivity diagnostics, and unit-aware text mapping",
      "annotation TEXT and dimension linework export with sanitized values, stable layers, and round-trip tests",
      "declared-unit conversion",
      "atomic wall import with undo",
      "wall centerline export",
      "grid export",
      "layer preservation in parser",
      "provider-neutral licensed out-of-process DWG adapter protocol with strict version/capability/license checks, bounded jobs, timeout/cancellation, hashes, diagnostics, and provenance",
      "normalized layers, line/polyline with bulges, circle/arc/ellipse, rational spline, indexed mesh, face, point, hatch boundaries, block/insert, text, and units interchange with deterministic fake transport, strict geometry bounds, and DXF fallback",
      "native DWG remains partial and unavailable until a separately licensed real adapter is installed and qualified",
      "partial DXF entity coverage",
    ],
  },
  {
    id: "extensions",
    group: "studio",
    title: "Plugin SDK and extension ecosystem",
    status: "partial",
    evidence: [
      "strict versioned manifest and bounded contributions",
      "integrated development-manifest permission and lifecycle boundary view backed by the least-privilege permission registry",
      "immutable revision-bearing sanitized project snapshots",
      "Web Worker transport abstraction with deterministic in-memory test transport",
      "bounded lifecycle timeouts and message byte/rate quotas with fail-closed termination",
      "AI-contract-constrained revision-bound proposals routed to review without mutation",
      "Web Crypto ECDSA catalog/package integrity verification with trusted, untrusted, expired, revoked, invalid, and explicit unsigned-development statuses",
      "bounded offline catalogs and scoped expiring/revocable local publisher-key trust",
      "semver-safe compatible update selection, explicit permission-escalation review, deterministic change plans, and atomic registry persistence with rollback/audit metadata",
      "locally controlled strict bounded archive loading through an injected decoder, with traversal/portable-duplicate/unknown/oversized-file rejection and catalog-bound manifest, entrypoint, asset hashes, sandbox load plan, and rollback state",
      "integrated local signed-catalog/package UI exposes injected decoder/trust availability, host compatibility, permission escalation, verified change plans, atomic install/update, installed versions, and registry rollback without fetching or executing code",
      "hosted marketplace, operational key custody, broad compatibility qualification, and external audit remain unqualified",
    ],
  },
];

const CAPABILITY_CONTROLS: Record<
  string,
  Pick<
    ProductCapability,
    "subCapabilities" | "dependencies" | "requiredEvidence" | "externalGates"
  >
> = {
  "release-readiness": {
    subCapabilities: [],
    dependencies: [],
    requiredEvidence: ["external-gate-register", "qualification-report"],
    externalGates: ["release-owner-signoff"],
  },
  "ai-assistant": {
    subCapabilities: [],
    dependencies: ["release-readiness"],
    requiredEvidence: ["ai-evaluation", "ai-red-team"],
    externalGates: ["ai-provider-license", "professional-review"],
  },
  "direct-modeling": {
    subCapabilities: ["precision-kernel", "dynamic-components"],
    dependencies: [],
    requiredEvidence: ["authoring-tests"],
    externalGates: [],
  },
  "precision-kernel": {
    subCapabilities: [],
    dependencies: [],
    requiredEvidence: ["geometry-tests"],
    externalGates: ["production-geometry-qualification"],
  },
  terrain: {
    subCapabilities: [],
    dependencies: ["precision-kernel"],
    requiredEvidence: ["terrain-tests"],
    externalGates: ["survey-qualification", "licensed-geospatial-runtime"],
  },
  "dynamic-components": {
    subCapabilities: [],
    dependencies: ["precision-kernel"],
    requiredEvidence: ["component-tests"],
    externalGates: ["proprietary-component-compatibility"],
  },
  documentation: {
    subCapabilities: [],
    dependencies: ["direct-modeling"],
    requiredEvidence: ["publishing-tests"],
    externalGates: ["certified-pdf-validation"],
  },
  photoreal: {
    subCapabilities: [],
    dependencies: [],
    requiredEvidence: ["render-tests"],
    externalGates: ["production-renderer-qualification"],
  },
  presentation: {
    subCapabilities: [],
    dependencies: ["photoreal"],
    requiredEvidence: ["presentation-tests"],
    externalGates: ["device-lab"],
  },
  ifc: {
    subCapabilities: ["ids-bcf", "classification"],
    dependencies: [],
    requiredEvidence: ["openbim-conformance"],
    externalGates: ["buildingSMART-certification"],
  },
  "ids-bcf": {
    subCapabilities: [],
    dependencies: [],
    requiredEvidence: ["bcf-ids-tests"],
    externalGates: ["deployed-cde-operations"],
  },
  classification: {
    subCapabilities: [],
    dependencies: [],
    requiredEvidence: ["classification-tests"],
    externalGates: ["bsdd-service-qualification"],
  },
  "point-cloud": {
    subCapabilities: [],
    dependencies: ["terrain"],
    requiredEvidence: ["point-cloud-tests"],
    externalGates: ["licensed-binary-decoder", "device-lab"],
  },
  skp: {
    subCapabilities: [],
    dependencies: ["direct-modeling"],
    requiredEvidence: ["adapter-contract-tests"],
    externalGates: ["licensed-skp-sdk", "vendor-fixtures"],
  },
  dwg: {
    subCapabilities: [],
    dependencies: ["direct-modeling"],
    requiredEvidence: ["dxf-tests", "adapter-contract-tests"],
    externalGates: ["licensed-dwg-sdk", "vendor-fixtures"],
  },
  extensions: {
    subCapabilities: [],
    dependencies: ["release-readiness"],
    requiredEvidence: ["extension-host-tests"],
    externalGates: ["marketplace-operations", "signing-key-custody"],
  },
};

export const PRODUCT_CAPABILITIES: ProductCapability[] =
  BASE_PRODUCT_CAPABILITIES.map((capability) => {
    const controls = CAPABILITY_CONTROLS[capability.id] ?? {
      subCapabilities: [],
      dependencies: [],
      requiredEvidence: [`${capability.id}-tests`],
      externalGates: [],
    };
    return {
      ...capability,
      implementationStatus:
        capability.status === "qualified"
          ? "implemented"
          : capability.status === "planned"
            ? "planned"
            : "partial",
      qualificationStatus:
        capability.status === "qualified" && controls.externalGates.length === 0
          ? "internally-qualified"
          : "unqualified",
      ...controls,
      lastAssessedAt: "2026-10-26T00:00:00.000Z",
    };
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function parseProductCapabilities(value: unknown): ProductCapability[] {
  if (!Array.isArray(value) || value.length === 0)
    throw new Error("Capability registry must be a non-empty array");
  const parsed = value.map((candidate, index) => {
    if (!isRecord(candidate))
      throw new Error(`Capability ${index} is malformed`);
    const allowed = [
      "id",
      "group",
      "title",
      "status",
      "implementationStatus",
      "qualificationStatus",
      "evidence",
      "subCapabilities",
      "dependencies",
      "requiredEvidence",
      "externalGates",
      "lastAssessedAt",
    ];
    if (Object.keys(candidate).some((key) => !allowed.includes(key)))
      throw new Error(`Capability ${index} has unknown fields`);
    const migrated: Record<string, unknown> = {
      ...candidate,
      implementationStatus:
        candidate.implementationStatus ??
        (candidate.status === "qualified"
          ? "implemented"
          : candidate.status === "planned"
            ? "planned"
            : "partial"),
      qualificationStatus:
        candidate.qualificationStatus ??
        (candidate.status === "qualified"
          ? "internally-qualified"
          : "unqualified"),
      subCapabilities: candidate.subCapabilities ?? [],
      dependencies: candidate.dependencies ?? [],
      requiredEvidence: candidate.requiredEvidence ?? [],
      externalGates: candidate.externalGates ?? [],
      lastAssessedAt: candidate.lastAssessedAt ?? "1970-01-01T00:00:00.000Z",
    };
    if (
      typeof migrated.id !== "string" ||
      !/^[a-z0-9-]{1,80}$/.test(migrated.id) ||
      typeof migrated.title !== "string" ||
      !migrated.title.trim() ||
      !["qualified", "partial", "planned"].includes(String(migrated.status)) ||
      !["implemented", "partial", "planned"].includes(
        String(migrated.implementationStatus),
      ) ||
      !["internally-qualified", "externally-qualified", "unqualified"].includes(
        String(migrated.qualificationStatus),
      ) ||
      ![
        "modeling",
        "documentation",
        "visualization",
        "openBIM",
        "studio",
        "ai",
      ].includes(String(migrated.group))
    )
      throw new Error(`Capability ${index} has invalid core fields`);
    for (const key of [
      "evidence",
      "subCapabilities",
      "dependencies",
      "requiredEvidence",
      "externalGates",
    ] as const) {
      const entries = migrated[key];
      if (
        !Array.isArray(entries) ||
        entries.length > 256 ||
        entries.some(
          (entry) =>
            typeof entry !== "string" || !entry.trim() || entry.length > 1024,
        ) ||
        new Set(entries).size !== entries.length
      )
        throw new Error(`Capability ${migrated.id} has invalid ${key}`);
    }
    if (
      typeof migrated.lastAssessedAt !== "string" ||
      !Number.isFinite(Date.parse(migrated.lastAssessedAt)) ||
      Date.parse(migrated.lastAssessedAt) > Date.now()
    )
      throw new Error(`Capability ${migrated.id} has invalid assessment time`);
    return migrated as ProductCapability;
  });
  const byId = new Map<string, ProductCapability>();
  for (const capability of parsed) {
    if (byId.has(capability.id))
      throw new Error(`Duplicate capability id ${capability.id}`);
    byId.set(capability.id, capability);
  }
  const visit = (id: string, path: Set<string>) => {
    if (path.has(id)) throw new Error(`Capability dependency cycle at ${id}`);
    const capability = byId.get(id);
    if (!capability) throw new Error(`Unknown capability ${id}`);
    const next = new Set(path).add(id);
    for (const dependency of [
      ...capability.dependencies,
      ...capability.subCapabilities,
    ]) {
      if (!byId.has(dependency))
        throw new Error(`Capability ${id} references unknown ${dependency}`);
      visit(dependency, next);
    }
  };
  for (const capability of parsed) visit(capability.id, new Set());
  return parsed.sort((a, b) => a.id.localeCompare(b.id));
}

export function assessCapabilities(
  capabilities: ProductCapability[],
  evidenceItems: Iterable<string | CapabilityEvidence>,
  now = new Date().toISOString(),
) {
  const parsed = parseProductCapabilities(capabilities);
  const assessedAt = Date.parse(now);
  if (!Number.isFinite(assessedAt))
    throw new Error("Assessment time is invalid");
  const evidence = new Map<string, CapabilityEvidence>();
  for (const item of evidenceItems) {
    const record =
      typeof item === "string"
        ? { id: item, issuedAt: "1970-01-01T00:00:00.000Z" }
        : item;
    if (
      !/^[a-z0-9-]{1,120}$/.test(record.id) ||
      !Number.isFinite(Date.parse(record.issuedAt)) ||
      Date.parse(record.issuedAt) > assessedAt ||
      (record.expiresAt !== undefined &&
        (!Number.isFinite(Date.parse(record.expiresAt)) ||
          Date.parse(record.expiresAt) <= assessedAt)) ||
      evidence.has(record.id)
    )
      throw new Error(
        `Evidence ${record.id} is invalid, future, expired, or duplicated`,
      );
    evidence.set(record.id, record);
  }
  const byId = new Map(parsed.map((item) => [item.id, item]));
  return parsed
    .map((capability) => {
      const missingEvidence = capability.requiredEvidence.filter(
        (id) => !evidence.has(id),
      );
      const blockingChildren = capability.subCapabilities.filter(
        (id) => byId.get(id)?.status !== "qualified",
      );
      const blockers = [
        ...missingEvidence.map((id) => `missing evidence: ${id}`),
        ...blockingChildren.map((id) => `child not qualified: ${id}`),
        ...capability.externalGates.map((id) => `external gate: ${id}`),
      ];
      const effectiveQualificationStatus: CapabilityQualificationStatus =
        capability.qualificationStatus === "externally-qualified" &&
        blockers.length === 0
          ? "externally-qualified"
          : capability.qualificationStatus === "internally-qualified" &&
              blockers.length === 0
            ? "internally-qualified"
            : "unqualified";
      return {
        ...capability,
        effectiveStatus:
          capability.implementationStatus === "implemented" &&
          effectiveQualificationStatus !== "unqualified"
            ? ("qualified" as const)
            : capability.implementationStatus === "planned"
              ? ("planned" as const)
              : ("partial" as const),
        effectiveQualificationStatus,
        blockers,
        assessedAt: now,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

export const capabilitySummary = (
  capabilities = PRODUCT_CAPABILITIES,
  evidenceItems: Iterable<string | CapabilityEvidence> = [],
  now = new Date().toISOString(),
) => {
  const assessed = assessCapabilities(capabilities, evidenceItems, now);
  return {
    qualified: assessed.filter(
      ({ effectiveStatus }) => effectiveStatus === "qualified",
    ).length,
    partial: assessed.filter(
      ({ effectiveStatus }) => effectiveStatus === "partial",
    ).length,
    planned: assessed.filter(
      ({ effectiveStatus }) => effectiveStatus === "planned",
    ).length,
    complete: assessed.every(
      ({ effectiveQualificationStatus }) =>
        effectiveQualificationStatus === "externally-qualified",
    ),
  };
};
