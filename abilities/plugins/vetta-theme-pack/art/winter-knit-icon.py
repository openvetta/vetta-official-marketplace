"""Renders icons/winter-knit.png: the Vetta app icon knitted in wool, with snow lying on its top edge.

usage: uv run --no-project --with numpy --with pillow python art/winter-knit-icon.py icons/winter-knit.png

The host cuts the icon to each platform's outline, so the wool fills the whole square: no rounded corners,
no margin, no outer shadow. The cord and the snow follow that outline from the inside. This folder is not packed.
"""
import math
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = sys.argv[1]
SIZE, S = 1024, 2  # output px, internal supersampling
N = SIZE * S
HALF = SIZE / 2
POWER = 5.0  # the macOS icon outline is |x|^5 + |y|^5 = 1; the 22.4% rounded square nearly coincides with it
rng = np.random.default_rng(25)

INK = (30, 30, 36)
WHITE = (255, 251, 243)
BLUE = (47, 116, 255)
CORD = (44, 98, 196)
ICE = (150, 190, 246)

COLS = 37
SW = SIZE / COLS
SH = SW * 3 * (92 / 88) / 5  # one logo unit = 3 stitches x 5 rows, the logo's true ratio
ROWS = int(SIZE / SH) + 1

hgt = np.full((N, N), -SW * S * 0.3, np.float32)
rgb = np.zeros((N, N, 3), np.float32)
rgb[:] = np.array(INK, np.float32) * 0.5


def stamp(x, y, ang, a, b, z, color, slope=0.0, ply=1.0):
    """One yarn segment: a twisted, tapered ellipsoid written through a z-buffer."""
    px, py, a, b = x * S, y * S, a * S, b * S
    r = int(max(a, b)) + 2
    x0, x1 = max(0, int(px) - r), min(N, int(px) + r)
    y0, y1 = max(0, int(py) - r), min(N, int(py) + r)
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx, dy = xx - px, yy - py
    c, s = math.cos(ang), math.sin(ang)
    u, v = (dx * c + dy * s) / a, (-dx * s + dy * c) / b
    d = np.abs(u) ** 2.6 + v * v
    dome = np.sqrt(np.clip(1 - d, 0, 1))
    twist = u * a / b * 1.5 + np.arcsin(np.clip(v, -1, 1)) * 1.1 + rng.uniform(0, 6)
    groove = np.abs(np.sin(twist)) ** 0.6
    fibre = np.sin(twist * 7 + v * 9) * 0.5 + rng.normal(0, 0.6, u.shape)
    h = z + b * (dome + slope * u + ply * (0.17 * groove + 0.022 * fibre))
    view = hgt[y0:y1, x0:x1]
    w = (d < 1) & (h > view)
    view[w] = h[w]
    rgb[y0:y1, x0:x1][w] = np.array(color, np.float32) * rng.uniform(0.94, 1.05)


# --- knitting chart: (column, row, width) in logo units -------------------------
LOGO = [
    (0, 0, 2, WHITE), (5, 0, 2, WHITE), (0, 1, 2, WHITE), (5, 1, 2, WHITE),
    (0, 2, 1, BLUE), (1, 2, 2, WHITE), (5, 2, 1, BLUE), (6, 2, 2, WHITE),
    (1, 3, 2, WHITE), (4, 3, 2, WHITE), (1, 4, 2, WHITE), (4, 4, 2, WHITE),
    (1, 5, 3, WHITE), (4, 5, 1, BLUE), (3, 6, 1, WHITE),
]
FLAKE = ["..#..", "#.#.#", ".###.", "..#..", ".###.", "#.#.#", "..#.."]
LOGO_ROW, LOGO_COL, FLAKE_ROW = 12, 7, 48
chart = {}
for ux, uy, n, col in LOGO:
    for r in range(4):
        for k in range(n * 3):
            chart[LOGO_ROW + uy * 5 + r, LOGO_COL + ux * 3 + k] = col
for r, line in enumerate(FLAKE):
    for cx in range(0, COLS, 6):
        for k in range(-2, 3):
            if line[k + 2] == "#":
                chart[FLAKE_ROW + r, cx + k] = ICE
for cx in range(3, COLS, 6):
    chart[FLAKE_ROW + 3, cx] = WHITE

for r in range(-1, ROWS + 1):
    for c in range(-1, COLS + 1):
        x, y = (c + 0.5) * SW, (r + 0.5) * SH
        for side in (-1, 1):
            jx, jy = rng.normal(0, 0.4, 2)
            lean = math.radians(90 + side * 27) + rng.normal(0, 0.03)
            within = abs((x - HALF) / (HALF - 30)) ** POWER + abs((y - HALF) / (HALF - 30)) ** POWER < 1
            stamp(x + side * SW * 0.245 + jx, y + jy, lean + math.pi, SH * 1.02, SW * 0.275, 0,
                  chart.get((r, c), INK) if within else INK, slope=0.5)

