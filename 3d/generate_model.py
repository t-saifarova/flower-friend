#!/usr/bin/env python3
"""3D-модель корпуса «Цветочного друга» — генератор STL без сторонних библиотек.

Запуск:  python3 3d/generate_model.py
Результат: 3d/stl/*.stl (для 3D-печати) и копия в server/public/3d/ (для просмотра на сайте).

Устройство — «умная табличка» для горшка: корпус с ESP32, OLED-экраном и светодиодом
стоит на ножке, которая втыкается в землю; датчик влажности крепится к ножке стяжками.

Все размеры в миллиметрах. Детали собраны из прямоугольных блоков и призм: слайсеры
(Cura, PrusaSlicer, Bambu Studio) объединяют их при печати автоматически.

Детали:
  case.stl   — основание корпуса (печать дном вниз, без поддержек)
  lid.stl    — крышка с окном для экрана и отверстием для светодиода (печать верхом вниз)
  stake.stl  — ножка-держатель датчика (печать плашмя)
  leaf.stl   — декоративный листок на крышку (приклеить)
"""
import math
import os
import shutil
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "stl")
WEB = os.path.join(HERE, "..", "server", "public", "3d")

# ---------- размеры ----------
WALL = 2.0
IN_L, IN_W, IN_H = 64.0, 40.0, 22.0          # полость: плата ESP32 38 pin (~55x28) + провода
OUT_L, OUT_W = IN_L + 2 * WALL, IN_W + 2 * WALL
BASE_H = IN_H + WALL                          # высота основания с дном
LID_T = 2.0
LIP_H, LIP_T, GAP = 3.0, 1.5, 0.25            # бортик крышки, входит внутрь корпуса
OLED_WIN = (26.0, 15.0)                       # окно экрана SSD1306 0.96"
LED_HOLE = 5.4                                # светодиод 5 мм
USB_HOLE = (12.0, 8.0)                        # разъём micro-USB в торце
STAKE_W, STAKE_T, STAKE_L = 18.0, 3.5, 95.0   # ножка в землю


