#!/usr/bin/env python3
"""Outlines the words under the Tap In wordmark: turns text into SVG path data with a font, so no font is needed to draw the logo.

The existing "FOR BUSINESS" lettering is Inter Bold, cap height 24.80 units, letter-spacing 0.14 em, drawn at scale 2.0348
(see public/js/brand.js). This script reproduces that for another phrase and stretches the spacing so the line is as wide as
the "FOR BUSINESS" one, which keeps the lockup the same size.

  pip install fonttools
  python3 scripts/make-residence-lettering.py "RESIDENCE" 1.15   prints the path data (y runs up from the baseline)
  The optional number scales the letter height (and so tightens the spacing needed to fill the line). A short word such as
  RESIDENCE would otherwise be spaced very wide; 1.15 gives about 0.25 em, which still reads as one word.
"""
import sys
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

FONT = '/usr/share/fonts/opentype/inter/Inter-Bold.otf'
CAP = 24.80450498642689          # cap height of the existing lettering, in its own units
TARGET_LEFT, TARGET_RIGHT = 2.247388035682973, 298.5849779034589   # the "FOR BUSINESS" line runs from here to here
TRACK_EM = 0.14                  # letter-spacing of "FOR BUSINESS"

def outline(text, font_path=FONT, fit_width=True, cap_mult=1.0):
    t = TTFont(font_path)
    gs, cmap, upm = t.getGlyphSet(), t.getBestCmap(), t['head'].unitsPerEm
    s = CAP * cap_mult / t['OS/2'].sCapHeight
    names = [cmap[ord(c)] for c in text]
    adv = [gs[n].width * s for n in names]
    def bounds(n):
        bp = BoundsPen(gs); gs[n].draw(bp); return bp.bounds
    first_lsb = bounds(names[0])[0] * s
    last = bounds(names[-1])
    gaps = len(text) - 1
    track = TRACK_EM * upm * s
    def right_edge(tr):
        return sum(adv[:-1]) + gaps * tr + last[2] * s - first_lsb
    if fit_width:
        want = TARGET_RIGHT - TARGET_LEFT
        track = (want - (sum(adv[:-1]) + last[2] * s - first_lsb)) / gaps
    out, x = [], -first_lsb + TARGET_LEFT
    for c, n, a in zip(text, names, adv):
        if c != ' ':
            pen = SVGPathPen(gs, ntos=lambda v: ('%.2f' % v).rstrip('0').rstrip('.'))
            gs[n].draw(TransformPen(pen, (s, 0, 0, -s, x, 0)))
            out.append(pen.getCommands())
        x += a + track
    return ' '.join(out), track / (upm * s)

if __name__ == '__main__':
    d, em = outline(sys.argv[1] if len(sys.argv) > 1 else 'RESIDENCE', cap_mult=float(sys.argv[2]) if len(sys.argv) > 2 else 1.0)
    sys.stderr.write('letter-spacing %.3f em\n' % em)
    print(d)
