"""Tessaro RS: an original track hypercar. No real manufacturer's design is referenced."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from carkit import *  # noqa: E402,F403

opt = options()
reset()

# ---------------------------------------------------------------- body: low spine between tall, separate fenders
S = [
    (-2.30, .12, .80, .13, .90, .22, .90, .31, .77, .40, .42, .365, .36, .36),
    (-2.12, .10, .92, .12, .96, .24, .965, .40, .83, .55, .46, .43, .42, .30),
    (-1.78, .10, .95, .12, .99, .30, 1.0, .55, .87, .775, .54, .59, .505, .11),
    (-1.36, .10, .95, .12, 1.0, .34, 1.01, .62, .87, .885, .56, .715, .585, .0),
    (-0.95, .10, .90, .12, .95, .32, .965, .59, .85, .81, .57, .70, .64, .0),
    (-0.45, .10, .90, .13, .845, .32, .885, .55, .80, .675, .56, .68, .69, .0),
    (0.10, .10, .93, .14, .84, .32, .89, .56, .82, .69, .56, .715, .745, .0),
    (0.60, .10, .94, .15, .90, .35, .95, .62, .86, .78, .56, .745, .77, .0),
    (1.00, .11, .95, .16, .98, .38, 1.01, .67, .89, .875, .55, .755, .775, .0),
    (1.36, .12, .95, .17, 1.01, .40, 1.03, .69, .90, .915, .53, .755, .765, .0),
    (1.75, .16, .94, .23, 1.0, .42, 1.02, .68, .89, .885, .50, .73, .74, .0),
    (2.05, .22, .92, .30, .97, .46, .99, .65, .87, .815, .48, .69, .70, -.03),
    (2.22, .28, .89, .35, .95, .48, .96, .62, .86, .765, .47, .66, .67, -.06),
]
body, reference = build_body(S, crest=.55, nose=.6)
skin = bvh_of(reference)

cutters = arch_cutters(.72)
for side in (1, -1):
    # Air passes through the nose beside the spine, and out behind the front wheels.
    cutters.append(prism("nose", [(side * .16, .175), (side * .80, .175), (side * .83, .30), (side * .60, .315), (side * .18, .275)], "y", -2.7, -1.90, "matte"))
    cutters.append(prism("exit", [(-.93, .22), (-.93, .60), (-.62, .56), (-.42, .40), (-.40, .24)], "x", side * .80, side * 1.3, "matte"))
    cutters.append(prism("duct", [(.36, .52), (.62, .64), (.90, .67), (.90, .44), (.62, .38)], "x", side * .80, side * 1.3, "matte"))
    for k in range(4):  # louvres over the front wheels
        y = -1.55 + k * .115
        cutters.append(prism("louvre", [(side * .74, y), (side * .90, y + .015), (side * .90, y + .058), (side * .74, y + .043)], "z", .78, 1.2, "matte"))
cutters.append(prism("tail", [(-.86, .36), (.86, .36), (.88, .56), (.62, .60), (-.62, .60), (-.88, .56)], "y", 1.98, 2.7, "matte"))
parts = cut_body(body, reference, cutters)

# ---------------------------------------------------------------- teardrop cockpit
C = [
    (-1.12, .42, .53, .41, .575, .31, .60, .18, .612, .616),
    (-0.80, .55, .57, .54, .675, .45, .755, .27, .795, .805),
    (-0.42, .625, .61, .615, .735, .505, .925, .31, .975, .99),
    (0.00, .65, .65, .635, .775, .495, 1.015, .31, 1.06, 1.075),
    (0.42, .64, .67, .62, .795, .475, 1.03, .29, 1.075, 1.09),
    (0.86, .56, .69, .54, .80, .41, .98, .25, 1.02, 1.035),
    (1.30, .42, .69, .40, .785, .30, .885, .18, .91, .92),
    (1.75, .26, .67, .245, .735, .19, .785, .12, .795, .80),
    (2.05, .16, .655, .15, .695, .12, .715, .07, .72, .725),
]
GLASS, PAINT, GLOSS = 0, 1, 2


def canopy_mat(i, j):
    if j == 0: return PAINT if i > 4 else GLOSS
    if j == 1: return GLASS if 1 <= i <= 3 else PAINT if i > 3 else GLOSS
    if j == 2: return GLASS if i < 3 else PAINT
    return GLASS if i < 3 else GLOSS if i < 4 else PAINT


canopy = build_canopy(C, ["glass", "paint", "gloss"], canopy_mat)
parts.append(canopy)
roof = bvh_of(canopy)
at_roof = lambda y: roof.ray_cast(Vector((0, y, 3)), Vector((0, 0, -1)))[0].z

# Roof scoop and a spine fin running back to the wing.
scoop = [[Vector((x * w, y, at_roof(y) - .01 + z * h)) for x, z in ((-1, 0), (-.92, .75), (-.55, 1), (.55, 1), (.92, .75), (1, 0))] for y, w, h in ((.30, .17, .085), (.62, .16, .085), (1.0, .11, .07), (1.34, .05, .03))]
n = 6
parts.append(new_object("scoop", [p for r in scoop for p in r], [(i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j) for i in range(3) for j in range(n - 1)] + [tuple(range(n))], ["carbon", "matte"], [0] * 15 + [1]))
smooth_by_angle(parts[-1], 40)
fin = [(.98, at_roof(.98)), (1.30, 1.045), (1.98, 1.06), (2.12, .72), (1.7, .74)]
parts.append(bevel(prism("fin", fin, "x", -.009, .009, "carbon"), .003, 1))

# ---------------------------------------------------------------- lights: stacked blades up front, vertical at the back
for side in (1, -1):
    m = lambda line: [(x * side, z) for x, z in line]
    parts.append(project_strip("lens", skin, m([(.60, .50), (.76, .60), (.90, .59)]), m([(.62, .42), (.77, .44), (.915, .43)]), "y", 1, .004, "gloss", 18, 6))
    for k in range(3):
        z = .455 + k * .038
        parts.append(project_strip("blade", skin, m([(.665 + k * .012, z + .010), (.885, z + .012)]), m([(.665 + k * .012, z), (.885, z + .002)]), "y", 1, .010, "light_front", 14, 1))
    parts.append(prism("tail_lamp", [(side * .885, .40), (side * .905, .40), (side * .925, .62), (side * .905, .62)], "y", 2.175, 2.20, "light_rear"))
    parts.append(prism("tail_lamp2", [(side * .62, .615), (side * .90, .632), (side * .90, .645), (side * .62, .628)], "y", 2.195, 2.225, "light_rear"))

# ---------------------------------------------------------------- panel gaps
for side in (1, -1):
    parts.append(seam("door", skin, [(-.38, .60), (-.36, .30), (-.22, .20), (.18, .20), (.34, .40), (.34, .66)], "x", -side, closed=False))
    parts.append(seam("clam", skin, [(side * .56, .72), (side * .60, 1.20), (side * .58, 2.02)], "z", -1, closed=False))

# ---------------------------------------------------------------- aero: everything it can carry
nose = [(x / 12 * .97, -2.33 + .37 * abs(x / 12) ** 2.2) for x in range(-12, 13)]
parts.append(bevel(prism("splitter", nose + [(.96, -1.66), (-.96, -1.66)], "z", .092, .114, "carbon"), .004, 1))
for side in (1, -1):
    parts.append(bevel(prism("canard", [(side * .90, -2.02), (side * 1.0, -1.90), (side * 1.0, -1.74), (side * .94, -1.74)], "z", .335, .347, "carbon"), .003, 1))
    parts.append(bevel(prism("skirt", [(side * .66, -.98), (side * .95, -.94), (side * 1.0, .60), (side * 1.0, .93), (side * .66, .95)], "z", .098, .130, "carbon"), .004, 1))
parts.append(prism("diffuser", [(1.50, .11), (2.22, .34), (2.22, .37), (1.50, .16)], "x", -.84, .84, "carbon"))
for x in (-.80, -.54, -.28, .28, .54, .80):
    parts.append(prism("strake", [(1.60, .10), (2.10, .17), (2.26, .25), (2.26, .37), (1.60, .15)], "x", x - .008, x + .008, "carbon"))
for z in (.42, .47, .52):
    parts.append(prism("slat", [(2.02, z), (2.07, z + .005), (2.02, z + .010)], "x", -.80, .80, "gloss"))
parts.append(build_wing(.93, 1.93, 1.135, 1.12, .03))
parts.append(build_wing(.90, 2.17, 1.205, .45, .03))
for side in (1, -1):
    parts.append(bevel(prism("endplate", [(1.86, 1.00), (2.28, 1.02), (2.33, 1.24), (1.98, 1.22), (1.88, 1.14)], "x", side * .925, side * .937, "carbon"), .003, 1))
    parts.append(bevel(prism("swan", [(1.80, .74), (1.94, .74), (2.02, 1.02), (2.10, 1.16), (2.02, 1.19), (1.92, 1.06)], "x", side * .40 - .009, side * .40 + .009, "gloss"), .003, 1))
    parts += build_mirror(side, .84, -.62, .865, .70, "carbon")
parts.append(build_exhaust(-.075, 2.04, .55, 1.25)); parts.append(build_exhaust(.075, 2.04, .55, 1.25))

finish(parts, reference, opt, wheel="race")
