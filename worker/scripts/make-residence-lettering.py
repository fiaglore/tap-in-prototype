#!/usr/bin/env python3
"""Outlines the words under the Tap In wordmark: turns text into SVG path data with a font, so no font is needed to draw the logo.

The original "FOR BUSINESS" lettering (the product's first name) was Inter Bold, cap height 24.80 units, letter-spacing 0.14 em, drawn at scale 2.0348
(see public/js/brand.js). This script reproduces that for another phrase and stretches the spacing so the line is as wide as
the "OFFICE" one, which keeps the lockup the same size.

  pip install fonttools
  python3 scripts/make-residence-lettering.py "RESIDENCE" 1.15   prints the path data (y runs up from the baseline)
  python3 scripts/make-residence-lettering.py "OFFICE" 1.3 --track 0.30 --centre
      Tap In Office: a short word is not stretched to the full width. It is set at 1.3x the original letter height with 0.30 em
      of letter-spacing and centred under the wordmark (the path is already shifted, so the lockup needs no extra offset).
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
TARGET_LEFT, TARGET_RIGHT = 2.247388035682973, 298.5849779034589   # the "OFFICE" line runs from here to here
TRACK_EM = 0.14                  # letter-spacing of "OFFICE"

def outline(text, font_path=FONT, fit_width=True, cap_mult=1.0, centre=False):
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
    if centre and not fit_width:
        x += ((TARGET_RIGHT - TARGET_LEFT) - right_edge(track)) / 2
    for c, n, a in zip(text, names, adv):
        if c != ' ':
            pen = SVGPathPen(gs, ntos=lambda v: ('%.2f' % v).rstrip('0').rstrip('.'))
            gs[n].draw(TransformPen(pen, (s, 0, 0, -s, x, 0)))
            out.append(pen.getCommands())
        x += a + track
    return ' '.join(out), track / (upm * s)

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    flags = sys.argv[1:]
    track = float(flags[flags.index('--track') + 1]) if '--track' in flags else None
    if track is not None:
        args = [a for a in args if a != flags[flags.index('--track') + 1]]
        TRACK_EM = track
    d, em = outline(args[0] if args else 'RESIDENCE', fit_width=track is None, centre='--centre' in flags,
                    cap_mult=float(args[1]) if len(args) > 1 else 1.0)
    sys.stderr.write('letter-spacing %.3f em\n' % em)
    print(d)
