"""Marenza GT: an original front-engined grand tourer. No real manufacturer's design is referenced."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from carkit import *  # noqa: E402,F403

opt = options()
reset()

# ---------------------------------------------------------------- body: long bonnet, upright nose, strong haunches
S = [
    (-2.25, .20, .74, .22, .85, .34, .86, .50, .72, .60, .42, .635, .645, .36),
    (-2.10, .15, .86, .18, .925, .33, .935, .54, .80, .67, .46, .695, .705, .29),
    (-1.78, .12, .92, .15, .97, .36, .98, .61, .85, .785, .50, .765, .765, .12),
    (-1.36, .11, .92, .15, .99, .40, 1.0, .66, .86, .86, .54, .815, .81, .0),
    (-0.95, .11, .90, .15, .95, .38, .965, .66, .85, .85, .56, .84, .845, .0),
    (-0.45, .11, .92, .15, .905, .36, .935, .67, .86, .85, .60, .87, .88, .0),
    (0.10, .11, .94, .16, .90, .36, .93, .69, .865, .86, .62, .885, .895, .0),
    (0.60, .11, .94, .16, .91, .38, .95, .71, .875, .885, .62, .90, .91, .0),
    (1.00, .12, .94, .17, .975, .41, 1.0, .73, .89, .925, .60, .915, .92, .0),
    (1.36, .13, .93, .19, 1.0, .44, 1.025, .75, .89, .95, .59, .93, .93, .0),
    (1.75, .18, .92, .25, .98, .46, 1.0, .75, .87, .945, .57, .935, .935, .0),
    (2.05, .26, .89, .33, .94, .50, .96, .74, .84, .925, .55, .93, .935, -.06),
    (2.20, .33, .85, .39, .90, .52, .92, .72, .82, .915, .53, .945, .955, -.14),
]
body, reference = build_body(S, shoulder=.42, rear="paint")
skin = bvh_of(reference)

cutters = arch_cutters()
grille = [(-.50, .27), (.50, .27), (.60, .36), (.585, .50), (.44, .565), (-.44, .565), (-.585, .50), (-.60, .36)]
cutters.append(prism("grille", grille, "y", -2.6, -2.02, "matte"))
for side in (1, -1):
    # Gill behind the front wheel, and a slim corner intake.
    cutters.append(prism("gill", [(-.86, .30), (-.80, .62), (-.70, .64), (-.77, .30)], "x", side * .86, side * 1.3, "matte"))
    cutters.append(prism("corner", [(side * .70, .23), (side * .86, .25), (side * .875, .36), (side * .72, .34)], "y", -2.6, -1.92, "matte"))
    cutters.append(prism("vent", [(side * .16, -1.22), (side * .34, -1.26), (side * .40, -.92), (side * .22, -.88)], "z", .79, 1.2, "matte"))
cutters.append(prism("plate", [(-.34, .50), (.34, .50), (.38, .66), (-.38, .66)], "y", 2.12, 2.6, "matte"))
parts = cut_body(body, reference, cutters)

# ---------------------------------------------------------------- cabin set back, fastback roof
C = [
    (-0.60, .60, .78, .58, .84, .48, .865, .28, .875, .88),
    (-0.32, .76, .80, .75, .895, .665, .955, .41, .99, 1.0),
    (0.06, .80, .80, .785, .905, .665, 1.115, .41, 1.16, 1.175),
    (0.46, .815, .82, .80, .915, .645, 1.185, .40, 1.23, 1.245),
    (0.86, .80, .84, .785, .925, .615, 1.18, .38, 1.225, 1.235),
    (1.22, .75, .85, .73, .935, .56, 1.115, .35, 1.155, 1.165),
    (1.58, .66, .86, .64, .935, .47, 1.02, .30, 1.05, 1.06),
    (1.92, .54, .86, .52, .93, .37, .955, .24, .965, .97),
]
GLASS, PAINT, GLOSS = 0, 1, 2


def canopy_mat(i, j):
    if j == 0: return GLOSS if i < 5 else PAINT
    if j == 1: return GLASS if 1 <= i <= 4 else PAINT if i > 4 else GLOSS
    if j == 2: return GLASS if i < 2 else PAINT
    return GLASS if i < 2 or i in (4, 5) else PAINT


canopy = build_canopy(C, ["glass", "paint", "gloss"], canopy_mat)
parts.append(canopy)

# ---------------------------------------------------------------- lights and grille
for side in (1, -1):
    m = lambda line: [(x * side, z) for x, z in line]
    parts.append(project_strip("lens", skin, m([(.655, .60), (.76, .625), (.90, .635)]), m([(.665, .515), (.77, .525), (.905, .555)]), "y", 1, .004, "gloss", 18, 5))
    parts.append(project_strip("drl", skin, m([(.665, .597), (.76, .619), (.892, .628)]), m([(.667, .587), (.76, .609), (.893, .618)]), "y", 1, .010, "light_front", 18, 1))
    for x in (.70, .79):
        parts.append(project_strip("beam", skin, m([(x, .583), (x + .055, .588)]), m([(x, .548), (x + .055, .553)]), "y", 1, .010, "light_front", 5, 1))
    # Slim tail lamps that hook down at the corners.
    parts.append(project_strip("tail_lens", skin, m([(.40, .80), (.66, .80), (.90, .785)]), m([(.40, .735), (.66, .73), (.90, .70)]), "y", -1, .003, "gloss", 20, 4))
    parts.append(project_strip("tail", skin, m([(.41, .787), (.66, .787), (.885, .772)]), m([(.41, .770), (.66, .770), (.885, .752)]), "y", -1, .010, "light_rear", 20, 1))
    parts.append(project_strip("tail_hook", skin, m([(.845, .757), (.885, .752)]), m([(.850, .712), (.888, .712)]), "y", -1, .010, "light_rear", 5, 2))
for k in range(11):
    x = -.50 + k * .10
    front = on_skin(skin, x, .42)
    top = .555 - max(0, abs(x) - .40) * .5
    parts.append(prism("bar", [(x - .006, .285), (x + .006, .285), (x + .006, top), (x - .006, top)], "y", front.y + .022, front.y + .045, "chrome"))
corners = [Vector(p) for p in grille]
rim_pts = [on_skin(skin, *a.lerp(b, k / 8), lift=.002) for a, b in zip(corners, corners[1:] + corners[:1]) for k in range(8)]
parts.append(tube("grille_rim", rim_pts, .009, "chrome", closed=True))

# ---------------------------------------------------------------- panel gaps and trim
for side in (1, -1):
    door = [(-.62, .73), (-.60, .36), (-.48, .21), (.42, .21), (.72, .45), (.74, .76), (.62, .82), (-.30, .80)]
    parts.append(seam("door", skin, door, "x", -side))
    parts.append(seam("bonnet", skin, [(side * .66, -1.98), (side * .70, -1.50), (side * .70, -1.0), (side * .66, -.62)], "z", -1, closed=False))
    parts.append(tube("handle", [Vector((side * .955, .46, .735)), Vector((side * .965, .62, .745))], .008, "chrome"))
    parts.append(tube("gill_trim", [Vector((side * .985, -.80, .625)), Vector((side * .955, -.55, .655)), Vector((side * .945, -.32, .665))], .007, "chrome"))

# ---------------------------------------------------------------- aero: restrained
nose = [(x / 12 * .90, -2.225 + .36 * abs(x / 12) ** 2.2) for x in range(-12, 13)]
parts.append(bevel(prism("splitter", nose + [(.88, -1.72), (-.88, -1.72)], "z", .130, .152, "carbon"), .004, 1))
for side in (1, -1):
    parts.append(bevel(prism("skirt", [(side * .70, -.98), (side * .915, -.96), (side * .965, .60), (side * .975, .93), (side * .70, .95)], "z", .118, .146, "carbon"), .004, 1))
parts.append(prism("diffuser", [(1.66, .13), (2.17, .30), (2.19, .37), (1.66, .18)], "x", -.72, .72, "carbon"))
# Dark lower valance carrying the exhausts.
low = [(x / 10 * .80, .455) for x in range(-10, 11)]
parts.append(project_strip("valance", skin, low, [(x, .345) for x, _ in low], "y", -1, .004, "gloss", 40, 3))
for x in (-.40, -.14, .14, .40):
    parts.append(prism("fin", [(1.78, .13), (2.17, .235), (2.20, .335), (1.78, .17)], "x", x - .007, x + .007, "carbon"))
for x in (-.62, -.50, .50, .62):
    parts.append(build_exhaust(x, 2.04, .375, 1.1))
for side in (1, -1):
    parts += build_mirror(side, .88, -.18, .955, .84)

finish(parts, reference, opt, wheel="classic")