# ---------- примитивы ----------
def box(x0, y0, z0, x1, y1, z1):
    """Прямоугольный блок: 12 треугольников."""
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
         (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4),
         (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return [(v[a], v[b], v[c]) for a, b, c in f]


def plate_with_holes(x0, y0, x1, y1, z0, z1, holes):
    """Пластина с прямоугольными отверстиями: разбивается сеткой на блоки без дыр."""
    xs = sorted({x0, x1, *[h[0] for h in holes], *[h[2] for h in holes]})
    ys = sorted({y0, y1, *[h[1] for h in holes], *[h[3] for h in holes]})
    tris = []
    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            cx, cy = (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2
            if any(h[0] <= cx <= h[2] and h[1] <= cy <= h[3] for h in holes):
                continue
            tris += box(xs[i], ys[j], z0, xs[i + 1], ys[j + 1], z1)
    return tris


def prism(poly, z0, z1):
    """Выпуклый многоугольник (против часовой), выдавленный по Z."""
    n = len(poly)
    tris = []
    for i in range(1, n - 1):
        a, b, c = poly[0], poly[i], poly[i + 1]
        tris.append(((a[0], a[1], z1), (b[0], b[1], z1), (c[0], c[1], z1)))
        tris.append(((a[0], a[1], z0), (c[0], c[1], z0), (b[0], b[1], z0)))
    for i in range(n):
        p, q = poly[i], poly[(i + 1) % n]
        tris.append(((p[0], p[1], z0), (q[0], q[1], z0), (q[0], q[1], z1)))
        tris.append(((p[0], p[1], z0), (q[0], q[1], z1), (p[0], p[1], z1)))
    return tris


def translate(tris, dx=0, dy=0, dz=0):
    return [tuple((x + dx, y + dy, z + dz) for x, y, z in t) for t in tris]


def write_stl(name, tris):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    with open(path, "wb") as f:
        f.write(b"Flower Friend - generate_model.py".ljust(80, b" "))
        f.write(struct.pack("<I", len(tris)))
        for a, b, c in tris:
            ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
            nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            ln = math.sqrt(nx * nx + ny * ny + nz * nz) or 1
            f.write(struct.pack("<3f", nx / ln, ny / ln, nz / ln))
            for p in (a, b, c):
                f.write(struct.pack("<3f", *p))
            f.write(b"\0\0")
    print(f"  {name:10s} {len(tris):5d} треугольников")
    return path


# ---------- детали ----------
def make_case():
    t = []
    # дно с прорезью для провода датчика (ведёт к ножке)
    slot = (OUT_L - 18, OUT_W / 2 - 5, OUT_L - 10, OUT_W / 2 + 5)
    t += plate_with_holes(0, 0, OUT_L, OUT_W, 0, WALL, [slot])
    # длинные стенки
    t += box(0, 0, WALL, OUT_L, WALL, BASE_H)
    t += box(0, OUT_W - WALL, WALL, OUT_L, OUT_W, BASE_H)
    # торец с отверстием micro-USB (x = 0)
    uy0, uy1 = OUT_W / 2 - USB_HOLE[0] / 2, OUT_W / 2 + USB_HOLE[0] / 2
    uz0, uz1 = WALL + 4, WALL + 4 + USB_HOLE[1]
    for (y0, y1, z0, z1) in [(WALL, uy0, WALL, BASE_H), (uy1, OUT_W - WALL, WALL, BASE_H),
                             (uy0, uy1, WALL, uz0), (uy0, uy1, uz1, BASE_H)]:
        t += box(0, y0, z0, WALL, y1, z1)
    # глухой торец
    t += box(OUT_L - WALL, WALL, WALL, OUT_L, OUT_W - WALL, BASE_H)
    # стойки под плату ESP32 (плата лежит на высоте 4 мм)
    for sx in (8, IN_L - 6):
        for sy in (6, IN_W - 4):
            t += box(WALL + sx - 2, WALL + sy - 2, WALL, WALL + sx + 2, WALL + sy + 2, WALL + 4)
    # посадочное гнездо для ножки снизу
    cx, cy = OUT_L - 14, OUT_W / 2
    t += box(cx - STAKE_W / 2 - 2, cy - 6, -8, cx - STAKE_W / 2, cy + 6, 0)
    t += box(cx + STAKE_W / 2, cy - 6, -8, cx + STAKE_W / 2 + 2, cy + 6, 0)
    return t


def make_lid():
    t = []
    ox, oy = 12.0, OUT_W / 2 - OLED_WIN[1] / 2               # окно экрана
    lx, ly = OUT_L - 14.0, OUT_W / 2 - LED_HOLE / 2          # отверстие светодиода
    holes = [(ox, oy, ox + OLED_WIN[0], oy + OLED_WIN[1]),
             (lx, ly, lx + LED_HOLE, ly + LED_HOLE)]
    t += plate_with_holes(0, 0, OUT_L, OUT_W, 0, LID_T, holes)
    # бортик снизу, входит в корпус
    a = WALL + GAP
    b0x, b0y, b1x, b1y = a, a, OUT_L - a, OUT_W - a
    t += box(b0x, b0y, -LIP_H, b1x, b0y + LIP_T, 0)
    t += box(b0x, b1y - LIP_T, -LIP_H, b1x, b1y, 0)
    t += box(b0x, b0y + LIP_T, -LIP_H, b0x + LIP_T, b1y - LIP_T, 0)
    t += box(b1x - LIP_T, b0y + LIP_T, -LIP_H, b1x, b1y - LIP_T, 0)
    # рамка вокруг окна экрана (выпуклая, красиво смотрится)
    f = 1.5
    t += box(ox - f, oy - f, LID_T, ox + OLED_WIN[0] + f, oy, LID_T + 1)
    t += box(ox - f, oy + OLED_WIN[1], LID_T, ox + OLED_WIN[0] + f, oy + OLED_WIN[1] + f, LID_T + 1)
    t += box(ox - f, oy, LID_T, ox, oy + OLED_WIN[1], LID_T + 1)
    t += box(ox + OLED_WIN[0], oy, LID_T, ox + OLED_WIN[0] + f, oy + OLED_WIN[1], LID_T + 1)
    return t


def make_stake():
    """Ножка: острый конец + две прорези под стяжки для датчика."""
    t = []
    w, th, L = STAKE_W, STAKE_T, STAKE_L
    slots = [(w / 2 - 6, 20, w / 2 - 2, 23), (w / 2 + 2, 20, w / 2 + 6, 23),
             (w / 2 - 6, 55, w / 2 - 2, 58), (w / 2 + 2, 55, w / 2 + 6, 58)]
    t += plate_with_holes(0, 0, w, L - 15, 0, th, slots)
    # острие
    t += prism([(0, L - 15), (w, L - 15), (w / 2, L)], 0, th)
    # ребро жёсткости
    t += box(w / 2 - 1, 0, th, w / 2 + 1, L - 25, th + 3)
    return t


def make_leaf():
    pts = []
    n = 24
    for i in range(n):
        a = 2 * math.pi * i / n
        r = 1 - 0.35 * abs(math.sin(a / 2)) ** 3
        pts.append((18 * math.cos(a) * r, 9 * math.sin(a)))
    # заострение листа
    pts[0] = (24, 0)
    t = prism(pts, 0, 2)
    t += box(-24, -1, 0, -14, 1, 2)  # черешок
    return t


def main():
    print("Генерирую 3D-модель «Цветочного друга»:")
    case, lid, stake, leaf = make_case(), make_lid(), make_stake(), make_leaf()
    files = {
        "case.stl": case,
        "lid.stl": lid,
        "stake.stl": stake,
        "leaf.stl": leaf,
    }
    # сборка для просмотра: ножка стоит вертикально под корпусом, крышка сверху
    stake_up = [tuple((OUT_L - 14 - STAKE_W / 2 + x, OUT_W / 2 - STAKE_T / 2 + z, -y) for x, y, z in tri) for tri in stake]
    lid_on = translate(lid, dz=BASE_H)
    leaf_on = translate(leaf, OUT_L - 28, 9, BASE_H + LID_T)
    files["assembly.stl"] = case + lid_on + stake_up + leaf_on
    paths = [write_stl(n, tris) for n, tris in files.items()]
    os.makedirs(WEB, exist_ok=True)
    for p in paths:
        shutil.copy(p, WEB)
    # отдельные детали в положении сборки — для цветного просмотра на сайте
    for n, tris in {"view-case.stl": case, "view-lid.stl": lid_on, "view-stake.stl": stake_up, "view-leaf.stl": leaf_on}.items():
        write_stl(n, tris)
        shutil.copy(os.path.join(OUT, n), WEB)
    print(f"Корпус {OUT_L:.0f} x {OUT_W:.0f} x {BASE_H + LID_T:.0f} мм, ножка {STAKE_L:.0f} мм")
    print(f"Готово: {OUT}")


if __name__ == "__main__":
    main()
