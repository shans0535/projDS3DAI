# Surgical parity implementation roadmap

## 1. Purpose

This roadmap closes the remaining functional and qualification gaps between FORM AI Studio and the targeted capabilities of SketchUp Studio, production openBIM platforms, and a native architectural AI assistant.

It is an implementation specification, not a parity claim. A work package is complete only when its code, migration, failure handling, tests, evidence, documentation, and operational gates pass. Proprietary formats, certification, regulated datasets, hosted operations, and professional approvals remain explicit external dependencies.

Repository-controlled completion is tracked in `ROADMAP_COMPLETION_LEDGER.json`. Its validated states distinguish repository-complete foundations from concrete repository gaps and packages blocked only by external runtimes, fixtures, certification, deployment, device labs, or professional approval. The ledger does not convert an external-blocked package into a parity claim.

## 2. Target outcomes

| Target                          | Required outcome                                                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SketchUp Studio–class authoring | Production-grade direct modeling, components, Layout-like documentation, terrain, point clouds, SKP/DWG exchange, visualization, extensions, and cloud collaboration                                |
| openBIM                         | Broad IFC schema/MVD exchange, IDS authoring and validation, BCF services, federation, classification, bSDD integration, model checking, change management, and certified interoperability evidence |
| Native AI                       | Context-aware multimodal assistance that can explain, plan, propose bounded model changes, automate reviewed workflows, preserve privacy, and produce auditable evidence                            |

## 3. Non-negotiable engineering rules

1. Every external runtime uses a versioned provider-neutral protocol.
2. Every parser and transport enforces exact schemas, byte/count/depth/time limits, cancellation, and deterministic diagnostics.
3. Every model mutation uses preview → review → revision check → atomic apply → one-step undo.
4. Imported entities retain source IDs, source hashes, adapter/runtime versions, and transformation provenance.
5. Unsupported data is represented explicitly as a proxy or diagnostic; it is never silently discarded.
6. Qualification uses licensed fixtures supplied by the release owner. Tests must not redistribute proprietary files.
7. AI output never mutates the model directly. Tools produce constrained transactions requiring policy and user approval.
8. Capability status remains `partial` until external certification and operational gates are evidenced.
9. Accessibility, localization, privacy, security, telemetry, migration, and recovery are acceptance work—not later polish.
10. Performance gates run against fixed small, medium, and stress fixtures with reproducible hardware metadata.

## 4. Delivery architecture

```mermaid
flowchart TD
    A[Versioned domain contracts] --> B[Local reference implementations]
    B --> C[Integrated review and apply UX]
    C --> D[Adversarial and migration tests]
    D --> E[Licensed runtime adapters]
    E --> F[Vendor fixture matrix]
    F --> G[Operational qualification]
    G --> H{Independent gate passed?}
    H -->|Yes| I[Mark capability qualified]
    H -->|No| J[Keep partial and record blocker]
    J --> B

    K[AI orchestration] --> L[Policy and consent]
    L --> M[Constrained tools]
    M --> C
```

## 5. Dependency order

```mermaid
flowchart LR
    P0[Program controls] --> P1[Core model and compatibility]
    P1 --> P2[SKP and component parity]
    P1 --> P3[IFC geometry and semantics]
    P1 --> P4[Documentation]
    P1 --> P5[Point cloud and geospatial]
    P2 --> P6[Extensions and content]
    P3 --> P7[IDS BCF bSDD federation]
    P4 --> P8[Publishing qualification]
    P5 --> P9[Survey qualification]
    P6 --> P10[Hosted collaboration]
    P7 --> P10
    P8 --> P11[Release qualification]
    P9 --> P11
    P10 --> P11
    P1 --> A1[AI context platform]
    A1 --> A2[Multimodal providers]
    A1 --> A3[Domain copilots]
    A2 --> A4[Governed automation]
    A3 --> A4
    A4 --> P11
```

## 6. Work-package contract

Every package below must produce:

- **Contract:** exact versioned request/response schemas and compatibility policy.
- **Implementation:** domain logic plus an injected runtime boundary where licensing requires it.
- **UX:** loading, empty, unavailable, degraded, error, review, cancellation, stale-result, and success states.
- **Persistence:** schema version, migration, stable IDs, provenance, and backward compatibility.
- **Security:** trust boundary, permissions, path/URL controls, resource budgets, and sanitized logs.
- **Tests:** success, malformed, limit, cancellation, stale, tampered, migration, accessibility, and integration cases.
- **Evidence:** deterministic report, runtime version, fixture hash, environment, and blocker detail.
- **Documentation:** user workflow, operator setup, limitations, and recovery procedure.

---

# Track A — Program controls and release evidence

## A0.1 Capability decomposition

**Goal:** replace broad capability labels with independently releasable sub-capabilities.

**Changes**

