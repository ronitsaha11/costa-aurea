"""Solenne V12: an original mid-engined hypercar. No real manufacturer's design is referenced.

  blender -b --factory-startup -P tools/blender/solenne.py -- [--render DIR] [--export FILE]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from carkit import *  # noqa: E402,F403

opt = options()
reset()

# ---------------------------------------------------------------- body
# y, floor | sill w,z | waist w,z | shoulder w,z | crest w,z | inner w,z | centre z | sweep
S = [
    (-2.28, .15, .78, .16, .86, .28, .85, .39, .74, .465, .42, .49, .50, .46),
    (-2.12, .12, .88, .14, .935, .29, .935, .44, .81, .56, .45, .555, .56, .40),
    (-1.78, .11, .92, .14, .98, .34, .985, .55, .85, .735, .50, .665, .635, .17),
    (-1.36, .11, .92, .15, .99, .38, 1.0, .62, .87, .83, .56, .755, .695, .0),
    (-0.95, .11, .90, .15, .955, .36, .97, .61, .85, .785, .57, .755, .75, .0),
    (-0.45, .11, .93, .15, .90, .35, .935, .62, .85, .765, .60, .80, .82, .0),
    (0.10, .11, .95, .16, .885, .35, .935, .64, .855, .785, .60, .82, .85, .0),
    (0.60, .11, .95, .16, .915, .37, .98, .67, .885, .845, .60, .845, .87, .0),
    (1.00, .12, .95, .17, .99, .40, 1.015, .69, .905, .90, .59, .875, .885, .0),
    (1.36, .13, .94, .18, 1.01, .42, 1.03, .71, .91, .93, .58, .89, .895, .0),
    (1.75, .17, .93, .24, .995, .44, 1.015, .71, .89, .92, .56, .885, .885, .0),
    (2.05, .24, .91, .32, .965, .48, .985, .70, .87, .885, .55, .87, .865, -.05),
    (2.20, .30, .88, .37, .94, .50, .955, .69, .86, .865, .54, .86, .855, -.12),
]


body, reference = build_body(S)
skin = bvh_of(reference)

cutters = arch_cutters()
side_intake_front = [(.44, .19), (.80, .205), (.835, .33), (.66, .375), (.48, .315)]
side_duct = [(.40, .665), (.64, .695), (.895, .715), (.895, .50), (.80, .36), (.715, .335), (.60, .53)]
for m in (lambda p: p, mirrored):
    cutters.append(prism("nose", m(side_intake_front), "y", -2.6, -1.84, "matte"))
cutters.append(prism("mouth", [(-.36, .185), (.36, .185), (.30, .325), (-.30, .325)], "y", -2.6, -2.0, "matte"))
for side in (1, -1):
    cutters.append(prism("duct", side_duct, "x", .80 * side, 1.3 * side, "matte"))
    # Hood extractor vents.
    cutters.append(prism("vent", [(side * .20, -1.70), (side * .47, -1.80), (side * .53, -1.68), (side * .25, -1.55)], "z", .575, 1.2, "matte"))
cutters.append(prism("tail", [(-.80, .40), (.80, .40), (.87, .53), (.85, .635), (-.85, .635), (-.87, .53)], "y", 2.02, 2.6, "matte"))
parts = cut_body(body, reference, cutters)

# ---------------------------------------------------------------- canopy
# y | base w,z | belt w,z | rail w,z | roof edge w,z | centre z
C = [
    (-1.24, .58, .66, .56, .70, .46, .72, .26, .725, .73),
    (-0.92, .75, .68, .74, .785, .63, .855, .36, .885, .893),
    (-0.48, .795, .70, .785, .845, .655, 1.02, .38, 1.06, 1.07),
    (-0.08, .81, .72, .80, .865, .63, 1.095, .37, 1.13, 1.14),
    (0.32, .81, .74, .795, .88, .605, 1.10, .36, 1.135, 1.145),
    (0.74, .77, .76, .755, .90, .565, 1.055, .34, 1.09, 1.10),
    (1.15, .68, .78, .665, .905, .50, .99, .31, 1.02, 1.028),
    (1.58, .54, .78, .52, .89, .41, .93, .27, .945, .95),
    (1.95, .40, .76, .385, .855, .31, .865, .20, .87, .872),
]
GLASS, PAINT, GLOSS = 0, 1, 2


def canopy_mat(i, j):
    if j == 0: return GLOSS
    if j == 1: return GLASS if 1 <= i <= 4 else PAINT if i > 4 else GLOSS
    if j == 2: return GLASS if i < 2 else PAINT
    return GLASS if i < 3 else PAINT if i < 4 else GLOSS


canopy = build_canopy(C, ["glass", "paint", "gloss"], canopy_mat)
parts.append(canopy)
roof = bvh_of(canopy)

# Engine cover louvres.
for k in range(6):
    y = .92 + k * .13
    w = .30 - k * .018
    hit = roof.ray_cast(Vector((0, y, 3)), Vector((0, 0, -1)))[0]
    parts.append(bevel(prism("louvre", [(y, hit.z + .004), (y + .085, hit.z + .012), (y + .085, hit.z + .004), (y, hit.z - .02)], "x", -w, w, "carbon"), .002, 1))

# ---------------------------------------------------------------- lights
for side in (1, -1):
    m = lambda line: [(x * side, z) for x, z in line]
    lens_t, lens_b = [(.47, .462), (.66, .487), (.875, .548)], [(.50, .437), (.68, .442), (.90, .462)]
    parts.append(project_strip("lens", skin, m(lens_t), m(lens_b), "y", 1, .004, "gloss", 22, 5))
    parts.append(project_strip("drl", skin, m([(.485, .456), (.66, .480), (.868, .540)]), m([(.487, .449), (.66, .472), (.871, .530)]), "y", 1, .010, "light_front", 22, 1))
    for k in range(3):
        x = .64 + k * .075
        z = .455 + k * .006
        parts.append(project_strip("beam", skin, m([(x, z + .009), (x + .045, z + .012)]), m([(x, z - .009), (x + .045, z - .006)]), "y", 1, .010, "light_front", 4, 1))
bar_t = [(-.93, .700), (-.80, .728), (0, .742), (.80, .728), (.93, .700)]
parts.append(project_strip("bar_lens", skin, [(x, z + .024) for x, z in bar_t], [(x, z - .030) for x, z in bar_t], "y", -1, .003, "gloss", 48, 3))
parts.append(project_strip("bar", skin, [(x, z + .008) for x, z in bar_t], [(x, z - .010) for x, z in bar_t], "y", -1, .010, "light_rear", 48, 1))

# ---------------------------------------------------------------- panel gaps
for side in (1, -1):
    door = [(-.84, .72), (-.80, .40), (-.62, .20), (.16, .20), (.44, .46), (.40, .735), (.30, .775), (-.40, .755)]
    parts.append(seam("door", skin, door, "x", -side))
    parts.append(seam("clam", skin, [(side * .72, -2.02), (side * .74, -1.60), (side * .72, -1.10)], "z", -1, closed=False))
    parts.append(seam("rear_clam", skin, [(side * .74, .98), (side * .76, 1.50), (side * .74, 2.06)], "z", -1, closed=False))
    parts.append(tube("handle", [Vector((side * .944, .17, .69)), Vector((side * .950, .32, .70))], .008, "gloss"))

# ---------------------------------------------------------------- aero
nose = [(x / 12 * .93, -2.255 + .43 * abs(x / 12) ** 2.2) for x in range(-12, 13)]
parts.append(bevel(prism("splitter", nose + [(.90, -1.70), (-.90, -1.70)], "z", .118, .140, "carbon"), .004, 1))
for side in (1, -1):
    parts.append(bevel(prism("skirt", [(side * .70, -.98), (side * .925, -.96), (side * .985, .60), (side * .985, .93), (side * .70, .95)], "z", .118, .150, "carbon"), .004, 1))
    parts.append(prism("skirt_fin", [(.74, .15), (.93, .15), (.95, .25), (.90, .25)], "x", side * .970, side * .982, "carbon"))
diffuser = [(1.62, .125), (2.17, .33), (2.17, .36), (1.62, .17)]
parts.append(prism("diffuser", diffuser, "x", -.80, .80, "carbon"))
for x in (-.74, -.50, -.26, .26, .50, .74):
    parts.append(prism("fin", [(1.72, .125), (2.02, .19), (2.17, .245), (2.20, .335), (2.12, .345), (1.72, .16)], "x", x - .007, x + .007, "carbon"))
mesh = prism("tail_mesh", [(-.78, .42), (.78, .42), (.82, .53), (.80, .62), (-.80, .62), (-.82, .53)], "y", 2.035, 2.045, "matte")
parts.append(mesh)
for z in (.445, .475, .505, .535, .565, .595):
    parts.append(prism("slat", [(2.05, z), (2.085, z + .004), (2.05, z + .008)], "x", -.80, .80, "gloss"))
for x in (-.20, -.08, .08, .20):
    parts.append(build_exhaust(x, 2.05, .52))

parts.append(build_wing(.86, 1.96, 1.045))
for x in (-.42, .42):
    parts.append(bevel(prism("stay", [(1.88, .84), (2.02, .84), (2.12, 1.065), (2.02, 1.06)], "x", x - .009, x + .009, "gloss"), .003, 1))

# ---------------------------------------------------------------- mirrors
for side in (1, -1):
    parts += build_mirror(side, .895, -.50, .885, .765)

finish(parts, reference, opt, wheel="split")
