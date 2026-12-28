"""Shared modelling helpers for car build scripts (run inside Blender).

Blender axes: -Y is the front of the car, +X its left side, +Z up. The glTF exporter turns that into
the game's convention: +Z forward, +X left, +Y up.
"""
import math
import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

# Material names are the contract with src/vehicle/CarView.ts, which swaps in the real shaders.
MATERIALS = {
    "paint": ((0.55, 0.02, 0.03), 0.9, 0.25, 0),
    "glass": ((0.01, 0.012, 0.015), 0.2, 0.04, 0),
    "gloss": ((0.012, 0.012, 0.014), 0.1, 0.12, 0),
    "matte": ((0.012, 0.012, 0.013), 0.0, 0.75, 0),
    "carbon": ((0.03, 0.03, 0.033), 0.4, 0.35, 0),
    "rim": ((0.35, 0.35, 0.37), 1.0, 0.25, 0),
    "tyre": ((0.015, 0.015, 0.016), 0.0, 0.85, 0),
    "disc": ((0.3, 0.3, 0.31), 1.0, 0.35, 0),
    "caliper": ((0.9, 0.55, 0.02), 0.1, 0.35, 0),
    "chrome": ((0.6, 0.58, 0.55), 1.0, 0.18, 0),
    "light_front": ((0.9, 0.95, 1.0), 0.0, 0.3, 9),
    "light_rear": ((1.0, 0.03, 0.02), 0.0, 0.3, 7),
}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name, (color, metal, rough, emit) in MATERIALS.items():
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        b.inputs["Base Color"].default_value = (*color, 1)
        b.inputs["Metallic"].default_value = metal
        b.inputs["Roughness"].default_value = rough
        if name == "paint":
            b.inputs["Coat Weight"].default_value = 1
            b.inputs["Coat Roughness"].default_value = 0.03
        if emit:
            b.inputs["Emission Color"].default_value = (*color, 1)
            b.inputs["Emission Strength"].default_value = emit


def mat(name):
    return bpy.data.materials[name]