- Extend `src/product-capabilities.ts` with `subCapabilities`, `dependencies`, `requiredEvidence`, `externalGates`, and `lastAssessedAt`.
- Add strict parsing and migration for prior registry records.
- Add a generated human-readable matrix to the Release Readiness workspace.
- Add a script that fails CI when a `qualified` item lacks all required evidence IDs.

**Tests**

- Reject duplicate IDs, cycles, unknown dependencies, future evidence, expired evidence, and unsupported schema versions.
- Snapshot deterministic ordering and aggregate status.

**Exit criteria**

- Every package in this document maps to one capability ID and one evidence bundle.
- No parent capability can be qualified while a required child is partial.

## A0.2 Fixture and benchmark governance

**Changes**

- Add `fixtures/manifest.v2.json` with source, license, redistribution policy, expected result, hash, schema/MVD, vendor/runtime, and confidentiality classification.
- Add `scripts/verify-fixture-governance.mjs`.
- Separate redistributable synthetic fixtures from local licensed fixture references.
- Add benchmark profiles for 10K, 100K, and 1M model entities; 1M, 50M, and 500M points; and small/medium/large archives.

**Exit criteria**

- CI can validate synthetic fixtures without proprietary data.
- A local qualification run can bind licensed fixtures without copying them into Git.

## A0.3 Compatibility and migration policy

**Changes**

- Define project schema support window, adapter protocol support window, and deprecation rules.
- Add read-old/write-current migration tests for every persisted domain.
- Add recovery-copy behavior before destructive migration.
- Add downgrade diagnostics and export-to-intermediate-version where technically feasible.

**Exit criteria**

- The current application opens every retained golden project version.
- Failed migration leaves the original file unchanged.

---

# Track B — SketchUp Studio–class authoring

## B1.1 Profile and inference engine expansion

**Goal:** complete predictable SketchUp-like drawing inference without sacrificing precision.

**Implementation steps**

1. Add explicit endpoint, midpoint, center, quadrant, perpendicular, tangent, parallel, axis, face, and intersection inference types.
2. Add inference ranking with screen-space distance, model-space tolerance, active plane, and user lock priority.
3. Add axis and plane locks through keyboard constraints.
4. Add typed length/angle/radius input with locale-independent storage and locale-aware display.
5. Add inference badges, temporary guides, and ambiguity cycling.
6. Persist no transient inference state in the project document.

**Primary files**

- `src/snapping.ts`
- `src/Viewport.tsx`
- `src/model-command.ts`
- `schemas/model-command.schema.json`

**Tests**

- Overlapping candidate tie-breaking.
- Large-coordinate precision.
- Zoom-independent selection.
- Locked-axis cancellation.
- Imperial/metric entry round trips.
- Keyboard-only and screen-reader announcements.

**Exit criteria**

- Fixed inference corpus passes deterministically at all supported view scales.
- No inference operation produces non-finite or below-tolerance geometry.

## B1.2 Advanced solid and surface tools

**Implementation steps**

1. Add offset, shell, chamfer, fillet, split, trim, intersect-with-model, and repair contracts.
2. Extend OCCT sidecar protocol with operation version, tolerance policy, stable subshape map, warnings, and healing report.
3. Add NURBS/analytic curve preservation instead of forced tessellation where supported.
4. Add manifold validation, self-intersection detection, orientation repair, and minimum-feature diagnostics.
5. Add preview meshes distinct from committed exact geometry.
6. Add operation history with editable parameters and regeneration failure recovery.

**Primary files**

- `src/geometry.ts`
- `src/geometry-client.ts`
- `native/geometry-occt/src/main.cpp`
- `src/model.ts`
- `src/ProductionWorkspace.tsx`

**Exit criteria**

- Stable topology IDs survive parameter edits covered by the regeneration corpus.
- Failure never replaces the last valid body.
- OCCT memory/time budgets are enforced and cancellable.

## B1.3 Component system parity

**Implementation steps**

1. Introduce component definition inheritance, instance overrides, gluing/cutting behavior, scale handles, axes, and replacement.
2. Implement typed formulas with a bounded expression grammar—no arbitrary script evaluation.
3. Add attributes, enumerations, visibility rules, parameter dependencies, cycle detection, and cached evaluation.
4. Add nested component edit context and make-unique behavior.
5. Add live component option UI with validation and reset-to-definition.
6. Add neutral mapping to SKP adapter attributes and IFC type/occurrence properties.

**Primary files**

- `src/component-authoring.ts`
- `src/ComponentAuthoringPanel.tsx`
- `src/model.ts`
- `src/skp.ts`
- `services/bim/export_ifc.py`

**Exit criteria**

- Formula evaluation is deterministic and bounded.
- Nested edits preserve unrelated instance overrides.
- SKP/IFC mappings report every unmapped attribute.

## B1.4 Native SKP adapter qualification

**Implementation steps**

