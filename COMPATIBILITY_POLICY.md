# Compatibility and migration policy

## Retained support

- Project documents: schemas **1–3** are readable; schema **3** is the only writable format. The retained window advances only in a major release, after at least one release with a deprecation diagnostic and an intermediate export path where feasible.
- Adapter protocols: a published protocol remains supported for its major series. Geometry/render protocol 2, extension/CDE/CRS protocol 1, and `formai.dwg-adapter/1` are current and retained. A preceding protocol is accepted only when an explicit validated translator exists; none is currently claimed. Removing or replacing a protocol requires a major release and prior deprecation notice.
- Unknown future project or adapter versions fail closed and report the supported window. Existing source data is never rewritten during open/import.

## Migration guarantees

All persisted project domains are migrated together: identity/levels, BIM semantics, architecture, direct modeling/components, documentation/publishing, federation/coordination, AI/IDS evidence, point clouds, site/terrain/roads, visualization, and authoring/SKP semantics.

Migration is read-old/write-current. A destructive stored-file upgrade must first make a byte-for-byte recovery copy. Validation and conversion finish before the current file is replaced; a failed conversion leaves the source unchanged. Golden fixtures in `fixtures/projects` are deterministic retained-version contracts.

Schema 2 export is available as a deliberately lossy intermediate. It preserves common model/documentation data and reports omitted schema-3-only domains. The schema 3 source remains authoritative.