def new_object(name, verts, faces, materials, face_mats=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    for m in materials:
        me.materials.append(mat(m))
    for i, p in enumerate(me.polygons):
        p.use_smooth = smooth
        if face_mats:
            p.material_index = face_mats[i]
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    fix_normals(ob)
    return ob


def fix_normals(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()


def apply_all(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    ob.modifiers.clear()
    ob.data = me
    return ob


def subsurf(ob, levels, mirror=True):
    if mirror:
        m = ob.modifiers.new("mirror", "MIRROR")
        m.use_clip = True
        m.merge_threshold = 0.0005
    s = ob.modifiers.new("sub", "SUBSURF")
    s.levels = s.render_levels = levels
    return apply_all(ob)


def bevel(ob, width, segments=2, angle=35):
    b = ob.modifiers.new("bevel", "BEVEL")
    b.width, b.segments, b.limit_method, b.angle_limit = width, segments, "ANGLE", math.radians(angle)
    return apply_all(ob)


def loft(name, rings, materials, face_mat, crease=None, cap_front=None, cap_rear=None):
    """Half-body loft. `rings` is a list of equally long point lists, bottom centre to top centre."""
    n = len(rings[0])
    verts = [p for ring in rings for p in ring]
    faces, mats = [], []
    for i in range(len(rings) - 1):
        for j in range(n - 1):
            a = i * n + j
            faces.append((a, a + 1, a + n + 1, a + n))
            mats.append(face_mat(i, j))
    for cap, start in ((cap_front, 0), (cap_rear, (len(rings) - 1) * n)):
        if cap is not None:
            faces.append(tuple(range(start, start + n)))
            mats.append(cap)
    ob = new_object(name, verts, faces, materials, mats)
    if crease:
        attr = ob.data.attributes.new("crease_edge", "FLOAT", "EDGE")
        for e in ob.data.edges:
            a, b = sorted(e.vertices)
            attr.data[e.index].value = crease(a // n, a % n, b // n, b % n)
    return ob


def prism(name, polygon, axis, lo, hi, material, smooth=False):
    """Extrudes a 2D polygon along an axis. Polygon coordinates are the two remaining axes in order."""
    n = len(polygon)

    def at(p, d):
        return {"x": (d, p[0], p[1]), "y": (p[0], d, p[1]), "z": (p[0], p[1], d)}[axis]

    verts = [at(p, lo) for p in polygon] + [at(p, hi) for p in polygon]
    faces = [tuple(range(n)), tuple(range(n, 2 * n))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return new_object(name, verts, faces, [material], smooth=smooth)


def mirrored(polygon):
    return [(-x, y) for x, y in polygon]


def lathe(name, profile, segments, material, axis_x=0.0):
    """Spins (x, radius) pairs around the X axis."""
    verts, faces, n = [], [], len(profile)
    for s in range(segments):
        a = 2 * math.pi * s / segments
        verts += [(x + axis_x, r * math.cos(a), r * math.sin(a)) for x, r in profile]
    for s in range(segments):
        t = (s + 1) % segments
        faces += [(s * n + j, s * n + j + 1, t * n + j + 1, t * n + j) for j in range(n - 1)]
    return new_object(name, verts, faces, [material])


def cut(ob, cutters):
    for c in cutters:
        m = ob.modifiers.new("cut", "BOOLEAN")
        m.object, m.operation, m.solver = c, "DIFFERENCE", "EXACT"
        m.material_mode = "TRANSFER"
    apply_all(ob)
    for c in cutters:
        bpy.data.objects.remove(c)
    return ob


def bvh_of(*objects):
    verts, polys = [], []
    for ob in objects:
        base = len(verts)
        verts += [ob.matrix_world @ v.co for v in ob.data.vertices]
        polys += [tuple(base + i for i in p.vertices) for p in ob.data.polygons]
    return BVHTree.FromPolygons(verts, polys)


def project_strip(name, bvh, top, bottom, axis, direction, offset, material, steps=24, rows=1):
    """Lays a thin patch on the surface. `top`/`bottom` are polylines in the plane across `axis`."""
    ray = {"x": Vector((direction, 0, 0)), "y": Vector((0, direction, 0)), "z": Vector((0, 0, direction))}[axis]
    verts, ok = [], True

    def sample(line, t):
        u = t * (len(line) - 1)
        i = min(int(u), len(line) - 2)
        f = u - i
        return [line[i][k] + (line[i + 1][k] - line[i][k]) * f for k in (0, 1)]

    for r in range(rows + 1):
        for i in range(steps + 1):
            a, b = sample(top, i / steps), sample(bottom, i / steps)
            p = [a[k] + (b[k] - a[k]) * r / rows for k in (0, 1)]
            o = {"x": Vector((0, *p)), "y": Vector((p[0], 0, p[1])), "z": Vector((*p, 0))}[axis] - ray * 5
            hit, normal, _, _ = bvh.ray_cast(o, ray)
            if hit is None:
                ok, hit, normal = False, verts[-1] if verts else o + ray * 3, Vector((0, 0, 1))
            if normal.dot(ray) > 0:
                normal = -normal
            verts.append(hit + normal * offset)
    if not ok:
        print("WARN strip misses surface:", name)
    w = steps + 1
    faces = [(r * w + i, r * w + i + 1, (r + 1) * w + i + 1, (r + 1) * w + i) for r in range(rows) for i in range(steps)]
    ob = new_object(name, verts, faces, [material])
    # A patch is open geometry, so orient it explicitly: outwards, against the projection ray.
    if sum((p.normal.dot(ray) for p in ob.data.polygons)) > 0:
        ob.data.flip_normals()
    return ob


def tube(name, points, radius, material, sides=5, closed=False):
    n = len(points)
    verts, faces = [], []
    for i, p in enumerate(points):
        a = points[(i - 1) % n] if (closed or i > 0) else p
        b = points[(i + 1) % n] if (closed or i < n - 1) else p
        t = (b - a).normalized()
        side = t.cross(Vector((0.3, 0.2, 1))).normalized()
        up = side.cross(t)
        verts += [p + (side * math.cos(k * 2 * math.pi / sides) + up * math.sin(k * 2 * math.pi / sides)) * radius for k in range(sides)]
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        faces += [(i * sides + k, i * sides + (k + 1) % sides, j * sides + (k + 1) % sides, j * sides + k) for k in range(sides)]
    return new_object(name, verts, faces, [material])


def seam(name, bvh, outline, axis, direction, radius=0.0035, closed=True, step=0.03):
    """Panel gap: a dark hairline sunk into the surface along an outline."""
    pts, count = [], len(outline)
    ray = Vector((direction, 0, 0)) if axis == "x" else Vector((0, 0, direction))
    for i in range(count if closed else count - 1):
        a, b = Vector(outline[i]), Vector(outline[(i + 1) % count])
        k = max(1, int((b - a).length / step))
        for s in range(k):
            p = a.lerp(b, s / k)
            o = (Vector((0, p.x, p.y)) if axis == "x" else Vector((p.x, p.y, 0))) - ray * 5
            hit, _, _, _ = bvh.ray_cast(o, ray)
            if hit:
                pts.append(hit)
    return tube(name, pts, radius, "matte", closed=closed)


def join(name, objects):
    objects = [o for o in objects if o]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = objects[0].data.name = name
    return objects[0]


def smooth_by_angle(ob, degrees):
    ob.data.set_sharp_from_angle(angle=math.radians(degrees))


def split_material(ob, material, name):
    """Moves every face not using `material` into its own object, so both keep clean normals."""
    idx = ob.data.materials.find(material)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    rest = bm.copy()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index != idx], context="FACES")
    bmesh.ops.delete(rest, geom=[f for f in rest.faces if f.material_index == idx], context="FACES")
    me = bpy.data.meshes.new(name)
    rest.to_mesh(me)
    for m in ob.data.materials:
        me.materials.append(m)
    bm.to_mesh(ob.data)
    bm.free(); rest.free()
    other = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(other)
    return other


def copy_normals(ob, source):
    """Booleans disturb shading; restore the uncut surface's normals so reflections stay liquid."""
    bvh = bvh_of(source)
    src = source.data
    vn = [v.normal.copy() for v in src.vertices]
    loops = []
    for loop in ob.data.loops:
        p = ob.data.vertices[loop.vertex_index].co
        _, _, idx, _ = bvh.find_nearest(p)
        ids = src.polygons[idx].vertices
        w = [1 / max((src.vertices[i].co - p).length, 1e-5) ** 2 for i in ids]
        n = Vector()
        for i, k in zip(ids, w):
            n += vn[i] * k
        loops.append(n.normalized())
    ob.data.normals_split_custom_set(loops)


def bake_ao(objects, rays=40, distance=0.7, floor=0.0, mirrors=()):
    """Vertex-colour ambient occlusion, including the ground, so parts sit together under any light.

    `mirrors` pairs (copy, original) objects with identical vertex order, which reuse the bake.
    """
    copies = dict(mirrors)
    bvh = bvh_of(*objects)
    dirs = []
    for i in range(rays):
        z = 1 - (i + 0.5) / rays
        a = i * 2.399963
        r = math.sqrt(1 - z * z)
        dirs.append(Vector((r * math.cos(a), r * math.sin(a), z)))
    for ob in [o for o in objects if o not in copies]:
        me = ob.data
        attr = me.color_attributes.new("ao", "BYTE_COLOR", "POINT")
        rot = ob.matrix_world.to_3x3()
        # Anything centred on the car is symmetric: bake its left side and look the right side up.
        half = abs(ob.matrix_world.translation.x) < 1e-6
        tree = KDTree(len(me.vertices)) if half else None
        later = []
        for v in me.vertices:
            if half:
                if v.co.x < -1e-4:
                    later.append(v)
                    continue
                tree.insert(v.co, v.index)
            n = (rot @ v.normal).normalized()
            basis = n.to_track_quat("Z", "Y")
            o = ob.matrix_world @ v.co + n * 0.006
            occ = 0.0
            for d in dirs:
                w = basis @ d
                _, _, _, dist = bvh.ray_cast(o, w, distance)
                if dist is not None:
                    occ += 1 - dist / distance * 0.5
                elif w.z < -0.02 and (o.z - floor) / -w.z < distance:
                    occ += 0.55
            k = max(0.0, 1 - occ / rays) ** 0.85
            attr.data[v.index].color = (k, k, k, 1)
        if half:
            tree.balance()
            for v in later:
                _, i, _ = tree.find((-v.co.x, v.co.y, v.co.z))
                attr.data[v.index].color = attr.data[i].color
        me.color_attributes.active_color = attr
    for ob, original in copies.items():
        me, src = ob.data, original.data.color_attributes["ao"]
        assert len(me.vertices) == len(original.data.vertices), "mirrored parts must match"
        attr = me.color_attributes.new("ao", "BYTE_COLOR", "POINT")
        for i in range(len(me.vertices)):
            attr.data[i].color = src.data[i].color
        me.color_attributes.active_color = attr


def export(path, roots):
    bpy.ops.object.select_all(action="DESELECT")
    for r in roots:
        r.select_set(True)
        for c in r.children_recursive:
            c.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
        export_texcoords=False, export_normals=True, export_materials="EXPORT",
        export_vertex_color="ACTIVE", export_animations=False)


def render_views(out, views, size=(1100, 620)):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE" if "BLENDER_EEVEE" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.view_settings.view_transform = "AgX"
    w = bpy.data.worlds.new("w"); scene.world = w; w.use_nodes = True
    nt = w.node_tree
    tex, ramp, bg = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeValToRGB"), next(n for n in nt.nodes if n.type == "BACKGROUND")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex.outputs["Generated"], sep.inputs[0]); nt.links.new(sep.outputs["Z"], ramp.inputs[0]); nt.links.new(ramp.outputs[0], bg.inputs[0])
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.03, 0.03, 0.035, 1)
    e[1].position, e[1].color = 1.0, (0.35, 0.45, 0.65, 1)
    for pos, col in ((0.49, (0.05, 0.05, 0.055, 1)), (0.51, (1.0, 0.72, 0.5, 1)), (0.62, (0.75, 0.75, 0.85, 1))):
        x = e.new(pos); x.color = col
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); scene.collection.objects.link(sun)
    sun.data.energy = 3.0; sun.data.color = (1, 0.82, 0.65); sun.rotation_euler = (math.radians(58), 0, math.radians(35))
    bpy.ops.mesh.primitive_plane_add(size=60)
    floor = bpy.context.object
    fm = bpy.data.materials.new("floor"); fm.use_nodes = True
    b = next(n for n in fm.node_tree.nodes if n.type == "BSDF_PRINCIPLED"); b.inputs["Base Color"].default_value = (0.09, 0.09, 0.1, 1); b.inputs["Roughness"].default_value = 0.6
    floor.data.materials.append(fm)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam); scene.camera = cam
    for name, pos, target, lens in views:
        cam.location = pos
        cam.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = lens
        scene.render.filepath = f"{out}/{name}.png"
        bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------- whole-car helpers