1. Freeze `formai.skp-adapter/1`; define `/capabilities`, `/inspect`, `/import`, `/export`, `/cancel`, and `/health` messages.
2. Require version ranges, licensing state, supported entities, maximums, and lossy-feature declarations.
3. Add adapter discovery and explicit user selection; never search arbitrary executable paths.
4. Add encrypted local configuration for license/runtime location.
5. Add per-version fixture suites for all legally available target SKP versions.
6. Compare hierarchy, transforms, materials, UVs, cameras, scenes, tags, section planes, component definitions, and custom attributes.
7. Add round-trip semantic diff UI and downloadable diagnostic report.
8. Build an official SDK adapter only under an approved commercial license.

**Primary files**

- `src/skp.ts`
- `src/ProductionWorkspace.tsx`
- `src-tauri/src/lib.rs`
- `scripts/run-qualification-matrix.ts`

**External gate**

- SketchUp SDK agreement, licensed fixtures, trademark/legal review, and vendor-version qualification.

**Exit criteria**

- Each supported SKP version publishes a signed compatibility report.
- Unsupported versions fail before project mutation and recommend a documented conversion path.

## B1.5 DWG/DXF production exchange

**Implementation steps**

1. Extend the DWG provider contract with units, layouts, viewports, xrefs, blocks, layers, line types, dimensions, hatches, text styles, images, ACIS bodies, and proxy entities.
2. Add deterministic model-space/paper-space mapping.
3. Preserve handle/source identity and xref provenance.
4. Add SHX/font substitution tables and visual warnings.
5. Add export profiles with explicit downgrade behavior by target DWG version.
6. Expand DXF fallback diagnostics so every omitted entity is counted and identified.
7. Add ODA/other licensed provider behind the neutral boundary after legal approval.

**Primary files**

- `src/dwg.ts`
- `src-tauri/src/dwg.rs`
- `src/ProductionWorkspace.tsx`
- `src/product-capabilities.ts`

**Exit criteria**

- Licensed vendor fixture matrix passes structural and visual comparisons.
- Export reports contain zero silent losses.

## B1.6 Layout-like documentation completion

**Implementation steps**

1. Add multi-page document model, master pages, layers, vector/raster model viewports, clipping masks, grids, guides, tables, and scrapbooks.
2. Add associative dimensions, labels, callouts, and references that update on model revision.
3. Add viewport scale locks, render modes, line weights, dashed hidden lines, and style overrides.
4. Add linked-document update detection and conflict review.
5. Add font embedding/substitution and color-management metadata.
6. Add print imposition, bleed/crop controls, and deterministic package output.
7. Integrate a licensed PDF/PDF-A renderer and validator through strict sidecars.

**Primary files**

- `src/project-document.ts`
- `src/DocumentationWorkspace.tsx`
- `src/documentation-pdf.ts`
- `src-tauri/src/documentation_pdf.rs`

**Exit criteria**

- Golden sheets match geometry, text, line-weight, and pagination tolerances.
- PDF/A validator reports are retained in release evidence.

## B1.7 Rendering and asset ecosystem

**Implementation steps**

1. Complete physically based material graph: base color, metalness, roughness, normal, displacement, opacity, transmission, IOR, clearcoat, sheen, and emission.
2. Add color-space declarations, texture transforms, UDIM policy, missing-asset resolver, and content hashes.
3. Add IES lights, portals, sun/sky, HDRI, volumetrics, depth of field, motion blur, and denoiser selection.
4. Add CPU/GPU capability negotiation and deterministic fallback.
5. Add resumable render queue, checkpointing, AOVs, job cancellation, and result provenance.
6. Add legally cleared starter assets and a user-configurable content library index.
7. Keep render-farm submission behind an authenticated provider-neutral API.

**Primary files**

- `src/render-scene.ts`
- `src/visualization.ts`
- `src-tauri/src/render.rs`
- `native/render-worker/src/main.cpp`
- `src/materials.ts`

**Exit criteria**

- Reference scenes pass image-difference thresholds on qualified CPU/GPU profiles.
- Missing textures and unsupported nodes produce visible diagnostics, never silent fallback.

## B1.8 Point-cloud and geospatial productionization

**Implementation steps**

1. Integrate licensed PDAL-compatible decoding for LAS/LAZ/E57 through the existing adapter.
2. Add octree/LOD storage, spatial paging, clipping, classification coloring, intensity, and memory budgets.
3. Add registration networks, targets, transforms, residual views, and immutable survey provenance.
4. Add ground classification review, meshing, contour extraction, and breakline-aware terrain generation.
5. Integrate PROJ sidecar for horizontal/vertical transformations and local licensed grids.
6. Add geographic metadata inspector and transformation-chain report.

**Primary files**

- `src/binary-point-cloud-adapter.ts`
- `src/point-cloud.ts`
- `src/point-cloud-review.ts`
- `src/point-cloud-crs.ts`
- `src/terrain.ts`

