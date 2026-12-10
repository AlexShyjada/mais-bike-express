# Gera SVGs da marca Mais Bikexpress (texto convertido em curvas, Montserrat Black Italic).
# Uso: python3 gen/brand.py <pasta-saida> <montserrat-latin-900-italic.woff>  (fonte em @fontsource/montserrat)
import sys, re
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

FONT = TTFont("sys.argv[2] if len(sys.argv) > 2 else "montserrat-latin-900-italic.woff"")
gs = FONT.getGlyphSet(); cmap = FONT.getBestCmap(); upm = FONT["head"].unitsPerEm
CAP = FONT["OS/2"].sCapHeight

def text_path(txt, x, y_base, cap_h, track=0.0):
    """Path do texto com altura de versal cap_h, linha de base em y_base."""
    s = cap_h / CAP
    pen = SVGPathPen(gs)
    cx = 0
    for ch in txt:
        g = cmap[ord(ch)]
        tp = TransformPen(pen, (s, 0, 0, -s, x + cx * s, y_base))
        gs[g].draw(tp)
        cx += gs[g].width + track * upm
    d = re.sub(r"-?\d+\.\d+", lambda m: f"{float(m.group()):.1f}".rstrip("0").rstrip("."), pen.getCommands())
    return d, cx * s

def width(txt, cap_h, track=0.0):
    return text_path(txt, 0, 0, cap_h, track)[1]

LIME = "#C4EF3B"
INK = "#0B0B0B"

def lockup(mais_fill="currentColor"):
    """Logo horizontal: MAIS em cima, faixa lime inclinada com BIKEXPRESS."""
    cap1, cap2 = 60, 34
    w2 = width("BIKEXPRESS", cap2, -0.01)
    padx, bar_h, skew = 18, 52, 14
    bar_w = w2 + padx * 2
    p1, w1 = text_path("MAIS", 10, 64, cap1, -0.01)
    bar_y = 74
    p2, _ = text_path("BIKEXPRESS", padx + skew * 0.5, bar_y + (bar_h + cap2) / 2, cap2, -0.01)
    W = bar_w + skew
    bar = f"M{skew},{bar_y}H{W}L{W-skew},{bar_y+bar_h}H0Z"
    H = bar_y + bar_h
    return W, H, (f'<path fill="{mais_fill}" d="{p1}"/>'
                  f'<path fill="{LIME}" d="{bar}"/>'
                  f'<path fill="{INK}" d="{p2}"/>')

def icon(size=512, rx=None, safe=1.0):
    """Ícone quadrado fundo preto. safe<1 encolhe o conteúdo (ícone maskable)."""
    W, H, body = lockup("#FFFFFF")
    inner = size * 0.80 * safe
    sc = inner / W
    tx = (size - W * sc) / 2; ty = (size - H * sc) / 2
    r = "" if rx is None else f' rx="{rx}"'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">'
            f'<rect width="{size}" height="{size}"{r} fill="{INK}"/>'
            f'<g transform="translate({tx:.2f} {ty:.2f}) scale({sc:.4f})">{body}</g></svg>')

def mark(size=64):
    """Marca compacta p/ favicon e barra do painel: M branco sobre faixa lime."""
    p, w = text_path("M", 0, 0, 30, 0)
    # centraliza o M
    ox = (size - w) / 2 + 1
    p, _ = text_path("M", ox, 36, 30, 0)
    skew = 6
    bar = f"M{10+skew},42H{size-8}L{size-8-skew},52H10Z"
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">'
            f'<rect width="{size}" height="{size}" rx="14" fill="{INK}"/>'
            f'<path fill="#FFFFFF" d="{p}"/><path fill="{LIME}" d="{bar}"/></svg>')

if __name__ == "__main__":
    out = sys.argv[1]
    W, H, body = lockup()
    open(f"{out}/logo.svg", "w").write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.1f} {H:.1f}" role="img" aria-label="Mais Bikexpress"><title>Mais Bikexpress</title>{body.replace("currentColor", "#FFFFFF")}</svg>')
    open(f"{out}/logo-on-light.svg", "w").write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.1f} {H:.1f}" role="img" aria-label="Mais Bikexpress"><title>Mais Bikexpress</title>{body.replace("currentColor", INK)}</svg>')
    open(f"{out}/icon.svg", "w").write(mark())
    open(f"{out}/icon-app.svg", "w").write(icon(512, rx=None))
    open(f"{out}/icon-maskable.svg", "w").write(icon(512, rx=None, safe=0.78))
    import json
    json.dump({"W": W, "H": H, "body": body}, open(f"{out}/lockup.json", "w"))
    print(W, H)
