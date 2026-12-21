---
name: playbook-flowchart
description: Turn an Ansible playbook (or any automation job) into a classic black-and-white flowchart, saved as a standalone HTML page with plain-English hover notes on every box, one flowchart per page. Use when the user asks for a flowchart, flow diagram or visual walkthrough of a playbook or automation workflow.
---

Make one HTML page per playbook. Each page holds one title, one hint line and one flowchart. The look, the hover notes and the page code come from the template in `assets/shell.html`. Don't restyle it or add sections. The page loads Mermaid and the font from a CDN, so it needs internet access to render.

In the commands below, `SKILL_DIR` is the folder this file is in.

## Steps

1. **Read every playbook fully**, plus every file it includes (`include_tasks`, `import_tasks`, roles). Trace the real execution order, not the order of the comments or task numbers.
2. **Write one spec per playbook** as `<slug>.json` in a temp folder outside the repo (format below).
3. **Build:** `python3 SKILL_DIR/scripts/build.py <slug>.json <out>/<slug>.html`. The script fails if a box has no hover note or a note has no box. Fix the spec until it passes.
   - `<out>` is the folder the user names. If they name none, use `~/flowcharts`. Never write into the repo unless asked.
4. **Check the script parses:** copy the last `<script>` body (the one without `type="module"`) into a `.js` file and run `node --check` on it. Skip this if `node` is not installed, and say so.
5. Reply with the path of each HTML file and nothing more than a line or two. To update a chart, rebuild over the same file.

## Spec format

```json
{
  "title": "HA Upgrade",
  "chart": "S([Start]) --> D1{Path given?}\nD1 -- No --> F1([Fail]):::fail\nD1 -- Yes --> P1[Gather HA facts] --> E([End])",
  "tips": {
    "S":  ["Runs on both firewalls of the HA pair at the same time."],
    "D1": ["Checks that the list of PAN-OS versions was given."],
    "F1": ["The job stops before any change is made."],
    "P1": ["Reads each firewall's version, HA mode and role.", "panos_facts", "None (read only)"],
    "E":  ["Done."]
  }
}
```

- `chart` is Mermaid flowchart body only. The build script adds the `flowchart TD` header, theme and classes.
- `tips` has one entry per node ID: `[description]`, or `[description, module, config area]` for steps that touch or read the device.
- `area_label` (optional) names the third tip line. It defaults to `Firewall area` (GUI path, for firewalls). For CLI-managed devices such as Cisco switches, use `"area_label": "Switch config"` and give the config section or commands touched (e.g. `line vty 0 15`, `aaa authentication login`).

## Chart rules

- **Title:** a plain job name. **Never** show playbook file names or paths anywhere on the page. Use the name the user gives; otherwise describe the job ("HA Upgrade", "Compliance Audit").
- **One continuous flow,** top to bottom. No A/B/C connector circles and no split columns. Inline included task files where they run. If a sub-sequence runs twice (e.g. passive, then active firewall), draw it twice with prefixed labels ("Passive: reboot").
- **Classic shapes:**
  - `([Start])` / `([End])` / `([Return])` for terminals.
  - `[Verb phrase]` for steps.
  - `{Question?}` for decisions.
  - `([Fail]):::fail` for every place the job stops with an error, each with its own ID (`F1`, `F2`, ...).
- **Labels:** 2–4 words, sentence case, verb first ("Create zones", "Commit", "Back up config"). Decisions are short questions ("Ready?", "HA healthy?").
- **Edges:** label decision branches `Yes` / `No`, or `Error` for a failure path out of a step. Leave other edges unlabelled.
- **Retries, polling and waits** are drawn as loops: `D1 -- No --> D1`, or back to an earlier step. Repeating per item (e.g. per version) is a `{More versions?}` decision that loops back.
- **Merging:** group several near-identical tasks into one box when the detail adds nothing (e.g. three zone tasks → "Create zones"). Keep a separate box wherever the flow branches, waits, commits, reboots or can fail.
- **Node IDs:** start with an uppercase letter, then uppercase letters or digits only (`S`, `P1`, `LD3`, `UA2`), and must be unique. Any other form breaks the hover notes.
- Don't use `&`, quotes, or `<` `>` inside labels.

## Hover note rules

The reader is a network engineer for that device (firewall, switch, ...) who knows nothing about Ansible or code. The note must tell them what that step does to, or reads from, the device. Where these rules say "firewall", read "the device".

- **Description:** 1–2 short sentences in simple English, active voice. Say what happens and include the key values: names, AS numbers, ports, timeouts, retry counts in plain terms ("up to 40 tries, 15 seconds apart").
  - No Ansible jargon: no "register", "set_fact", "delegate", "Jinja", or variable names. The exception is a launch option the engineer must set; name it and say it is set at launch.
- **Module:** the module name, with the CLI or API command in brackets for generic op modules, e.g. `panos_op (request restart system)`. Built-in modules are tagged `(built-in)`, e.g. `wait_for (built-in)`.
- **Firewall area:** the GUI path, e.g. `Network > Virtual Routers > BGP`. Use `None (read only)` for steps that only read state, and `None` for steps that don't touch the firewall.
  - Omit module and area (one-item tip) for pure logic and decisions that don't call the device.
- **Fail notes:** say what state the firewall is left in and what to do, e.g. "Changes are left uncommitted", "Preemption is left off, turn it back on by hand".
- **Start note:** which inventory group it targets by default, and whether it changes anything.
- **Behaviour the reader would not expect:** if the code does something surprising, say it plainly in that box's note (e.g. "If one licence is expired and another is at warning, the result shows warning").