AXLE_F, AXLE_R, WHEEL_R = -1.36, 1.36, 0.35


def options():
    import sys
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    return {args[i]: args[i + 1] for i in range(0, len(args) - 1, 2)}


def body_ring(s):
    """One cross-section: y, floor | sill w,z | waist w,z | shoulder w,z | crest w,z | inner w,z | centre z | sweep."""
    y, zb, *p, zc, sweep = s
    pts = [(0, zb), (p[0] * .62, zb)] + [(p[k], p[k + 1]) for k in range(0, 10, 2)] + [(0, zc)]
    half = max(p[0:10:2])
    return [Vector((x, y + sweep * (x / half) ** 2.2, z)) for x, z in pts]


def build_body(sections, sill=.75, crest=.42, shoulder=.30, tail=.85, nose=.45, rear="matte"):
    """Lofts and smooths the lower body; `rear` is the material of the flat tail. Returns it with an uncut copy for normals and projections."""
    def crease(ia, ja, ib, jb):
        if ja == jb:
            return {2: sill, 5: crest, 4: shoulder}.get(ja, 0)
        if ia == ib and ia == len(sections) - 1: return tail
        if ia == ib and ia == 0: return nose
        return 0

    body = loft("body", [body_ring(s) for s in sections], ["paint", "matte"], lambda i, j: 1 if j == 0 else 0, crease, cap_front=0, cap_rear=0 if rear == "paint" else 1)
    subsurf(body, 3)
    reference = body.copy(); reference.data = body.data.copy(); bpy.context.collection.objects.link(reference)
    return body, reference


