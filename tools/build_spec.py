"""Render the session specification using the Field page typography."""
from pathlib import Path

import markdown


root = Path(__file__).resolve().parents[1]
source = (root / "docs/field-pipeline.md").read_text()
body = markdown.markdown(source, extensions=["tables", "fenced_code", "sane_lists"])
body = body.replace("<table>", '<div class="spec-table" tabindex="0"><table>').replace("</table>", "</table></div>")
page = f"""<!doctype html>
<html lang="en" data-theme="dark"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Field data format · FSP</title><link rel="icon" href="/img/favicon.svg">
<link rel="stylesheet" href="/assets/observatory.css"><link rel="stylesheet" href="/field/field.css">
</head><body><header class="mast"><a class="brand" href="/">FSP<span>.</span></a>
<nav aria-label="Breadcrumb"><a href="/field/">Field</a> / Data format</nav></header>
<main class="field-spec">{body}</main>
<footer><a href="/field/">← Field</a><a href="https://github.com/mbarbosa30/FSP-UBR">GitHub</a></footer>
</body></html>
"""
(root / "web/field/spec/index.html").write_text(page)