**External gate**

- Decoder licenses, survey fixtures, control networks, accuracy specification, and qualified survey review.

**Exit criteria**

- Stress fixtures remain within declared memory/frame-time budgets.
- Registration and CRS reports reproduce independently verified coordinates within the approved tolerance.

## B1.9 Extension runtime and marketplace

**Implementation steps**

1. Move extension code execution into isolated workers/processes with explicit RPC.
2. Enforce permission checks at every host method, not only install time.
3. Add CPU, memory, storage, network-domain, and request-rate quotas.
4. Add extension crash isolation, disable-on-repeat-failure, and safe-mode startup.
5. Add publisher onboarding, package signing service, key rotation/revocation, moderation, vulnerability response, and dependency inventory.
6. Add catalog search, channels, staged rollout, update deferral, compatibility telemetry, and rollback.
7. Publish SDK samples and compatibility tests without implementing a SketchUp Ruby compatibility layer unless separately approved.

**Primary files**

- `src/extension-host.ts`
- `src/extension-sdk.ts`
- `src/extension-marketplace.ts`
- `src/extension-package-loader.ts`
- `src-tauri/src/lib.rs`

**Exit criteria**

- A malicious-extension test corpus cannot access undeclared host capabilities.
- Key compromise and marketplace rollback drills pass.

---

# Track C — Complete openBIM platform

## C2.1 IFC schema and geometry coverage map

**Goal:** make supported IFC coverage explicit at entity, attribute, relationship, property, and representation level.

**Implementation steps**

1. Generate a machine-readable coverage map from target IFC schemas.
2. Map each supported class to import, edit, export, round-trip, and proxy behavior.
3. Add IFC2x3, IFC4, and selected IFC4.3 schema profiles without conflating them.
4. Version internal neutral BIM semantics independently from any IFC schema.
5. Add schema-specific validation before export.
6. Generate coverage documentation and qualification cases from the map.

**Primary files**

- `services/bim/import_ifc.py`
- `services/bim/export_ifc.py`
- `src/ifc-data.ts`
- `src/ifc-authoring.ts`
- `src/openbim-conformance.ts`

**Exit criteria**

- Every targeted IFC class has a declared behavior; no unclassified omission exists.
- Coverage report is generated in CI and attached to release evidence.

## C2.2 Advanced IFC geometry

**Implementation steps**

1. Support mapped items, tessellated geometry, faceted/advanced B-reps, CSG, swept disk, sectioned solids, surface models, curves, and representation maps.
2. Preserve analytic geometry where the internal kernel supports it.
3. Define deterministic tessellation tolerances and unit handling.
4. Add georeferenced placement chains and large-coordinate origin management.
5. Maintain source representations for lossless re-export when editing is not required.
6. Add geometry fallback hierarchy: editable native → immutable exact payload → bounded proxy.

**Exit criteria**

- Geometry corpus passes volume, area, bounding-box, placement, topology, and visual comparisons.
- Re-export never invents editability for immutable source geometry.

## C2.3 IFC domain semantics

**Implementation steps**

1. Expand architectural, structural, MEP, infrastructure, asset, control, process, resource, cost, and facility-management entities by prioritized use case.
2. Add type/occurrence inheritance, predefined types, complex properties, units, quantities, classifications, documents, actors, approvals, constraints, and calendars.
3. Add systems, distribution ports, connectivity, spatial zones, groups, tasks, resources, and costs.
4. Add property template versioning and mapping profiles.
5. Add semantic edit forms generated from schema/profile metadata.

**Exit criteria**

- Domain fixture matrices pass semantic round-trip comparisons.
- Unknown properties and relationships survive as source-preserved data where safe.

## C2.4 Model View Definition profiles

**Implementation steps**

1. Define separate export profiles for IFC4 Reference View, IFC4 Design Transfer View, coordination handover, and approved IFC4.3 use cases.
2. Encode required/forbidden entities, representations, property sets, and relationships per profile.
3. Run preflight before export and block nonconforming output unless explicitly exported as diagnostic draft.
4. Add profile-aware UI explaining each violation and remediation.
5. Bind qualification evidence to schema, MVD, adapter, and runtime versions.

**Exit criteria**

- Official or legally supplied validation tools accept the targeted profile fixtures.
- Draft exports are visibly marked and cannot be mistaken for qualified deliverables.

## C2.5 IDS authoring and validation

**Implementation steps**

1. Add graphical IDS specification editor for applicability and requirements.
2. Support entity, attribute, classification, property, material, and part-of facets for approved IDS versions.
3. Add cardinality, data type, value constraints, regex safety, units, and localized explanations.
4. Add local validation engine plus provider adapter for independent validators.
5. Add per-entity results, issue creation, waiver workflow, and deterministic reports.
6. Import/export canonical IDS XML while preserving unsupported XML extensions as explicit diagnostics.

**Primary files**

- `src/ids-results.ts`
- new `src/ids-specification.ts`
- new `src/IdsWorkspace.tsx`
- `src/OpenBimWorkspace.tsx`

**Exit criteria**

- IDS examples and adversarial XML corpus round-trip or fail with exact diagnostics.
- Independent validator comparison has no unexplained result divergence.

## C2.6 BCF service and coordination lifecycle

**Implementation steps**

1. Retain BCF archive workflows and add BCF REST service abstraction.
2. Add projects, topics, comments, viewpoints, documents, extensions, users, pagination, ETags, and optimistic concurrency.
3. Add offline queue, conflict resolution, retry budgets, and attachment deduplication.
4. Add OIDC scopes and per-project authorization.
5. Add notifications and assignment rules behind provider-neutral event contracts.
6. Preserve archive export as a complete offline fallback.

**Primary files**

- `src/bcf-archive.ts`
- new `src/bcf-service.ts`
- `src/OpenBimWorkspace.tsx`
- CDE provider implementation

**Exit criteria**

- Service contract tests pass against at least two independently implemented endpoints where legally available.
- Offline conflicts are reviewable and never overwrite remote work silently.

## C2.7 bSDD and classification services

**Implementation steps**

1. Add provider-neutral dictionary client with caching, pagination, locale, version, and offline snapshots.
2. Add bSDD adapter only through documented public/licensed APIs.
3. Add classification search, assignment, version migration, and deprecated-code diagnostics.
4. Map dictionary properties to IFC property templates and IDS requirements.
5. Record dictionary URI, version, language, timestamp, and response hash.

**Exit criteria**

- Offline snapshots reproduce assignments deterministically.
- Dictionary updates cannot silently change existing project classifications.

## C2.8 Federation, delta, and model server

**Implementation steps**

1. Add content-addressed model revisions and immutable source snapshots.
2. Compute entity, property, geometry, placement, relationship, and classification deltas.
3. Add branch/merge semantics with conflict classes and review decisions.
4. Add spatial/index services for large federations.
5. Add role-based access, audit, locking, retention, backup, restore, and disaster-recovery procedures.
6. Add PostgreSQL/object-store/queue production providers while retaining local reference adapters.
7. Add load tests for concurrent uploads, federation queries, issue updates, and recovery.

**Exit criteria**

- Restore drills meet approved recovery point and recovery time objectives.
- Conflicting edits cannot be auto-merged without a declared safe rule.

## C2.9 buildingSMART and vendor qualification

**Execution steps**

1. Select exact certification programs and MVD targets.
2. Freeze product/runtime versions and qualification environment.
3. Run official test suites and retain signed reports.
4. Execute licensed vendor matrix covering Revit, Archicad, Tekla, Solibri, Vectorworks, Allplan, Bentley, and other approved tools.
5. Classify divergences as importer, exporter, source-vendor, unsupported-profile, or ambiguous-specification defects.
6. Remediate, rerun, and bind evidence to the release.
7. Submit to the appropriate certification program.

**External gate**

- Official program access, licensed vendor tools/files, legal approval, fees, and independent reviewers.

**Exit criteria**

- Capability remains partial until certificates and accepted reports are stored in Release Readiness.

---

# Track D — Native architectural AI assistant

## D3.1 AI runtime and model-provider platform

**Implementation steps**

1. Finalize provider protocol for chat, structured output, embeddings, reranking, OCR, vision, speech-to-text, and optional text-to-speech.
2. Add capability negotiation, model/version pinning, region, privacy mode, retention policy, token/latency/cost budgets, cancellation, and health probes.
3. Add local-runtime discovery using explicit approved locations and signed manifests.
4. Add encrypted credential storage and per-project provider policy.
5. Add deterministic fallback hierarchy and user-visible degraded-mode explanations.
6. Store only sanitized metadata unless explicit audit consent permits more.

**Primary files**

- `src/ai-native-session.ts`
- `src/ai-capability-negotiation.ts`
- `src/ai-capability-health.ts`
- `src-tauri/src/ai.rs`
- `src-tauri/src/ai/protocol.rs`

**Exit criteria**

- Contract suite passes for each provider and rejects schema drift.
- Offline mode performs no network resolution or request.

## D3.2 Project knowledge and retrieval

**Implementation steps**

1. Define an incremental index for BIM entities, properties, documents, sheets, issues, specifications, images, and approved external references.
2. Add chunking by semantic object rather than arbitrary token windows.
3. Bind chunks to project/model/document revision, source hash, permissions, sensitivity, and retention policy.
4. Add hybrid lexical/vector retrieval, reranking, diversity, and citation coverage metrics.
5. Add deletion propagation and index consistency repair.
6. Add prompt-injection classification and strict separation of source text from instructions.
7. Add retrieval debugger showing why sources were selected.

