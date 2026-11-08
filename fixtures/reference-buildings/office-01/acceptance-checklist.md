# Reference Office 01 — Acceptance Checklist

Record **Pass**, **Fail**, **Blocked**, or **N/A** for every item. A pass requires a linked artifact such as a test result, screenshot, exported file, validation report, or timing log.

## A. Project creation and persistence

- [ ] A new project can be created without errors.
- [ ] Metric units and project metadata are correct.
- [ ] The project can be saved, closed, and reopened.
- [ ] Reopened geometry matches the saved geometry.
- [ ] Undo and redo work for tested operations.
- [ ] Interrupted-save recovery preserves the last valid project.

## B. Core modeling

- [ ] Walls can be created and edited at exact dimensions.
- [ ] Floors and roof can be edited.
- [ ] Doors and windows can be inserted and edited.
- [ ] The stair can be edited.
- [ ] Elements can be moved, copied, rotated, and deleted.
- [ ] Snapping and inference select intended points.
- [ ] Sections and saved views can be created.
- [ ] Materials survive save and reopen.

## C. Documentation

- [ ] Dimensions display correct values and units.
- [ ] Room tags remain associated with rooms.
- [ ] Plans and sections are readable.
- [ ] Required sheets can be exported or printed.

## D. IFC and openBIM

- [ ] IFC4 export completes without errors.
- [ ] Exported IFC opens in an independent IFC viewer.
- [ ] Storeys and element types are preserved.
- [ ] Names, properties, and classifications are preserved.
- [ ] Imported geometry has the correct location and scale.
- [ ] IFC reimport loses no critical element.
- [ ] Validation has no unexplained critical error.
- [ ] A discovered issue can pass through the BCF workflow.

## E. AI assistant

- [ ] The assistant explains a proposed operation before execution.
- [ ] Affected elements are visibly previewed.
- [ ] Data does not change before approval.
- [ ] Invalid or ambiguous requests fail safely.
- [ ] The approved action appears in the audit trail.
- [ ] The AI operation can be undone.
- [ ] Approved AI changes survive save and reopen.

## F. Performance and reliability

- [ ] Project open time is under 10 seconds.
- [ ] Common edits have under 200 ms perceived response.
- [ ] Save time is under 5 seconds.
- [ ] IFC import and export each complete under 30 seconds.
- [ ] The complete workflow has no crash.
- [ ] Repeated operations do not cause continuous memory growth.

## G. Final deliverables

- [ ] Native project file is present.
- [ ] IFC exports are present.
- [ ] Required drawings and views are present.
- [ ] Screenshots and validation reports are attached.
- [ ] Every failure appears in the issue log.
- [ ] No unexplained data loss remains.

## Final result

- [ ] ACCEPTED
- [ ] REJECTED

Tester:

Date:

Application version:

Commit/build identifier:

Operating system:

Notes:
