"""Сборка террариума «Тихая банка» и экспорт в models/terrarium.glb.

Из терминала:  blender --background --python models/build_terrarium.py
Из Blender:    вкладка Scripting -> открыть файл -> Run Script

ВНИМАНИЕ: скрипт удаляет все объекты текущей сцены.

Координаты Blender: Z вверх, «перед» банки смотрит в -Y (в three.js это +Z).
"""
import json
import math
import os
import random

import bpy
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

try:
    HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    HERE = os.path.join(os.getcwd(), "models")
OUT = os.path.join(HERE, "terrarium.glb")

BUILT = {}  # имя объекта -> (Mesh, материалы, объект): нужно шагу оптимизации

INNER_R = 0.925  # радиус содержимого, чуть меньше внутренней стенки стекла
TAU = math.tau


# ---------- общие помощники ----------

def rgb(hex_color):
    """'#rrggbb' (sRGB) -> линейный Vector."""
    c = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return Vector([x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c])


def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def fbm(p, octaves=4):
    return noise.fractal(Vector(p), 1.0, 2.0, octaves)


def terrain(x, y):
    """Высота поверхности песка."""
    h = 0.50 + 0.035 * fbm((x * 1.7, y * 1.7, 3.1), 3)
    h += 0.16 * math.exp(-((x + 0.45) ** 2 + (y - 0.10) ** 2) / 0.14)  # холм под грибами
    h += 0.10 * math.exp(-((x - 0.10) ** 2 + (y - 0.15) ** 2) / 0.16)  # холм под кустом
    h += 0.008 * math.sin((x * 0.5 + y) * 26 + 2 * fbm((x * 2, y * 2, 0), 2)) * smooth(0.0, -0.35, y)  # рябь
    return h


class Mesh:
    """Накопитель геометрии: вершины, цвет, UV, материалы граней.

    part и w записываются в каждую новую вершину и уходят в GLB вторым UV-слоем «Part»:
    part = номер детали, w = вес (насколько вершину качает ветер, двигает лапка и т. п.).
    """

    def __init__(self):
        self.v, self.c, self.uv, self.n, self.f, self.m, self.p = [], [], [], [], [], [], []
        self.part, self.w = 0, 0.0

    def add(self, co, color, uv=(0, 0), normal=None):
        self.v.append(Vector(co))
        self.c.append(color)
        self.uv.append(uv)
        self.n.append(normal)
        self.p.append((self.part, self.w))
        return len(self.v) - 1

    def face(self, ids, mat=0):
        self.f.append(tuple(ids))
        self.m.append(mat)

    def grid(self, rows, cols, fn, mat=0, wrap=False, flip=False):
        """fn(i, j) -> (co, color[, uv])."""
        start = len(self.v)
        for i in range(rows):
            for j in range(cols):
                self.add(*fn(i, j))
        for i in range(rows - 1):
            for j in range(cols if wrap else cols - 1):
                k = (j + 1) % cols
                q = [start + i * cols + j, start + i * cols + k,
                     start + (i + 1) * cols + k, start + (i + 1) * cols + j]
                self.face(q[::-1] if flip else q, mat)

    def lathe(self, profile, segs, color, mat=0, offset=lambda z: Vector((0, 0, 0))):
        """profile: [(r, z)] снизу вверх для внешней поверхности."""
        def fn(i, j):
            r, z = profile[i]
            a = TAU * j / segs
            co = Vector((r * math.cos(a), r * math.sin(a), z)) + offset(z)
            return co, color(i, r, z, a) if callable(color) else color
        self.grid(len(profile), segs, fn, mat, wrap=True)

    def tube(self, pts, radii, color, segs=6, mat=0, weights=None):
        pts = [Vector(p) for p in pts]
        ref = Vector((0.31, 0.95, 0.05)).normalized()
        frames = []
        for i in range(len(pts)):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            s = d.cross(ref)
            if s.length < 0.1:
                s = d.cross(Vector((1, 0, 0)))
            s.normalize()
            frames.append((s, d.cross(s)))

        def fn(i, j):
            a = TAU * j / segs
            self.w = weights[i] if weights else self.w
            s, t = frames[i]
            return pts[i] + (s * math.cos(a) + t * math.sin(a)) * radii[i], color
        first = len(self.v)
        self.grid(len(pts), segs, fn, mat, wrap=True)
        last = len(self.v) - segs
        self.face([first + j for j in range(segs)][::-1], mat)
        self.face([last + j for j in range(segs)], mat)

    def build(self, name, materials, location=(0, 0, 0), smooth_shade=True, colors=True):
        """Вершины заданы в локальных координатах, pivot = (0, 0, 0)."""
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        for mat in materials:
            me.materials.append(mat)
        me.polygons.foreach_set("material_index", self.m)
        me.polygons.foreach_set("use_smooth", [smooth_shade] * len(self.f))
        if colors:
            col = me.color_attributes.new("Col", "BYTE_COLOR", "POINT")
            col.data.foreach_set("color", [x for c in self.c for x in (c[0], c[1], c[2], 1.0)])
        if any(u != (0, 0) for u in self.uv):  # UV нужны только материалам с картой зерна
            uv = me.uv_layers.new(name="UVMap")
            uv.data.foreach_set("uv", [x for lp in me.loops for x in self.uv[lp.vertex_index]])
        me.validate()
        me.update()
        if self.n and self.n[0] is not None:
            me.normals_split_custom_set_from_vertices(self.n)
        if any(p != (0, 0.0) for p in self.p):
            part = me.uv_layers.new(name="Part")
            part.data.foreach_set("uv", [x for lp in me.loops for x in self.p[lp.vertex_index]])
        ob = bpy.data.objects.new(name, me)
        ob.location = location
        bpy.context.scene.collection.objects.link(ob)
        BUILT[name] = (self, materials, ob)
        return ob


def remove(prefixes):
    """Удаляет объекты этапа, чтобы его можно было запускать повторно."""
    for ob in list(bpy.data.objects):
        if ob.name.startswith(tuple(prefixes)):
            bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)


# ---------- материалы ----------

def grain_image():
    """Бесшовная карта нормалей с мелким зерном."""
    img = bpy.data.images.get("grain_normal")
    if img:
        return img
    size = 512
    rng = np.random.default_rng(7)
    f = np.fft.fft2(rng.standard_normal((size, size)))
    k = np.hypot(*np.meshgrid(np.fft.fftfreq(size), np.fft.fftfreq(size)))
    h = np.real(np.fft.ifft2(f * np.exp(-(k / 0.13) ** 2)))
    h /= h.std()
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.45
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.45
    n = np.dstack([-dx, -dy, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    px = np.ones((size, size, 4), np.float32)
    px[..., :3] = n * 0.5 + 0.5
    img = bpy.data.images.new("grain_normal", size, size)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img


def material(name, roughness=0.8, metallic=0.0, color=None, alpha=1.0, grain=0.0, coat=0.0, two_sided=False):
    """color=None -> цвет берётся из вершин (атрибут Col)."""
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    p = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    p.inputs["Roughness"].default_value = roughness
    p.inputs["Metallic"].default_value = metallic
    p.inputs["Alpha"].default_value = alpha
    p.inputs["Coat Weight"].default_value = coat
    if color:
        p.inputs["Base Color"].default_value = (*rgb(color), 1)
    else:
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Col"
        nt.links.new(vc.outputs["Color"], p.inputs["Base Color"])
    if grain:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = grain_image()
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = grain
        nt.links.new(tex.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], p.inputs["Normal"])
    mat.use_backface_culling = not two_sided
    if alpha < 1:
        mat.surface_render_method = "BLENDED"
    return mat


# ---------- этап 0: сцена ----------

def stage_clean():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    sc = bpy.context.scene
    # Свет и камера нужны только для превью, в GLB они не попадают.
    sun = bpy.data.objects.new("Preview_Sun", bpy.data.lights.new("Preview_Sun", "SUN"))
    sun.data.energy = 3.5
    sun.data.angle = 0.1
    sun.rotation_euler = (math.radians(48), math.radians(12), math.radians(35))
    cam = bpy.data.objects.new("Preview_Camera", bpy.data.cameras.new("Preview_Camera"))
    cam.location = (0, -9.4, 3.2)
    cam.rotation_euler = (Vector((0, 0, 1.3)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    for ob in (sun, cam):
        sc.collection.objects.link(ob)
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 1000, 1000
    world = sc.world or bpy.data.worlds.new("World")
    sc.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.62, 0.74, 0.76, 1)
    bg.inputs["Strength"].default_value = 0.7


# ---------- этап 1: банка ----------

def stage_jar():
    remove(["Jar_"])
    glass = material("Glass", roughness=0.04, color="#dff0ea", alpha=0.07, two_sided=True)
    outer = [(0.0, 0.0), (0.86, 0.0), (0.93, 0.015), (0.975, 0.05), (1.0, 0.11), (1.0, 0.6), (1.0, 1.2),
             (1.0, 1.85), (0.985, 1.97), (0.94, 2.08), (0.86, 2.17), (0.77, 2.235), (0.715, 2.29),
             (0.70, 2.35), (0.70, 2.42), (0.735, 2.44), (0.75, 2.47), (0.745, 2.505), (0.72, 2.525)]
    inner = [(0.68, 2.525), (0.655, 2.50), (0.65, 2.35), (0.665, 2.28), (0.73, 2.20), (0.82, 2.13),
             (0.895, 2.045), (0.935, 1.95), (0.95, 1.84), (0.95, 1.2), (0.95, 0.6), (0.95, 0.13),
             (0.92, 0.08), (0.85, 0.06), (0.0, 0.06)]
    prof = outer + inner
    for _ in range(1):  # срезаем углы профиля (Чайкин), чтобы плечи банки были плавными
        cut = [prof[0]]
        for (r0, z0), (r1, z1) in zip(prof, prof[1:]):
            cut += [(r0 * .75 + r1 * .25, z0 * .75 + z1 * .25), (r0 * .25 + r1 * .75, z0 * .25 + z1 * .75)]
        prof = cut + [prof[-1]]
    m = Mesh()
    m.lathe(prof, 96, Vector((1, 1, 1)))
    jar = m.build("Jar_Glass", [glass], colors=False)  # pivot: центр дна
    jar.visible_shadow = False  # только для превью: стекло не затеняет содержимое

    cork = material("Cork", roughness=0.9, grain=0.7)
    a, b, dark = rgb("#c39a6b"), rgb("#a87b4e"), rgb("#6d4a2c")
    m = Mesh()
    disc = [0.60 * k / 14 for k in range(15)]  # плотные кольца на торцах, чтобы цвет не тянулся
    wall = [(0.625, 0.02)] + [(0.627 + 0.038 * k / 12, 0.04 + 0.32 * k / 12) for k in range(13)] + [(0.65, 0.385)]
    prof = [(r, 0.0) for r in disc] + wall + [(r, 0.397) for r in reversed(disc)]

    def fn(i, j):
        r, z = prof[i]
        ang = TAU * j / 72
        co = Vector((r * math.cos(ang), r * math.sin(ang), z))
        t = fbm(co * 5, 3)
        c = a.lerp(b, smooth(-0.5, 0.6, t))
        if noise.noise(co * 17) > 0.33:
            c = dark
        return co, c, ((ang * 0.65, z) if 15 <= i < 30 else (co.x, co.y))
    m.grid(len(prof), 72, fn, wrap=True)
    m.build("Jar_Cork", [cork], (0, 0, 2.36))  # pivot: низ пробки


# ---------- этап 2: песок и камни ----------

STONES = [  # x, y, размеры, seed, поворот
    (0.02, 0.53, (0.33, 0.25, 0.30), 1, 0.3), (0.42, -0.50, (0.17, 0.13, 0.12), 2, 0.8),
    (0.58, -0.34, (0.10, 0.09, 0.08), 3, 0.1), (-0.40, -0.58, (0.12, 0.10, 0.09), 4, 1.9),
    (0.24, -0.62, (0.07, 0.06, 0.045), 5, 0.5), (0.36, 0.60, (0.12, 0.10, 0.10), 6, 2.4),
    (-0.22, -0.68, (0.055, 0.05, 0.04), 7, 0.2),
]

MOSSES = [  # x, y, радиус, высота, число травинок
    (0.58, 0.02, 0.33, 0.17, 5200), (-0.60, -0.28, 0.23, 0.10, 2600), (-0.30, 0.52, 0.21, 0.09, 2200),
    (0.55, 0.43, 0.19, 0.10, 1900), (0.08, 0.08, 0.27, 0.07, 2600),
]


def contact_shade(x, y):
    """Мягкое затенение песка у оснований: видно и там, где тени выключены (телефон)."""
    shade = 1.0
    for cx, cy, r in [(s[0], s[1], s[2][0] * 0.85) for s in STONES] + [(m[0], m[1], m[2] * 0.95) for m in MOSSES]:
        d = math.hypot(x - cx, y - cy)
        shade = min(shade, 1 - 0.42 * (1 - smooth(r, r + 0.09, d)))
    return shade


LAYERS = [  # (верхняя граница z, цвет): слои грунта сквозь стекло
    (0.145, "#4b4a45"), (0.225, "#8c5f3c"), (0.265, "#e3c99a"), (0.345, "#b9824a"),
    (0.39, "#f0dcb4"), (0.455, "#cf9f63"), (9.0, "#e6cb98"),
]


def layer_color(ang, z):
    wave = 0.022 * fbm((math.cos(ang) * 1.6, math.sin(ang) * 1.6, 5.0), 3)
    for i, (top, c) in enumerate(LAYERS):
        if z < top + wave * (1 + 0.35 * i):
            return rgb(c)
    return rgb(LAYERS[-1][1])


def stage_ground():
    remove(["Sand", "Stone_"])
    rnd = random.Random(3)
    sand = material("Sand", roughness=0.95, grain=0.9)
    segs, top_rings, side_rings = 160, 44, 44
    m = Mesh()

    def side(i, j):
        ang = TAU * j / segs
        x, y = INNER_R * math.cos(ang), INNER_R * math.sin(ang)
        z = 0.075 + (terrain(x, y) - 0.075) * i / (side_rings - 1)
        r = INNER_R - (0.05 if i == 0 else 0.0)
        c = layer_color(ang, z) * rnd.uniform(0.86, 1.08)
        # UV бока: вокруг банки 2 повтора, по высоте 0..0.7 м. Слои с рельефом сайт рисует сам (js/materials.js)
        return (r * math.cos(ang), r * math.sin(ang), z), c, (ang / TAU * 2, z / 0.7)
    m.grid(side_rings, segs + 1, side, 1)

    light, warm = rgb("#ecd3a2"), rgb("#cfa468")

    def top(i, j):
        r = INNER_R * i / (top_rings - 1)
        ang = TAU * j / segs
        x, y = r * math.cos(ang), r * math.sin(ang)
        c = light.lerp(warm, smooth(-0.35, 0.6, fbm((x * 3, y * 3, 9), 4))) * rnd.uniform(0.9, 1.06) * contact_shade(x, y)
        return (x, y, terrain(x, y)), c, (x * 1.8, y * 1.8)
    m.grid(top_rings, segs, top, wrap=True, flip=True)
    m.build("Sand", [sand, material("Sand_Side", roughness=0.95)])  # pivot: центр дна банки

    stone = material("Stone", roughness=0.85, grain=0.55)
    grey, pale, moss = rgb("#77797a"), rgb("#b9b6ab"), rgb("#7d8a4c")
    for n, (x, y, s, seed, rot) in enumerate(STONES, 1):
        big = n == 1
        rows, cols = (56, 96) if big else (24, 40)
        m = Mesh()
        planes = [(Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized(), rnd.uniform(0.74, 0.98)) for _ in range(18)]
        planes.append((Vector((0.08, 0.12, 1)).normalized(), 0.74))  # ровная площадка сверху

        def fn(i, j):
            th, ph = math.pi * i / (rows - 1), TAU * j / cols
            d = Vector((math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), -math.cos(th)))
            q = d * 1.1 + Vector((seed * 7.3, 0, 0))
            # пересечение случайных плоскостей даёт сколы, шум слегка их ломает
            k = min([1.12] + [dist / d.dot(p) for p, dist in planes if d.dot(p) > 0.05])
            k += 0.015 * fbm(q * 5, 3)
            co = Vector((d.x * s[0], d.y * s[1], d.z * s[2])) * k
            co = Matrix.Rotation(rot, 3, "Z") @ co
            co.z += s[2] * 0.55  # pivot на уровне грунта, камень утоплен
            t = fbm(co * 9 + Vector((seed, 0, 0)), 4)
            c = grey.lerp(pale, smooth(-0.5, 0.5, t))
            if big or n == 2:
                c = c.lerp(moss, 0.7 * smooth(0.12, 0.45, fbm(co * 6 + Vector((0, seed, 4)), 3)) * smooth(0.0, 0.8, d.z))
            return co, c, ((co.x + co.z * 0.7) * 2, (co.y + co.z * 0.7) * 2)
        m.grid(rows, cols, fn, wrap=True)
        m.build(f"Stone_{n:02d}", [stone], (x, y, terrain(x, y)))


# ---------- этап 3: мох и куст ----------

def stage_plants():
    remove(["Moss_", "Bush"])
    rnd = random.Random(11)
    moss = material("Moss", roughness=0.95, two_sided=True)
    lo, mid, hi = rgb("#2f4a1c"), rgb("#5f8a2c"), rgb("#a9c94f")
    for n, (cx, cy, rad, height, blades) in enumerate(MOSSES, 1):
        base = terrain(cx, cy)

        def surf(d, a):
            edge = rad * (1 + 0.22 * noise.noise(Vector((math.cos(a) * 1.4, math.sin(a) * 1.4, n * 5.0))))
            x, y = cx + d * edge * math.cos(a), cy + d * edge * math.sin(a)
            r = math.hypot(x, y)
            if r > INNER_R - 0.015:
                x, y = x * (INNER_R - 0.015) / r, y * (INNER_R - 0.015) / r
            dome = max(0.0, 1 - d * d) ** 0.55
            lump = 0.72 + 0.55 * abs(noise.noise(Vector((x * 8, y * 8, n)))) * 2 * 0.6
            return Vector((x - cx, y - cy, terrain(x, y) - base - 0.012 + height * dome * lump))

        def normal(d, a):
            p = surf(d, a)
            e = 0.04
            u, v = surf(min(d + e, 1), a) - surf(max(d - e, 0), a), surf(d, a + e / max(d, .1)) - surf(d, a - e / max(d, .1))
            nn = u.cross(v)
            if nn.length < 1e-9:
                nn = Vector((0, 0, 1))
            nn.normalize()
            return p, nn if nn.z >= 0 else -nn
        m = Mesh()
        rings, segs = 14, 40
        start = 0
        for i in range(rings):
            for j in range(segs):
                p, nn = normal(i / (rings - 1), TAU * j / segs)
                m.add(p, lo.lerp(mid, 0.45), (0, 0), nn)
        for i in range(rings - 1):
            for j in range(segs):
                k = (j + 1) % segs
                m.face([start + i * segs + j, start + (i + 1) * segs + j, start + (i + 1) * segs + k, start + i * segs + k])
        for _ in range(blades):
            d, a = math.sqrt(rnd.random()), rnd.random() * TAU
            p, nn = normal(d, a)
            side = nn.cross(Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1)))).normalized()
            up = (nn + Vector((rnd.uniform(-.6, .6), rnd.uniform(-.6, .6), rnd.uniform(-.1, .5)))).normalized()
            ln, w = rnd.uniform(0.02, 0.045), rnd.uniform(0.004, 0.0075)
            tone = smooth(-0.5, 0.6, noise.noise(Vector((p.x * 7, p.y * 7, n + 0.5))) + rnd.uniform(-.3, .3))
            tip = mid.lerp(hi, tone)
            tip_p = p + up * ln
            r = math.hypot(tip_p.x + cx, tip_p.y + cy)
            if r > INNER_R + 0.01:
                tip_p.x -= (r - INNER_R - 0.01) * (tip_p.x + cx) / r
                tip_p.y -= (r - INNER_R - 0.01) * (tip_p.y + cy) / r
            ids = [m.add(p - side * w, lo.lerp(mid, 0.5), (0, 0), nn), m.add(p + side * w, lo.lerp(mid, 0.5), (0, 0), nn),
                   None]
            m.w = 1.0  # кончик травинки качается, основание стоит
            ids[2] = m.add(tip_p, tip, (0, 0), nn)
            m.w = 0.0
            m.face(ids)
        m.build(f"Moss_{n:02d}", [moss], (cx, cy, base))  # pivot: центр подушки на грунте

    # Куст: рекурсивные ветки + листья со сгибом по центральной жилке
    bark = material("Bark", roughness=0.9)
    leaf = material("Leaf", roughness=0.5, two_sided=True)
    rnd = random.Random(21)
    m = Mesh()
    bark_c = rgb("#6b4a33")
    greens = [rgb(c) for c in ("#2f6b3c", "#3f8045", "#5a9a4a", "#82b356")]
    bx, by = 0.08, 0.08
    bz = terrain(bx, by)

    def add_leaf(p, direction, size):
        d = direction.normalized()
        s = d.cross(Vector((0, 0, 1)))
        s = s.normalized() if s.length > 0.05 else Vector((1, 0, 0))
        up = s.cross(d).normalized()
        base_c = greens[min(3, int(rnd.random() ** 1.3 * 4))] * rnd.uniform(0.85, 1.12)
        rib = base_c.lerp(rgb("#b9d08a"), 0.35)
        prof = [(0.0, 0.02), (0.12, 0.20), (0.28, 0.34), (0.46, 0.39), (0.64, 0.34), (0.82, 0.19), (1.0, 0.0)]
        rows = []
        for t, w in prof:
            c = p + d * size * t - up * size * 0.28 * t * t
            rows.append((m.add(c - s * size * w + up * size * w * 0.45, base_c), m.add(c, rib),
                         m.add(c + s * size * w + up * size * w * 0.45, base_c)))
        for a, b in zip(rows, rows[1:]):
            m.face([a[0], a[1], b[1], b[0]], 1)
            m.face([a[1], a[2], b[2], b[1]], 1)

    def inside(p):
        x, y = p.x + bx, p.y + by
        r = math.hypot(x, y)
        lim = 0.70
        if r > lim:
            p.x, p.y = x * lim / r - bx, y * lim / r - by
        p.z = min(p.z, 1.88 - bz)
        return p

    def branch(p, d, length, radius, depth):
        pts, radii = [p.copy()], [radius]
        steps = 5
        for i in range(steps):
            d = (d + Vector((rnd.uniform(-.24, .24), rnd.uniform(-.24, .24), rnd.uniform(0.0, .16)))).normalized()
            p = inside(p + d * length / steps)
            pts.append(p.copy())
            radii.append(radius * (1 - 0.5 * (i + 1) / steps))
            if depth <= 1:
                for _ in range(2 if depth == 0 else 1):
                    a = rnd.random() * TAU
                    out = Vector((math.cos(a), math.sin(a), rnd.uniform(-0.1, 0.7))) + d * 0.5
                    add_leaf(p, out, rnd.uniform(0.09, 0.145))
        m.tube(pts, radii, bark_c * rnd.uniform(0.85, 1.15), 7 if depth > 1 else 5, 0)
        if depth == 0:
            add_leaf(p, d, 0.13)
            return
        for i in range(3):
            a = TAU * i / 3 + rnd.uniform(-.5, .5)
            spread = Vector((math.cos(a), math.sin(a), 0)) * rnd.uniform(0.6, 0.95)
            branch(p, (d + spread).normalized(), length * rnd.uniform(0.62, 0.8), radii[-1] * 0.85, depth - 1)
    for i in range(3):
        a = TAU * i / 3 + 0.4
        branch(Vector((0.02 * math.cos(a), 0.02 * math.sin(a), -0.03)),
               Vector((0.42 * math.cos(a), 0.42 * math.sin(a), 1)).normalized(), 0.44, 0.024, 2)
    for i in range(5):  # низкие побеги, чтобы это был куст, а не деревце
        a = TAU * i / 5 + 0.9
        branch(Vector((0.03 * math.cos(a), 0.03 * math.sin(a), -0.02)),
               Vector((0.75 * math.cos(a), 0.75 * math.sin(a), 1)).normalized(), 0.30, 0.014, 1)
    m.p = [(0, max(0.0, min(1.0, v.z / 1.2)) ** 1.3) for v in m.v]  # чем выше, тем сильнее качает
    m.build("Bush", [bark, leaf], (bx, by, bz))  # pivot: основание ствола


