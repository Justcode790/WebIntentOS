"""Geometric QA without a renderer: bounds, margins, and estimated text overflow."""
from pptx import Presentation
from pptx.util import Emu
import math, sys

SLIDE_W, SLIDE_H = 13.333, 7.5
MARGIN = 0.5
# Calibri/Cambria average glyph advance as a fraction of point size.
CHAR_W = {True: 0.52, False: 0.48}   # bold / regular
LINE_H = 1.22                        # line height multiple
BOX_PAD = 0.10                       # pptx default internal padding, inches, per side

prs = Presentation("IntentOS-SNH26.pptx")
problems = []

def inches(v):
    return Emu(v).inches if v is not None else None

for idx, slide in enumerate(prs.slides, start=1):
    for shp in slide.shapes:
        try:
            x, y = inches(shp.left), inches(shp.top)
            w, h = inches(shp.width), inches(shp.height)
        except Exception:
            continue
        if None in (x, y, w, h):
            continue
        name = shp.name or shp.shape_type

        # 1. off-slide / past the edge
        if x < -0.01 or y < -0.01 or x + w > SLIDE_W + 0.01 or y + h > SLIDE_H + 0.01:
            problems.append(f"S{idx}  OFF-SLIDE   {name}: x={x:.2f} y={y:.2f} w={w:.2f} h={h:.2f} "
                            f"(right={x+w:.2f} bottom={y+h:.2f})")
            continue

        # 2. thin margins (ignore full-bleed backgrounds and slide numbers)
        if w < SLIDE_W - 0.2 and h < SLIDE_H - 0.2 and "slideNum" not in str(name):
            if x < MARGIN - 0.12 or x + w > SLIDE_W - MARGIN + 0.12:
                problems.append(f"S{idx}  MARGIN      {name}: x={x:.2f} right={x+w:.2f}")

        # 3. estimated text overflow
        if not shp.has_text_frame:
            continue
        tf = shp.text_frame
        total_lines = 0.0
        max_sz = 0.0
        for para in tf.paragraphs:
            text = "".join(r.text for r in para.runs)
            if not text:
                continue
            sz = None
            bold = False
            for r in para.runs:
                if r.font.size:
                    sz = r.font.size.pt
                if r.font.bold:
                    bold = True
                break
            sz = sz or 14.0
            max_sz = max(max_sz, sz)
            avail = max(w - 2 * BOX_PAD, 0.3)
            est_w = len(text) * CHAR_W[bold] * sz / 72.0
            total_lines += max(1, math.ceil(est_w / avail))
        if total_lines:
            need = (total_lines * max_sz * LINE_H) / 72.0 + 2 * BOX_PAD * 0.5
            if need > h + 0.06:
                preview = tf.text.replace("\n", " ")[:58]
                problems.append(
                    f"S{idx}  OVERFLOW?   {name}: need~{need:.2f}in vs h={h:.2f}in "
                    f"({total_lines:.0f} est lines @{max_sz:.0f}pt) \"{preview}\"")

print(f"{len(prs.slides)} slides checked")
if problems:
    print(f"\n{len(problems)} potential issue(s):\n")
    for p in problems:
        print(" ", p)
else:
    print("no geometry or overflow problems found")
