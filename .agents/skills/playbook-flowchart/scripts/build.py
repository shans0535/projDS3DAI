#!/usr/bin/env python3
"""Render a flowchart spec into a single-page artifact HTML file.

Usage: build.py SPEC.json OUT.html

SPEC.json:
  {"title": "HA Upgrade",
   "chart": "S([Start]) --> P1[Gather facts] --> E([End])",
   "tips":  {"S": ["What it does."],
             "P1": ["What it does.", "panos_facts", "None (read only)"],
             "E": ["Done."]}}
"""
import json
import pathlib
import re
import sys

INIT = (
    '%%{init:{"theme":"base","flowchart":{"curve":"linear","nodeSpacing":30,"rankSpacing":30},'
    '"themeVariables":{"fontFamily":"Atkinson Hyperlegible, Verdana, sans-serif","fontSize":"14px",'
    '"primaryColor":"#ffffff","primaryBorderColor":"#000000","primaryTextColor":"#000000",'
    '"lineColor":"#000000","edgeLabelBackground":"#ffffff"}}}%%\n'
    'flowchart TD\n'
    '  linkStyle default stroke:#000,stroke-width:1.5px\n'
    '  classDef fail fill:#000,stroke:#000,color:#fff\n'
)
NODE = re.compile(r'(?:^|-->|\s)\s*([A-Z][A-Z0-9]*)(?=[\[\(\{])', re.M)


def main(spec_path, out_path):
    spec = json.loads(pathlib.Path(spec_path).read_text())
    chart = '\n'.join('  ' + line.strip() for line in spec['chart'].strip().splitlines() if line.strip())
    ids, keys = set(NODE.findall(chart)), set(spec['tips'])
    if ids != keys:
        sys.exit(f'node/tip mismatch. no tip: {sorted(ids - keys)}  tip without node: {sorted(keys - ids)}')
    for k, v in spec['tips'].items():
        if not (isinstance(v, list) and len(v) in (1, 3)):
            sys.exit(f'tip {k} must be [description] or [description, module, firewall area]')
    shell = (pathlib.Path(__file__).resolve().parent.parent / 'assets' / 'shell.html').read_text()
    html = (shell.replace('{{TITLE}}', spec['title'])
                 .replace('{{CHART}}', INIT + chart)
                 .replace('{{AREA_LABEL}}', json.dumps(spec.get('area_label', 'Firewall area')))
                 .replace('{{TIPS}}',json.dumps(spec['tips'], ensure_ascii=True).replace('</', '<\\/')))
    pathlib.Path(out_path).write_text(html)
    print(f'{out_path}: {len(ids)} nodes')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
