#!/usr/bin/env python3
"""Собирает документы подготовки (00–05 .md) в один PDF «Подготовка к защите — всё в одном.pdf»
и печатает «Инструкцию для Богдана». Нужен Google Chrome.

Запуск:  python3 конкурс/печать/собрать_pdf.py
"""
import html
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CONTEST = os.path.dirname(HERE)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
DOCS = ["00 — Начните отсюда.md", "01 — Стенд.md", "02 — Питч 5 минут.md",
        "03 — Вопросы жюри.md", "04 — Чек-лист.md", "05 — Секретное задание.md"]


def inline(t):
    t = html.escape(t, quote=False)
    t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"(?<![\w*])\*([^*\n]+)\*(?!\w)", r"<i>\1</i>", t)
    t = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', t)
    t = re.sub(r"(?<![\"'>])(https?://[^\s<]+)", r'<a href="\1">\1</a>', t)
    return t


def md_to_html(md):
    out, lines, i = [], md.splitlines(), 0
    while i < len(lines):
        ln = lines[i]
        if ln.startswith("```"):
            buf = []
            i += 1
            while i < len(lines) and not lines[i].startswith("```"):
                buf.append(lines[i])
                i += 1
            out.append("<pre>" + html.escape("\n".join(buf)) + "</pre>")
        elif re.match(r"^#{1,4} ", ln):
            lvl = len(ln) - len(ln.lstrip("#"))
            out.append(f"<h{lvl}>{inline(ln[lvl + 1:])}</h{lvl}>")
        elif ln.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c) for c in cells):
                    rows.append(cells)
                i += 1
            i -= 1
            t = "<table>"
            for r, cells in enumerate(rows):
                tag = "th" if r == 0 else "td"
                t += "<tr>" + "".join(f"<{tag}>{inline(c)}</{tag}>" for c in cells) + "</tr>"
            out.append(t + "</table>")
        elif re.match(r"^\s*(- |\d+\. )", ln):
            ordered = bool(re.match(r"^\s*\d+\. ", ln))
            tag = "ol" if ordered else "ul"
            items = []
            while i < len(lines) and (re.match(r"^\s*(- |\d+\. )", lines[i]) or (lines[i].startswith("   ") and lines[i].strip())):
                if re.match(r"^\s*(- |\d+\. )", lines[i]):
                    item = re.sub(r"^\s*(- |\d+\. )", "", lines[i])
                    nested = lines[i].startswith("   ")
                    item = item.replace("[ ] ", "☐ ").replace("[x] ", "☑ ")
                    items.append(("<li class='sub'>" if nested else "<li>") + inline(item) + "</li>")
                else:
                    items[-1] = items[-1][:-5] + "<br>" + inline(lines[i].strip()) + "</li>"
                i += 1
            i -= 1
            out.append(f"<{tag}>" + "".join(items) + f"</{tag}>")
        elif ln.startswith(">"):
            out.append("<blockquote>" + inline(ln.lstrip("> ")) + "</blockquote>")
        elif ln.strip():
            out.append("<p>" + inline(ln) + "</p>")
        i += 1
    return "\n".join(out)


CSS = """
@page { size: A4; margin: 14mm 14mm 16mm; }
body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #3b2a20; font-size: 11pt; line-height: 1.45; }
h1 { font-size: 20pt; border-bottom: 3px solid #f08a3c; padding-bottom: 2mm; break-before: page; }
.cover h1 { break-before: auto; border: 0; font-size: 30pt; }
h2 { font-size: 14pt; margin-top: 6mm; color: #c65d3b; break-after: avoid; }
h3 { font-size: 12pt; break-after: avoid; }
table { border-collapse: collapse; width: 100%; margin: 2mm 0 4mm; font-size: 10pt; }
tr { break-inside: avoid; }
th, td { border: 1px solid #ecdcc6; padding: 1.5mm 2.5mm; vertical-align: top; text-align: left; }
th { background: #fbf3e6; }
pre { background: #f6efe4; padding: 3mm; border-radius: 2mm; font-size: 9pt; white-space: pre-wrap; break-inside: avoid; }
code { background: #f3e7d6; padding: 0 1mm; border-radius: 1mm; font-size: 9.5pt; }
blockquote { border-left: 4px solid #f08a3c; margin: 2mm 0; padding: 1mm 4mm; background: #fffaf2; }
li { margin: 1mm 0; } li.sub { margin-left: 6mm; list-style: circle; }
a { color: #c65d3b; }
.cover { text-align: center; padding-top: 50mm; }
.cover p { font-size: 14pt; color: #8a6f60; }
.toc { text-align: left; max-width: 120mm; margin: 20mm auto 0; font-size: 13pt; }
"""


def chrome_pdf(src, dst):
    subprocess.run([CHROME, "--headless=new", "--no-pdf-header-footer", "--virtual-time-budget=3000",
                    f"--print-to-pdf={dst}", "file://" + src], check=True, capture_output=True)
    print("  ✅", os.path.basename(dst))


def main():
    if not os.path.exists(CHROME):
        sys.exit("Нужен Google Chrome")
    toc = "".join(f"<li>{html.escape(d[:-3])}</li>" for d in DOCS)
    body = (f"<div class='cover'><h1>🌱 Цветочный друг</h1><p>Подготовка к защите · Финал «Робо Зерде» 2026<br>"
            f"AI Hardware Hackathon · 5–6 декабря<br>Quantum TECH School, г. Астана</p><ol class='toc'>{toc}"
            f"<li>Тренажёр: 12 задач с решениями</li></ol></div>")
    for d in DOCS:
        body += md_to_html(open(os.path.join(CONTEST, d), encoding="utf-8").read())
    # тренажёр: условия и решения
    tdir = os.path.join(CONTEST, "тренажёр")
    body += "<h1>🧩 Тренажёр: задачи с решениями</h1><p>Сначала решите сами, потом сверяйтесь. Номера выводов поменяйте под свой набор.</p>"
    for f in sorted(os.listdir(tdir)):
        if f.endswith(".py"):
            body += f"<h3>{html.escape(f)}</h3><pre>{html.escape(open(os.path.join(tdir, f), encoding='utf-8').read())}</pre>"
    src = os.path.join(HERE, "_всё-в-одном.html")
    with open(src, "w", encoding="utf-8") as fh:
        fh.write(f"<!doctype html><html lang='ru'><meta charset='utf-8'><title>Подготовка к защите</title><style>{CSS}</style><body>{body}</body></html>")
    print("Собираю PDF:")
    chrome_pdf(src, os.path.join(CONTEST, "Подготовка к защите — всё в одном.pdf"))
    chrome_pdf(os.path.join(HERE, "инструкция-богдан.html"), os.path.join(CONTEST, "Инструкция для Богдана.pdf"))


if __name__ == "__main__":
    main()