# --- two-tone cord just inside the outline ----------------------------------------
CORD_R = 19
k = HALF - CORD_R - 4
t = np.linspace(-math.pi / 2, 1.5 * math.pi, 4001)
ct, st = np.cos(t), np.sin(t)
ex = HALF + k * np.sign(ct) * np.abs(ct) ** (2 / POWER)
ey = HALF + k * np.sign(st) * np.abs(st) ** (2 / POWER)
run = np.concatenate([[0], np.cumsum(np.hypot(np.diff(ex), np.diff(ey)))])
GROUP = 4
count = round(run[-1] / (CORD_R * 0.72) / (GROUP * 2)) * GROUP * 2
for i in range(count):
    at = (i + 0.5) / count * run[-1]
    a0, a1 = max(at - 5, 0), min(at + 5, run[-1])
    ang = math.atan2(np.interp(a1, run, ey) - np.interp(a0, run, ey), np.interp(a1, run, ex) - np.interp(a0, run, ex))
    stamp(np.interp(at, run, ex), np.interp(at, run, ey), ang + math.radians(48), CORD_R * 1.25, CORD_R * 0.5,
          7 * S, WHITE if (i // GROUP) % 2 == 0 else CORD, ply=0.7)


# --- light: one source, top left ----------------------------------------------------
def blur(arr, radius):
    lo, hi = float(arr.min()), float(arr.max()) + 1e-6
    im = Image.fromarray(((arr - lo) / (hi - lo) * 255).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), np.float32) / 255 * (hi - lo) + lo


yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) / S
gy, gx = np.gradient(hgt)
gx, gy = np.clip(gx, -2.2, 2.2), np.clip(gy, -2.2, 2.2)
L = np.array([-0.46, -0.62, 0.64]) / np.linalg.norm([-0.46, -0.62, 0.64])
lam = np.clip((-gx * L[0] - gy * L[1] + L[2]) / np.sqrt(gx * gx + gy * gy + 1), 0, 1)
ao = np.clip(1 + (hgt - blur(hgt, 4.4)) / (SW * S * 0.34), 0.25, 1.12)
light = (0.46 + 0.8 * lam) * ao * (1.08 - 0.2 * (xx + yy) / (2 * SIZE))
img = rgb * light[..., None] + 16 * (lam**3 * ao)[..., None]


# --- snow on the top edge --------------------------------------------------------------
def smooth(a, b, v):
    q = np.clip((v - a) / (b - a), 0, 1)
    return q * q * (3 - 2 * q)


def noise(cx, cy):
    g = rng.uniform(-1, 1, (int(SIZE / cy) + 4, int(SIZE / cx) + 4)).astype(np.float32)
    im = Image.fromarray(g).resize((int(g.shape[1] * cx * S), int(g.shape[0] * cy * S)), Image.BICUBIC)
    return np.asarray(im)[:N, :N]


x1 = xx[0]
outline = HALF - HALF * np.clip(1 - np.abs((x1 - HALF) / HALF) ** POWER, 0, 1) ** (1 / POWER)
body = smooth(62, 300, x1) * (1 - smooth(700, 962, x1))
# (centre, half width, drop): uneven lobes, one long and the rest shallow
drip = sum(drop * np.exp(-np.abs((x1 - at) / wide) ** 2.6)
           for at, wide, drop in ((232, 62, 34), (352, 44, 12), (486, 70, 26), (668, 58, 62), (800, 60, 24)))
foot = outline + (74 + 6 * np.sin(x1 / 83 + 1) + drip) * body**0.75 - 8 + rng.normal(0, 0.5, N)
inside = foot[None, :] - yy  # how far above the snow's lower edge
snow = np.clip(inside * S + 0.5, 0, 1) * (body > 0)

lip = 1 - np.clip(inside / 30, 0, 1)  # the lower edge rolls under
relief = 30 * noise(190, 80) + 7 * noise(64, 36) + 0.5 * noise(14, 10)
ry, rx = np.gradient(relief * S)
lit = np.clip(0.62 - rx * 0.9 - ry * 1.1, 0, 1)
high, low = np.array([252, 253, 255], np.float32), np.array([174, 198, 238], np.float32)
snow_rgb = high + (low - high) * (lip**1.7)[..., None]
snow_rgb = snow_rgb * (np.array([0.82, 0.88, 0.96]) + np.array([0.22, 0.15, 0.05]) * lit[..., None]) + rng.normal(0, 2.4, (N, N, 1))

shade = np.roll(snow, (15 * S, 8 * S), (0, 1))
shade = np.asarray(Image.fromarray((shade * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(9 * S)), np.float32) / 255
img *= (1 - 0.62 * shade)[..., None]
img = img * (1 - snow[..., None]) + snow_rgb * snow[..., None]

# --- stray fibres over the cord, kept off the snow -----------------------------------------
fuzz = Image.new("RGBA", (N, N), (0, 0, 0, 0))
dr = ImageDraw.Draw(fuzz)
for _ in range(900):
    i = rng.integers(len(ex))
    if ey[i] < foot[min(N - 1, int(ex[i] * S))] + 14:
        continue
    ang = math.atan2(ey[i] - HALF, ex[i] - HALF) + math.pi + rng.normal(0, 1.0)
    x, y = ex[i] * S + rng.normal(0, 16), ey[i] * S + rng.normal(0, 16)
    bend, pts = rng.normal(0, 0.22), []
    for _k in range(int(rng.uniform(8, 17))):
        pts.append((x, y))
        x, y, ang = x + 3.6 * math.cos(ang), y + 3.6 * math.sin(ang), ang + bend
    tone = (250, 246, 240) if rng.random() < 0.6 else (96, 146, 226)
    dr.line(pts, fill=tone + (int(rng.uniform(40, 100)),), width=1)

final = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
final.alpha_composite(fuzz)
final.convert("RGB").resize((SIZE, SIZE), Image.LANCZOS).save(OUT, optimize=True)
print(OUT, "rows", ROWS)
