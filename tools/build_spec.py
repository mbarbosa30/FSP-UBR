"""Renders docs/field-pipeline.md into web/field/spec/index.html in the site's design."""
import markdown, re
md = open("docs/field-pipeline.md").read()
body = markdown.markdown(md, extensions=["tables", "fenced_code"])
sysp = open("web/field/index.html").read()
head = sysp[:sysp.index("<style>")].replace("<title>Field · FSP</title>", "<title>Field data: format and pipeline · FSP</title>")
header = sysp[sysp.index("<body>"):sysp.index('<main id="main">')]
footer = sysp[sysp.index('<footer class="ff">'):sysp.index("<script>\n(() => {")]
css = """<style>
.doc{max-width:980px}.doc h1{font-size:clamp(36px,5vw,64px);font-weight:300;font-stretch:110%;letter-spacing:-.03em;line-height:1.02;margin:0 0 20px}
.doc h2{font-size:26px;font-weight:400;margin:64px 0 16px;padding-top:24px;border-top:1px solid var(--line)}.doc h3{font-size:18px;font-weight:600;margin:36px 0 12px}
.doc p,.doc li{font-size:15.5px;line-height:1.6;color:var(--body);max-width:72ch}.doc ul{padding-left:20px}
.doc table{width:100%;border-collapse:collapse;font-size:14px;margin:12px 0 8px}.doc th{text-align:left;font-size:12px;font-weight:500;color:var(--mut);padding:0 14px 8px 0;border-bottom:1px solid var(--ink)}
.doc td{padding:9px 14px 9px 0;border-bottom:1px solid var(--line);vertical-align:top;color:var(--body);line-height:1.45}
.doc code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;color:var(--ink)}
.doc pre{background:var(--bg2);border-radius:10px;padding:18px 22px;overflow:auto;font-size:13px;line-height:1.6}.doc pre code{font-size:13px}
.doc strong{color:var(--ink);font-weight:600}
</style>
</head>
"""
page = head + '<link rel="stylesheet" href="/assets/fsp.css">\n' + css + header + '<main id="main"><section class="sec first"><div class="in doc"><span class="kick"><a href="/field/">Field</a> · for engineers</span>\n' + body + "\n</div></section></main>\n" + footer + '<script src="/assets/fsp.js"></script>\n</body>\n</html>\n'
import os; os.makedirs("web/field/spec", exist_ok=True); open("web/field/spec/index.html", "w").write(page)