# ---------- этап 4: грибы ----------

def stage_mushrooms():
    remove(["Mushroom_"])
    cap_m = material("Mushroom_Cap", roughness=0.35, coat=0.3)
    gill_m = material("Mushroom_Gills", roughness=0.8)
    stem_m = material("Mushroom_Stem", roughness=0.7)
    specs = [  # x, y, высота, радиус шляпки, наклон (dx, dy)
        (-0.50, 0.04, 0.66, 0.185, (-0.05, -0.03)), (-0.62, 0.20, 0.47, 0.135, (-0.05, 0.05)),
        (-0.64, -0.08, 0.36, 0.115, (-0.05, -0.05)), (-0.44, -0.16, 0.25, 0.085, (0.02, -0.05)),
        (-0.42, 0.25, 0.30, 0.08, (0.02, 0.05)),
    ]
    centre, rim, spot = rgb("#b8361b"), rgb("#ee8a3c"), rgb("#fff0d2")
    stem_lo, stem_hi = rgb("#c9ae86"), rgb("#f6ead0")
    for n, (x, y, h, cr, lean) in enumerate(specs, 1):
        rnd = random.Random(40 + n)
        m = Mesh()

        def bend(z):
            t = max(0.0, z / h)
            return Vector((lean[0] * t * t * 1.6, lean[1] * t * t * 1.6, 0))
        sr = cr * 0.17
        prof = [(sr * (1.5 - 0.65 * smooth(0, 0.35, t) + 0.1 * t), -0.03 + (h + 0.03) * t) for t in [i / 12 for i in range(13)]]
        m.w = 1.0  # 0 = шляпка, 0.5 = пластинки, 1 = ножка
        m.lathe(prof, 16, lambda i, r, z, a: stem_lo.lerp(stem_hi, smooth(0, h * 0.5, z)), 2, bend)
        top = bend(h) + Vector((0, 0, h))
        tilt = Matrix.Rotation(0.18, 3, Vector((-lean[1], lean[0], 0)).normalized())
        ch = cr * 0.80
        # пятна по спирали, чтобы не слипались
        dots = [(k * 2.4 + rnd.uniform(-.25, .25), 0.9 * math.sqrt((k + 0.4) / 15), rnd.uniform(0.055, 0.105)) for k in range(15)]

        def cap(i, j):  # от кромки к макушке
            t = i / 19
            ang = TAU * j / 56
            phi = t * math.pi / 2
            r, z = cr * math.cos(phi), ch * math.sin(phi) ** 0.95 - cr * 0.12
            u = r / cr
            c = rim.lerp(centre, smooth(0.0, 0.55, 1 - u))
            px, py = u * math.cos(ang), u * math.sin(ang)
            lift = 0.0
            for da, dr, ds in dots:
                dist = math.hypot(px - dr * math.cos(da), py - dr * math.sin(da))
                if dist < ds:
                    c = spot
                    lift = cr * 0.035
            co = Vector((r * math.cos(ang), r * math.sin(ang), z)) * (1 + lift / cr)
            return tilt @ co + top + Vector((0, 0, cr * 0.1)), c
        m.w = 0.0
        m.grid(20, 56, cap, 0, wrap=True)
        m.w = 0.5

        def gills(i, j):  # от ножки к кромке, складки через одну вершину
            t = i / 5
            ang = TAU * j / 72
            r = sr * 0.8 + (cr - sr * 0.8) * t
            z = cr * (0.16 * (1 - t)) - cr * 0.12 + (cr * 0.05 * math.sin(math.pi * t) if j % 2 else 0)
            c = rgb("#f3d9ae") * (0.62 if j % 2 else 1.0)
            return tilt @ Vector((r * math.cos(ang), r * math.sin(ang), z)) + top + Vector((0, 0, cr * 0.1)), c
        m.grid(6, 72, gills, 1, wrap=True, flip=True)
        m.build(f"Mushroom_{n:02d}", [cap_m, gill_m, stem_m], (x, y, terrain(x, y)))  # pivot: основание ножки


# ---------- этап 5: жучки ----------

def stage_beetles():
    remove(["Beetle_"])
    bpy.context.view_layer.update()
    dark_m = material("Beetle_Body", roughness=0.4)
    black = rgb("#1d1a1c")

    def beetle(name, shell_mat, kind, size):
        """Голова смотрит в -Y, pivot: под брюшком на уровне лап."""
        m = Mesh()

        def blob(centre, rad, color, mat, rows=14, cols=20, shape=None):
            def fn(i, j):
                th, ph = math.pi * i / (rows - 1), TAU * j / cols
                d = Vector((math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), -math.cos(th)))
                co = Vector((d.x * rad[0], d.y * rad[1], d.z * rad[2]))
                c = color(d) if callable(color) else color
                if shape:
                    co = shape(co, d)
                return (co + Vector(centre)) * size, c
            m.grid(rows, cols, fn, mat, wrap=True)

        wide = 0.40 if kind == "ladybird" else 0.31
        tall = 0.36 if kind == "ladybird" else 0.27
        spots = [(0.45, -0.5, 0.2), (0.5, 0.25, 0.23), (0.22, 0.72, 0.15), (0.0, -0.85, 0.2)]

        def shell_color(d):
            if kind == "ladybird":
                if d.z > -0.1 and (abs(d.x) < 0.035 or any(math.hypot(abs(d.x) - a, d.y - b) < r for a, b, r in spots)):
                    return black
                return rgb("#d3301f")
            if abs(d.x) < 0.03:
                return black
            stripe = 0.5 + 0.5 * math.cos(d.x * 26)
            if kind == "green":
                return rgb("#1f7a4d").lerp(rgb("#7cc65a"), 0.55 * stripe)
            return rgb("#27408f").lerp(rgb("#4fa3c9"), 0.55 * stripe)

        def shell_shape(co, d):
            if co.z < 0:
                co.z *= 0.35
            else:
                co.z -= 0.03 * math.exp(-(d.x / 0.07) ** 2)  # шов между надкрыльями
            return co
        blob((0, 0.12, 0.17), (wide, 0.46, tall), shell_color, 0, 32, 64, shell_shape)
        accent = black if kind == "ladybird" else (rgb("#14543a") if kind == "green" else rgb("#1b2a60"))
        blob((0, -0.34, 0.18), (wide * 0.72, 0.17, tall * 0.62), accent, 0 if kind != "ladybird" else 1)
        blob((0, -0.52, 0.16), (wide * 0.42, 0.12, 0.11), black, 1)
        for s in (-1, 1):
            blob((s * wide * 0.33, -0.57, 0.20), (0.035, 0.035, 0.035), rgb("#f5efe0"), 1, 8, 10)
            m.tube([Vector(p) * size for p in ((s * 0.06, -0.60, 0.2), (s * 0.13, -0.74, 0.29), (s * 0.24, -0.84, 0.27))],
                   [0.014 * size, 0.011 * size, 0.018 * size], black, 5, 1)
            for k, (y0, y1) in enumerate(((-0.28, -0.46), (0.02, 0.04), (0.28, 0.52))):
                m.part = 1 + k + (3 if s > 0 else 0)  # 1..6 = лапки, 0 = тело
                hip, knee = Vector((s * wide * 0.6, y0, 0.13)), Vector((s * (wide + 0.13), (y0 + y1) / 2, 0.21))
                m.tube([p * size for p in (hip, knee, Vector((s * (wide + 0.24), y1, 0.0)), Vector((s * (wide + 0.31), y1 * 1.05, 0.0)))],
                       [0.032 * size, 0.026 * size, 0.017 * size, 0.012 * size], black, 6, 1, (0.0, 0.45, 1.0, 1.0))
                m.part, m.w = 0, 0.0
        return m.build(name, [shell_mat, dark_m])

    def place(ob, x, y, heading, on):
        """Ставит жучка на поверхность объекта `on` по нормали."""
        src = bpy.data.objects[on]
        me = src.data
        tree = BVHTree.FromPolygons([src.matrix_world @ v.co for v in me.vertices], [p.vertices[:] for p in me.polygons])
        hit, nn, _, _ = tree.ray_cast(Vector((x, y, 3)), Vector((0, 0, -1)))
        # сглаженная нормаль: среднее по нескольким точкам рядом
        acc = Vector()
        for dx, dy in ((0, 0), (.05, 0), (-.05, 0), (0, .05), (0, -.05)):
            h = tree.ray_cast(Vector((x + dx, y + dy, 3)), Vector((0, 0, -1)))
            if h[1]:
                acc += h[1] if h[1].z > 0 else -h[1]
        nn = acc.normalized()
        ob.rotation_mode = "QUATERNION"
        ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(nn) @ Matrix.Rotation(heading, 3, "Z").to_quaternion()
        ob.location = hit

    place(beetle("Beetle_01", material("Beetle_Shell_Green", 0.22, 0.55, coat=0.6), "green", 0.25), 0.0, 0.55, 2.3, "Stone_01")
    place(beetle("Beetle_02", material("Beetle_Shell_Red", 0.25, 0.0, coat=0.6), "ladybird", 0.20), 0.08, -0.46, -0.6, "Sand")
    place(beetle("Beetle_03", material("Beetle_Shell_Blue", 0.22, 0.55, coat=0.6), "blue", 0.19), -0.30, 0.76, 1.9, "Sand")


# ---------- экспорт ----------

GROUPS = {  # что склеивается в один меш (один вызов отрисовки): имя в GLB -> (объекты, материал)
    "Stones": ([f"Stone_{n:02d}" for n in range(1, 8)], "Stone"),
    "Moss": ([f"Moss_{n:02d}" for n in range(1, 6)], "Moss"),
    "Mushrooms": ([f"Mushroom_{n:02d}" for n in range(1, 6)], "Mushroom"),
}
SINGLE = {  # объект остаётся сам по себе, но с одним материалом вместо двух
    "Bush": "Foliage", "Beetle_01": "Beetle_Shell_Green", "Beetle_02": "Beetle_Shell_Red", "Beetle_03": "Beetle_Shell_Blue",
}


def merged(name, sources, mat, bake):
    """Копия объектов одним мешем: без граней, спрятанных глубоко в песке, и без лишних вершин."""
    out, parts = Mesh(), []
    for index, src in enumerate(sources):
        m, _, ob = BUILT[src]
        x0, y0, z0 = ob.location if bake else (0, 0, 0)
        # запас 0.07: при наведении предмет приподнимается, срез не должен показаться
        hidden = [bake and v.z + z0 < terrain(v.x + x0, v.y + y0) - 0.07 for v in m.v]
        ids = {}
        for f in m.f:
            if all(hidden[i] for i in f):
                continue
            for i in f:
                if i not in ids:
                    out.part = index if len(sources) > 1 else m.p[i][0]
                    out.w = m.p[i][1]
                    ids[i] = out.add(m.v[i] + Vector((x0, y0, z0)), m.c[i], m.uv[i], m.n[i])
            out.face([ids[i] for i in f])
        top = max(v.z for v in m.v)
        head = [v for v in m.v if v.z > top * 0.8]
        # в координатах three.js: pivot, верхняя точка, радиус верхушки
        cx, cy = (sum(c) / len(head) for c in ((v.x for v in head), (v.y for v in head)))
        parts.append({
            "name": src, "pivot": [round(x0, 4), round(z0, 4), round(-y0, 4)],
            "top": [round(x0 + cx, 4), round(z0 + top, 4), round(-(y0 + cy), 4)],
            "radius": round(max(math.hypot(v.x - cx, v.y - cy) for v in head), 4),
        })
    ob = out.build(name, [mat])
    ob["parts"] = json.dumps(parts)
    return ob