**Primary files**

- `src/ai-project-retrieval.ts`
- `src/ai-context.ts`
- `src/ai-document-context.ts`
- `src/NativeAiWorkspace.tsx`

**Exit criteria**

- Retrieval benchmark meets approved recall/citation thresholds without crossing project or permission boundaries.
- Deleted or revoked content becomes unretrievable within the defined consistency window.

## D3.3 Multimodal architectural context

**Implementation steps**

1. Add local OCR provider for PDFs, scans, schedules, and title blocks.
2. Add vision input for bounded user-selected renders, drawings, photos, and screenshots.
3. Add drawing-region and BIM-entity anchors for citations.
4. Add voice streaming with push-to-talk, explicit consent, interruption, and transcript correction.
5. Add raw-media retention controls and immediate disposal by default.
6. Add document malware/type checks and decompression/image-pixel limits.

**Exit criteria**

- Every answer cites source page/region/entity where applicable.
- Raw images/audio are absent from durable audit unless explicitly enabled.

## D3.4 Tool-safe model copilot

**Implementation steps**

1. Expand read tools for geometry, hierarchy, BIM data, documentation, clashes, quantities, materials, schedules, and provenance.
2. Expand write proposals for all approved model commands without allowing arbitrary code.
3. Generate a transaction preview including affected IDs, property/geometry diff, warnings, assumptions, and estimated cost.
4. Require project revision, tool schema version, provider identity, and proposal hash.
5. Run policy, bounds, model validity, and stale checks before apply.
6. Apply atomically and write undo plus sanitized audit.
7. Add partial-plan recovery that never leaves a half-applied model.

**Primary files**

- `src/ai-read-tools.ts`
- `src/ai-tool-contract.ts`
- `src/ai-tool-workflow.ts`
- `src/ai-proposal.ts`
- `src/model-command.ts`

**Exit criteria**

- Red-team corpus cannot escape the approved command grammar.
- Replaying an accepted transaction against the same revision is deterministic.

## D3.5 Domain copilots

Create separate, independently gated copilots rather than one unrestricted agent:

| Copilot                 | Repository output                                            | Required external validation             |
| ----------------------- | ------------------------------------------------------------ | ---------------------------------------- |
| Architectural           | adjacency, circulation, area, daylight, documentation review | licensed architect review                |
| Structural coordination | grid/member consistency and clash review only                | structural engineer review               |
| MEP coordination        | space/route/clearance and system-connectivity review         | MEP engineer review                      |
| Envelope                | assembly continuity and assumption-led performance screening | facade/building-physics review           |
| Cost                    | quantity-linked estimate ranges with source dates            | quantity surveyor and licensed cost data |
| Sequencing              | dependency and constructability review annotations           | contractor/planner review                |
| Compliance              | jurisdiction-pack screening with citations                   | authority/licensed professional review   |

**Implementation pattern for each copilot**

1. Versioned input schema and required evidence list.
2. Explicit assumptions and unavailable-data status.
3. Deterministic non-LLM checks before model inference.
4. Structured findings with severity, confidence, citations, and affected IDs.
5. Review annotations only; no direct model mutation.
6. Curated scenario, adversarial, and professional-review corpus.

**Exit criteria**

- Each copilot has independent enablement, disclaimer, evaluation, and release evidence.
- Professional domains never present advisory output as approved design.

## D3.6 Governed workflows and automations

**Implementation steps**

1. Add manual, schedule, model-change, issue-change, and external-event triggers.
2. Add dry-run, approval policy, maximum actions, maximum cost, maximum duration, cancellation, and rollback.
3. Add idempotency keys and exactly-once effect semantics where the provider permits.
4. Add recipe signing, version pinning, permission review, and owner assignment.
5. Add dead-letter queue, retry schedule, operator replay, and quarantine.
6. Add audit timeline with input/output hashes and sanitized evidence.

**Primary files**

- `src/ai-automation-recipes.ts`
- `src/ai-tool-workflow.ts`
- `src/ai-audit-history.ts`
- CDE event provider

**Exit criteria**

- Cancellation and rollback drills leave no unsupported partial mutation.
- Repeated events do not duplicate effects.

## D3.7 AI safety, privacy, and evaluation

**Implementation steps**

1. Build threat models for prompt injection, data exfiltration, cross-project leakage, malicious files, tool misuse, provider compromise, and poisoned retrieval.
2. Add policy-as-code for provider, region, data class, tool, role, and project.
3. Add personal/confidential data detection and deterministic redaction.
4. Expand evaluation dimensions: task success, citation correctness, tool validity, stale safety, hallucination, leakage, latency, cost, and user override.
5. Add release regression thresholds and block release on critical safety regressions.
6. Commission independent privacy/security review and professional domain evaluation.
7. Add incident response, provider disable switch, audit export, and deletion verification.

