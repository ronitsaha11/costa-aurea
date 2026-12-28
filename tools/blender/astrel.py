"""Astrel E: an original electric hypercar. No real manufacturer's design is referenced."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from carkit import *  # noqa: E402,F403

opt = options()
reset()

# ---------------------------------------------------------------- body: one uninterrupted pebble
S = [
    (-2.25, .16, .76, .17, .86, .28, .87, .42, .74, .53, .42, .575, .59, .46),
    (-2.08, .13, .88, .15, .945, .30, .95, .48, .82, .64, .46, .675, .69, .37),
    (-1.76, .11, .93, .14, .985, .36, .99, .59, .86, .785, .52, .775, .78, .15),
    (-1.36, .11, .93, .15, 1.0, .40, 1.01, .65, .87, .86, .57, .83, .83, .0),
    (-0.95, .11, .92, .15, .975, .38, .985, .65, .87, .84, .59, .85, .86, .0),
    (-0.45, .11, .93, .16, .935, .36, .955, .65, .87, .825, .61, .86, .88, .0),
    (0.10, .11, .94, .16, .915, .36, .945, .66, .87, .83, .61, .87, .89, .0),
    (0.60, .11, .94, .17, .935, .38, .965, .68, .875, .855, .60, .875, .89, .0),
    (1.00, .12, .94, .18, .98, .41, 1.0, .70, .88, .89, .59, .88, .89, .0),
    (1.36, .13, .93, .20, 1.0, .43, 1.015, .72, .88, .915, .57, .89, .895, .0),
    (1.75, .17, .92, .25, .985, .45, 1.0, .72, .86, .905, .55, .89, .895, .0),
    (2.05, .23, .89, .31, .945, .48, .96, .71, .84, .89, .53, .90, .91, -.08),
    (2.20, .29, .85, .36, .90, .50, .915, .70, .80, .885, .51, .92, .935, -.18),
]
body, reference = build_body(S, crest=.18, shoulder=.12, tail=.7, nose=.2, rear="paint")
skin = bvh_of(reference)

cutters = arch_cutters()
cutters.append(prism("mouth", [(-.62, .20), (.62, .20), (.70, .27), (-.70, .27)], "y", -2.6, -1.98, "matte"))
cutters.append(prism("tail", [(-.70, .37), (.70, .37), (.75, .47), (.70, .57), (-.70, .57), (-.75, .47)], "y", 2.03, 2.6, "matte"))
parts = cut_body(body, reference, cutters)

# ---------------------------------------------------------------- glass from nose to tail, framed by one painted arc each side
C = [
    (-1.30, .54, .76, .52, .80, .42, .82, .24, .83, .835),
    (-0.95, .73, .77, .72, .86, .61, .93, .36, .965, .975),
    (-0.50, .80, .77, .79, .88, .655, 1.07, .39, 1.115, 1.13),
    (-0.02, .82, .78, .805, .89, .65, 1.15, .39, 1.195, 1.21),
    (0.46, .82, .80, .80, .895, .62, 1.165, .37, 1.21, 1.225),
    (0.94, .77, .81, .755, .90, .565, 1.11, .34, 1.155, 1.165),
    (1.40, .67, .82, .65, .90, .48, 1.015, .29, 1.05, 1.06),
    (1.80, .55, .82, .53, .885, .39, .935, .24, .955, .96),
    (2.02, .47, .82, .45, .87, .33, .90, .20, .91, .915),
]


def split_rail(r):
    """Adds a narrow band beside the rail, so the painted arc is slim and even."""
    y, bw, bz, tw, tz, rw, rz, ew, ez, cz = r
    k = .30
    return [Vector((bw, y, bz)), Vector((tw, y, tz)), Vector((rw, y, rz)), Vector((rw + (ew - rw) * k, y, rz + (ez - rz) * k + .004)), Vector((ew, y, ez)), Vector((0, y, cz))]


GLASS, PAINT, GLOSS = 0, 1, 2
canopy = loft("canopy", [split_rail(r) for r in C], ["glass", "paint", "gloss"],
              lambda i, j: GLOSS if j == 0 else PAINT if j == 2 or i > 6 else GLASS, lambda ia, ja, ib, jb: .7 if ja == jb and ja in (2, 3) else .3 if ja == jb == 1 else 0)
subsurf(canopy, 3)
parts.append(canopy)

# ---------------------------------------------------------------- lights: one thin line at each end
front = [(-.90, .500), (-.72, .535), (-.40, .545), (0, .545), (.40, .545), (.72, .535), (.90, .500)]
parts.append(project_strip("line_lens", skin, [(x, z + .016) for x, z in front], [(x, z - .022) for x, z in front], "y", 1, .003, "gloss", 60, 3))
parts.append(project_strip("line", skin, [(x, z + .004) for x, z in front], [(x, z - .006) for x, z in front], "y", 1, .009, "light_front", 60, 1))
for side in (1, -1):
    m = lambda line: [(x * side, z) for x, z in line]
    parts.append(project_strip("beam_lens", skin, m([(.68, .470), (.86, .450)]), m([(.70, .405), (.875, .390)]), "y", 1, .003, "gloss", 14, 4))
    for k in range(4):
        x = .705 + k * .042
        parts.append(project_strip("beam", skin, m([(x, .452 - k * .004), (x + .024, .450 - k * .004)]), m([(x, .424 - k * .004), (x + .024, .422 - k * .004)]), "y", 1, .009, "light_front", 3, 1))
rear = [(-.90, .690), (-.70, .765), (-.35, .790), (0, .795), (.35, .790), (.70, .765), (.90, .690)]
parts.append(project_strip("rear_lens", skin, [(x, z + .022) for x, z in rear], [(x, z - .028) for x, z in rear], "y", -1, .003, "gloss", 60, 3))
parts.append(project_strip("rear_line", skin, [(x, z + .006) for x, z in rear], [(x, z - .008) for x, z in rear], "y", -1, .010, "light_rear", 60, 1))

# ---------------------------------------------------------------- panel gaps: as few as possible
for side in (1, -1):
    parts.append(seam("door", skin, [(-.86, .74), (-.86, .40), (-.70, .22), (.40, .22), (.66, .46), (.62, .78)], "x", -side, closed=False))
    parts.append(seam("nose", skin, [(side * .62, -1.98), (side * .70, -1.60), (side * .70, -1.20)], "z", -1, closed=False))

# ---------------------------------------------------------------- aero
nose = [(x / 12 * .92, -2.225 + .45 * abs(x / 12) ** 2.2) for x in range(-12, 13)]
parts.append(bevel(prism("splitter", nose + [(.90, -1.70), (-.90, -1.70)], "z", .118, .136, "gloss"), .004, 1))
for side in (1, -1):
    parts.append(bevel(prism("skirt", [(side * .70, -.98), (side * .925, -.96), (side * .965, .60), (side * .975, .93), (side * .70, .95)], "z", .114, .150, "gloss"), .004, 1))
parts.append(prism("diffuser", [(1.62, .125), (2.17, .31), (2.18, .36), (1.62, .17)], "x", -.76, .76, "carbon"))
for x in (-.56, -.28, 0, .28, .56):
    parts.append(prism("fin", [(1.72, .125), (2.14, .225), (2.18, .33), (1.72, .16)], "x", x - .007, x + .007, "carbon"))
# Active spoiler: a slim blade standing just clear of the tail.
parts.append(build_wing(.70, 1.93, .985, .85, .05, "gloss"))
for x in (-.34, .34):
    parts.append(bevel(prism("stay", [(1.98, .88), (2.06, .88), (2.09, 1.0), (2.02, 1.0)], "x", x - .010, x + .010, "gloss"), .003, 1))
for side in (1, -1):
    # Camera stalks instead of mirrors.
    parts.append(bevel(prism("camera", [(-.72, .885), (-.60, .885), (-.585, .905), (-.60, .920), (-.72, .912)], "x", side * .93, side * 1.03, "gloss"), .006, 2))
    parts.append(bevel(prism("camera_arm", [(-.70, .84), (-.62, .84), (-.61, .895), (-.69, .895)], "x", side * .84, side * .95, "gloss"), .004, 1))

finish(parts, reference, opt, wheel="turbine")