def on_skin(bvh, x, z, direction=1, lift=0.0):
    """The point where a ray along the car (1: from the front, -1: from behind) meets the surface."""
    hit = bvh.ray_cast(Vector((x, -5 * direction, z)), Vector((0, direction, 0)))[0]
    return Vector((x, hit.y - lift * direction, z))


def arch_cutters(inner=.67):
    out = []
    for y in (AXLE_F, AXLE_R):
        r = .402 if y < 0 else .41
        circle = [(y + r * math.cos(a * math.pi / 36), WHEEL_R + r * math.sin(a * math.pi / 36)) for a in range(72)]
        for side in (1, -1):
            out.append(prism("arch", circle, "x", inner * side, 1.3 * side, "matte"))
    return out


def cut_body(body, reference, cutters):
    """Cuts openings, keeping the painted skin's reflections clean. Returns the parts."""
    cut(body, cutters)
    dark = split_material(body, "paint", "body_dark")
    copy_normals(body, reference)
    smooth_by_angle(dark, 30)
    return [body, dark]


def build_canopy(sections, materials, face_mat, crease=lambda ia, ja, ib, jb: .55 if ja == jb == 2 else .35 if ja == jb == 1 else 0):
    """y | base w,z | belt w,z | rail w,z | roof edge w,z | centre z"""
    rings = [[Vector((r[k], r[0], r[k + 1])) for k in (1, 3, 5, 7)] + [Vector((0, r[0], r[9]))] for r in sections]
    return subsurf(loft("canopy", rings, materials, face_mat, crease), 3)


def build_mirror(side, x, y, z, base_z, material="paint"):
    """A wedge-shaped pod: blunt glass face at the back, tapering forwards and outwards."""
    pod = [(-.075, -.012), (-.02, -.030), (.045, -.032), (.050, .030), (-.01, .034), (-.07, .010)]
    shell = [[Vector((side * (x + dx), y + sweep + py * k, z + lift + pz * k)) for py, pz in pod]
             for dx, k, sweep, lift in ((0, .78, 0, 0), (.05, 1, .004, .004), (.13, .96, .016, .010), (.17, .62, .034, .014))]
    c = len(pod)
    mirror = new_object("mirror", [p for ring in shell for p in ring],
                        [(i * c + j, i * c + (j + 1) % c, (i + 1) * c + (j + 1) % c, (i + 1) * c + j) for i in range(3) for j in range(c)]
                        + [tuple(range(c)), tuple(range(3 * c, 4 * c))], [material])
    arm = bevel(prism("mirror_arm", [(y - .06, base_z), (y + .03, base_z), (y + .015, z - .01), (y - .025, z - .01)], "x", side * x, side * (x + .017), "gloss"), .003, 1)
    return [subsurf(mirror, 2, mirror=False), arm]


def build_exhaust(x, y, z, scale=1.0):
    pipe = lathe("exhaust", [(0, .034 * scale), (0, .047 * scale), (.17, .047 * scale), (.17, .040 * scale), (.02, .038 * scale)], 20, "chrome")
    pipe.rotation_euler = (0, 0, math.pi / 2); pipe.location = (x, y, z)
    return pipe


def build_wing(span, y, z, chord=1.0, droop=.055, material="carbon", steps=28):
    """A cambered aerofoil that droops and tapers towards its tips."""
    rings, foil = [], [(0, 0), (.04, .022), (.13, .030), (.24, .016), (.30, .002), (.24, .004), (.13, .008), (.04, -.006)]
    for i in range(steps + 1):
        t = i / steps * 2 - 1
        drop, back = droop * abs(t) ** 3, -droop * .9 * t * t
        rings.append([Vector((t * span, y + back + u * chord * (1 - .18 * t * t), z - drop + v * chord + u * chord * .16)) for u, v in foil])
    n = len(foil)
    wing = new_object("wing", [p for r in rings for p in r],
                      [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(steps) for j in range(n)]
                      + [tuple(range(n)), tuple(range(steps * n, (steps + 1) * n))], [material])
    smooth_by_angle(wing, 50)
    return wing


# Wheel designs. forks: rim-end angles of each spoke's blades; widths and depth in metres.
WHEELS = {
    "split": dict(spokes=9, forks=(-.150, .150), widths=(.015, .0125, .0115)),
    "classic": dict(spokes=10, forks=(0,), widths=(.024, .017, .021), lip=.034),
    "race": dict(spokes=5, forks=(-.26, .26), widths=(.026, .020, .017), centre_lock=True),
    "turbine": dict(spokes=15, forks=(.42,), widths=(.016, .026, .034), cover=True),
}


def build_wheel(width, style="split"):
    """Centred on the origin with its outer face towards +X."""
    w = WHEELS[style]
    h, out = width / 2, []
    out.append(lathe("tyre", [(-h + .012, .245), (-h, .27), (-h + .004, .315), (-h + .028, .342), (-h + .05, .35), (-.045, .35), (-.042, .343), (-.034, .343), (-.031, .35),
                              (.031, .35), (.034, .343), (.042, .343), (.045, .35), (h - .05, .35), (h - .028, .342), (h - .004, .315), (h, .27), (h - .012, .245)], 56, "tyre"))
    smooth_by_angle(out[-1], 40)
    out.append(lathe("barrel", [(-h + .012, .245), (-h + .02, .232), (h - .035, .226), (h - .012, .238), (h - .003, .252), (h - .010, .256)], 56, "rim"))
    face = h - .03 - w.get("lip", 0)
    if w.get("lip"):  # a polished outer dish, with the spokes set back
        out.append(lathe("lip", [(face - .006, .222), (h - .020, .230), (h - .008, .240)], 56, "chrome"))
    if w.get("cover"):  # closed face behind the blades
        out.append(lathe("cover", [(face - .030, .236), (face - .026, .15), (face - .030, .05)], 48, "gloss"))
    for k in range(w["spokes"]):
        a = 2 * math.pi * k / w["spokes"]
        for split in w["forks"]:
            # Each spoke is a tapered blade, optionally forking or sweeping towards the rim.
            r0, r1 = .045, .236
            sign = (split > 0) - (split < 0)
            lean = split if w.get("cover") else sign * .05
            pts = []
            for r, ang, wd, x in ((r0, a + (0 if w.get("cover") else sign * .05), w["widths"][0], face - .040), (.13, a + (lean * .45 if w.get("cover") else sign * .062), w["widths"][1], face - .020), (r1, a + split, w["widths"][2], face - .004)):
                c, s_ = math.cos(ang), math.sin(ang)
                pts.append([Vector((x, r * c - wd * s_, r * s_ + wd * c)), Vector((x, r * c + wd * s_, r * s_ - wd * c)),
                            Vector((x - .030, r * c + wd * 1.3 * s_, r * s_ - wd * 1.3 * c)), Vector((x - .030, r * c - wd * 1.3 * s_, r * s_ + wd * 1.3 * c))])
            verts = [p for ring in pts for p in ring]
            faces = [(i * 4 + j, i * 4 + (j + 1) % 4, (i + 1) * 4 + (j + 1) % 4, (i + 1) * 4 + j) for i in range(2) for j in range(4)] + [(0, 1, 2, 3), (8, 9, 10, 11)]
            out.append(bevel(new_object("spoke", verts, faces, ["rim"]), .002, 1, 50))
    out.append(lathe("hub", [(face - .07, .062), (face - .038, .060), (face - .026, .048), (face - .022, .030), (face - .010, .028), (face - .008, .001)], 24, "rim"))
    nut = [(face - .012, .034), (face + .012, .030), (face + .014, .018), (face + .002, .001)] if w.get("centre_lock") else [(face - .012, .017), (face - .002, .015), (face, .001)]
    out.append(lathe("nut", nut, 6, "caliper" if w.get("centre_lock") else "gloss"))
    disc_x = face - .10 + w.get("lip", 0)
    if w.get("lip"): disc_x -= .02
    out.append(lathe("disc", [(disc_x - .014, .09), (disc_x - .014, .190), (disc_x + .014, .190), (disc_x + .014, .09), (disc_x + .004, .085), (disc_x + .004, .02)], 48, "disc"))
    smooth_by_angle(out[-1], 30)
    return join("wheel", out), disc_x