def export():
    """Оптимизация и экспорт. Объекты сцены не меняются: в GLB уходят их временные склеенные копии."""
    bpy.context.view_layer.update()
    material("Mushroom", roughness=0.45, coat=0.2)
    material("Foliage", roughness=0.55, two_sided=True)
    originals = [ob for ob in bpy.data.objects if ob.type == "MESH"]
    names = {ob: ob.name for ob in originals}
    for ob in originals:
        ob.name = "src_" + ob.name
    temp = [merged(n, src, bpy.data.materials[mat], True) for n, (src, mat) in GROUPS.items()]
    for n, mat in SINGLE.items():
        src = BUILT[n][2]
        ob = merged(n, [n], bpy.data.materials[mat], False)
        ob.location = src.location
        ob.rotation_mode = "QUATERNION"
        ob.rotation_quaternion = src.rotation_quaternion if n != "Bush" else (1, 0, 0, 0)
        temp.append(ob)
    direct = [ob for ob in originals if names[ob] in ("Jar_Glass", "Jar_Cork", "Sand")]
    for ob in direct:
        ob.name = names[ob]
    for ob in bpy.data.objects:
        ob.select_set(ob in temp or ob in direct)
    try:
        bpy.ops.export_scene.gltf(
            filepath=OUT, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
            export_animations=False, export_cameras=False, export_lights=False, export_extras=True,
            export_image_format="NONE", export_vertex_color="ACTIVE",  # карту зерна и слои песка сайт рисует на canvas
            export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
            export_draco_position_quantization=14, export_draco_normal_quantization=10,
            export_draco_texcoord_quantization=12, export_draco_color_quantization=10,
        )
    finally:
        for ob in temp:
            bpy.data.meshes.remove(ob.data)
        for ob in originals:
            ob.name = names[ob]
    size = os.path.getsize(OUT) / 1024 / 1024
    print(f"{OUT}: {size:.2f} МБ")
    if size > 3:
        raise RuntimeError("terrarium.glb больше 3 МБ")


STAGES = [stage_clean, stage_jar, stage_ground, stage_plants, stage_mushrooms, stage_beetles, export]

if __name__ == "__main__":
    for stage in STAGES:
        stage()