**Primary files**

- `src/ai-governance.ts`
- `src/ai-evaluation.ts`
- `src/ai-red-team.ts`
- `src/ai-audit-history.ts`
- Release Readiness modules

**Exit criteria**

- Zero critical cross-project or unauthorized-tool failures in the approved adversarial corpus.
- Independent findings are remediated or explicitly accepted by the accountable release owner.

---

# Track E — Hosted collaboration and commercial operations

## E4.1 Production CDE

**Implementation steps**

1. Implement PostgreSQL metadata, object storage, queue, cache, and search providers.
2. Enforce tenant/project isolation at storage and application layers.
3. Add resumable uploads, malware scanning, content-addressing, retention, legal hold, and regional placement.
4. Add presence, comments, issue events, model revision events, and notification preferences.
5. Add rate limits, quotas, billing meters, and abuse controls.
6. Add backup validation, point-in-time recovery, disaster recovery, and chaos tests.

**Exit criteria**

- Load, failover, restore, and tenant-isolation tests pass in production-like infrastructure.

## E4.2 Identity and administration

**Implementation steps**

1. Deploy OIDC broker with production providers and verified redirect/issuer configuration.
2. Add organizations, projects, groups, roles, guest access, SCIM, and optional SAML bridge.
3. Add step-up authentication, session inventory, revocation, and privileged-action audit.
4. Establish client-secret/signing-key custody, rotation, recovery, and break-glass procedures.
5. Add data export, deletion, retention, and regional administration.

**Exit criteria**

- Penetration test and identity-provider integration matrix pass.
- Key rotation and account-recovery exercises are evidenced.

## E4.3 Observability and supportability

**Implementation steps**

1. Add structured logs, traces, metrics, correlation IDs, and privacy-safe crash reports.
2. Add SLIs/SLOs for CDE, identity, rendering, adapters, AI, and model operations.
3. Add dashboards, alert routing, runbooks, synthetic probes, and status communication.
4. Add support bundles that redact credentials and project-sensitive content.
5. Add feature flags and emergency provider disable switches.

**Exit criteria**

- Operational game days validate detection, diagnosis, mitigation, and communication.

---

# 7. Cross-cutting quality gates

## 7.1 Security

- Threat model every new trust boundary.
- Dependency/SBOM and license checks on every release.
- Signed application, runtime, adapter, extension, and update artifacts.
- No executable discovery from writable or untrusted directories.
- Fuzz parsers for IFC, IDS XML, BCF, DXF, manifests, archives, documents, and AI structured output.
- Conduct independent penetration testing before hosted general availability.

## 7.2 Accessibility and localization

- Keyboard operation for every authoring and review workflow.
- Visible focus, semantic labels, live-region status, reduced motion, and high-contrast support.
- Screen-reader tests for navigation, dialogs, inspectors, tables, issue review, and AI approvals.
- Locale-aware display with locale-neutral persisted units/numbers.
- Bidirectional text and font fallback qualification for documentation.

## 7.3 Performance budgets

| Workflow                        | Initial engineering budget                                    |
| ------------------------------- | ------------------------------------------------------------- |
| Common UI response              | p95 under 100 ms excluding declared background jobs           |
| Viewport navigation             | p95 frame under 33 ms on qualified baseline hardware          |
| Model transaction preview       | under 2 s for medium qualification model                      |
| Project save                    | under 5 s for medium qualification model                      |
| AI cancellation acknowledgement | under 500 ms locally; provider termination tracked separately |
| Adapter health response         | under 2 s                                                     |
| Long jobs                       | progress, cancellation, checkpoint/retry, and no UI blocking  |

Budgets must be recalibrated using recorded hardware and fixture manifests; changing a threshold requires an approved evidence update.

## 7.4 Reliability

- Property-based tests for geometry and identifier determinism.
- Fault injection for sidecars, network, storage, locks, queues, and provider timeouts.
- Crash-safe atomic writes and recovery copies.
- No background task may mutate a stale project revision.
- Every destructive operator has an audit trace and recovery path.

## 7.5 Frontend delivery and package size

1. Record the current production bundle as a baseline; the main JavaScript chunk currently exceeds the 650 kB warning threshold.
2. Split workspace routes, native-runtime review panels, schema editors, and specialist AI interfaces with lazy boundaries.
3. Move heavy parsing, indexing, and comparison work to bounded workers.
4. Add per-entry chunk budgets and fail CI on unapproved regressions rather than hiding the warning by raising the limit.
5. Preload only the next likely workspace; verify loading, retry, offline, and failed-chunk UX.
6. Measure startup, first useful viewport, workspace transition, memory, and cache invalidation on qualified desktop hardware.

**Exit criteria:** the baseline workspace starts without loading feature code for unopened workspaces; every production chunk meets its approved budget, and the existing oversized-main-chunk warning is removed through measured decomposition.