def build_caliper(disc_x, angle):
    pts = [(math.cos(angle + t) * r, math.sin(angle + t) * r) for r, ts in ((.208, (-.42, -.2, 0, .2, .42)), (.118, (.36, .18, 0, -.18, -.36))) for t in ts]
    return bevel(prism("caliper", pts, "x", disc_x - .036, disc_x + .036, "caliper"), .006, 2)


def finish(parts, reference, opt, wheel="split"):
    """Joins the body, adds wheels in the hierarchy the game expects, then exports or renders."""
    import os
    from mathutils import Matrix
    car = bpy.data.objects.new("car", None); bpy.context.collection.objects.link(car)
    bpy.data.objects.remove(reference)
    body = join("body", parts)
    body.parent = car
    objects = [body]
    for tag, side, y, width in (("FL", 1, AXLE_F, .255), ("FR", -1, AXLE_F, .255), ("RL", 1, AXLE_R, .315), ("RR", -1, AXLE_R, .315)):
        hub = bpy.data.objects.new(f"hub_{tag}", None); bpy.context.collection.objects.link(hub)
        hub.location = (side * (.83 if y < 0 else .82), y, WHEEL_R); hub.parent = car
        w, disc_x = build_wheel(width, wheel)
        caliper = build_caliper(disc_x, math.radians(20 if y < 0 else 160))
        if side < 0:
            for o in (w, caliper):
                o.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
                o.data.flip_normals()
        w.name, caliper.name = f"wheel_{tag}", f"caliper_{tag}"
        w.parent = caliper.parent = hub
        objects += [w, caliper]
    bpy.context.view_layer.update()
    if "--export" in opt:
        # objects: body, then wheel and caliper for FL, FR, RL, RR. The car is symmetric.
        bake_ao(objects, mirrors=[(objects[3], objects[1]), (objects[4], objects[2]), (objects[7], objects[5]), (objects[8], objects[6])])
        os.makedirs(os.path.dirname(opt["--export"]), exist_ok=True)
        export(opt["--export"], [car])
    count = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
    print("TRIS body", count(body), "wheel", count(objects[1]), "total", sum(count(o) for o in objects))
    if "--render" in opt:
        views = [("front34", (-3.9, -5.0, 1.55), (0.05, -.15, .50), 50), ("rear34", (3.4, 5.3, 1.75), (0, .2, .52), 50),
                 ("side", (-8.5, 0, .95), (0, 0, .55), 62), ("chase", (0, 7.0, 2.4), (0, 0, .75), 42)]
        only = opt.get("--views")
        render_views(opt["--render"], [v for v in views if not only or v[0] in only.split(",")])