---

# 8. Release increments and exit gates

## R1 — Authoring preview

**Includes:** B1.1–B1.3 and component/geometry migrations.

**Exit gate:** complete local tests, golden project migration, accessibility review, and no critical model-corruption defects.

## R2 — Studio interoperability preview

**Includes:** B1.4–B1.6.

**Exit gate:** licensed SKP/DWG/PDF runtimes integrated, semantic diff UI complete, and initial vendor fixture reports retained. Status remains partial.

## R3 — Visualization and survey preview

**Includes:** B1.7–B1.8.

**Exit gate:** renderer/device benchmark matrix, point-cloud stress suite, CRS checks, and independent survey sample review.

## R4 — openBIM expanded profile

**Includes:** C2.1–C2.5.

**Exit gate:** generated coverage map, advanced geometry corpus, semantic fixture matrix, MVD preflight, and IDS independent-validator comparison.

## R5 — openBIM collaboration

**Includes:** C2.6–C2.8 plus E4.1–E4.2 foundations.

**Exit gate:** BCF endpoint matrix, bSDD snapshot behavior, concurrent federation tests, restore drill, and authorization test suite.

## R6 — Native AI private beta

**Includes:** D3.1–D3.4 and D3.7.

**Exit gate:** provider contracts, privacy review, retrieval benchmarks, multimodal consent, constrained tool red-team suite, and emergency shutdown drill.

## R7 — Governed domain AI beta

**Includes:** D3.5–D3.6.

**Exit gate:** specialist-reviewed evaluation sets, recipe safety checks, idempotency, rollback, and explicit advisory labeling.

## R8 — Qualified commercial release

**Includes:** C2.9, E4.1–E4.3, marketplace operations, and all approved external gates.

**Exit gate:** certification evidence, licensed runtime reports, penetration test, professional reviews, device/accessibility matrices, operations game day, legal/license approval, and release-owner sign-off.

---

# 9. Definition of done per feature

A feature is complete only when all applicable boxes are satisfied:

- [ ] Versioned contract and strict parser exist.
- [ ] Resource limits, timeout, cancellation, and fallback are implemented.
- [ ] Stable IDs, provenance, migration, and recovery are implemented.
- [ ] Empty/loading/degraded/error/stale/review/success UX is accessible.
- [ ] Model mutation is atomic and undoable.
- [ ] Unit, integration, adversarial, migration, and accessibility tests pass.
- [ ] Performance fixture passes on recorded baseline hardware.
- [ ] Security and privacy review has no unresolved critical finding.
- [ ] User and operator documentation is current.
- [ ] Capability evidence is retained and deterministic.
- [ ] External license/certification/professional gate is satisfied, or status remains `partial` with a named blocker.

# 10. Validation commands

Run the smallest relevant command during development, then execute the full release sequence:

```powershell
npm.cmd test -- --run
npm.cmd run test:openbim
npm.cmd run build
npm.cmd run qualification:matrix -- --manifest fixtures\qualification-manifest.example.json
npm.cmd run format:check
git --no-pager diff --check
```

Native and packaged releases additionally require:

```powershell
npm.cmd run verify:contracts
npm.cmd run test:runtime-tools
npm.cmd run smoke:runtimes
npm.cmd run acceptance:desktop
npm.cmd run compliance
```

# 11. Decision and risk register

| Risk                               | Required decision/control                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| Proprietary SKP/DWG redistribution | Select licensed SDK/provider; legal review before integration or fixture retention             |
| IFC scope explosion                | Approve schema/MVD/use-case matrix before implementation; unsupported entities remain explicit |
| AI professional liability          | Keep specialist output advisory and review-only; require professional validation               |
| Hosted tenant leakage              | Defense-in-depth isolation, authorization tests, audit, and independent penetration test       |
| Geometry regression                | Golden exact-geometry corpus, stable topology tests, and last-valid-body recovery              |
| Point-cloud memory exhaustion      | LOD paging, hard budgets, cancellation, and stress fixtures                                    |
| Marketplace supply-chain attack    | Signing, scoped trust, revocation, moderation, SBOM, sandbox, and emergency disable            |
| Vendor fixture licensing           | Store hashes/references only unless redistribution rights are documented                       |
| Certification mistaken for tests   | Capability registry stays partial until authentic certificate/report evidence is accepted      |
| Roadmap becoming stale             | Review this document at every release increment and bind changes to capability/evidence IDs    |

# 12. Completion boundary

Repository implementation can complete contracts, local reference providers, UI, migrations, tests, qualification harnesses, and evidence retention. It cannot manufacture proprietary SDK rights, licensed datasets, vendor behavior, buildingSMART certification, independent audits, hosted operational history, device labs, or professional approval. Those items must be procured and evidenced before the corresponding capability is marked qualified.
