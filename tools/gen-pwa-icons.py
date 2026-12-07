#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""知错智学 PWA 图标生成器（纯标准库，无第三方依赖）。

用法:  python tools/gen-pwa-icons.py
输出:  web/assets/icons/*.png

设计源见 web/assets/icons/icon.svg。改品牌色/图形时同步改本脚本与 SVG，
重跑即可生成全套位图。超采样(SS x SS)做抗锯齿，边缘用 alpha 预乘平均，
避免透明像素把边缘染黑。
"""
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'web', 'assets', 'icons')

# 品牌色，与 icon.svg / manifest 原设计一致
BG = (0x0F, 0x76, 0x6E)      # 墨绿底
PAGE = (0xF6, 0xF5, 0xF0)    # 米白书页
LINE = (0x0F, 0x76, 0x6E)    # 书页横线
ORANGE = (0xD9, 0x77, 0x06)  # 完成圆
CHECK = (0xFF, 0xFF, 0xFF)   # 对勾

SS = 3  # 每个像素每轴超采样倍数


def in_rounded_rect(u, v, x0, y0, x1, y1, r):
    if u < x0 or u > x1 or v < y0 or v > y1:
        return False
    cx = min(max(u, x0 + r), x1 - r)
    cy = min(max(v, y0 + r), y1 - r)
    return (u - cx) ** 2 + (v - cy) ** 2 <= r * r


def in_page(u, v):
    # M36 32 h44 a12 12 0 0 1 12 12 v52 H36 V32 z（右上角 12 圆角）
    if u < 36 or u > 92 or v < 32 or v > 96:
        return False
    if u > 80 and v < 44:
        return (u - 80) ** 2 + (v - 44) ** 2 <= 144
    return True


def near_seg(u, v, x1, y1, x2, y2, half):
    dx, dy = x2 - x1, y2 - y1
    t = ((u - x1) * dx + (v - y1) * dy) / (dx * dx + dy * dy)
    if t < 0:
        t = 0
    elif t > 1:
        t = 1
    px, py = x1 + t * dx, y1 + t * dy
    return (u - px) ** 2 + (v - py) ** 2 <= half * half


def sample(u, v, opaque_bg, scale):
    """返回 (r,g,b,a)。scale<1 时把图形缩小居中，给 maskable / iOS 留安全区。"""
    if scale != 1.0:
        u = (u - 64.0) / scale + 64.0
        v = (v - 64.0) / scale + 64.0

    if opaque_bg:
        r, g, b, a = BG[0], BG[1], BG[2], 255
    elif in_rounded_rect(u, v, 0, 0, 128, 128, 28):
        r, g, b, a = BG[0], BG[1], BG[2], 255
    else:
        r, g, b, a = 0, 0, 0, 0

    if in_page(u, v):
        r, g, b, a = PAGE[0], PAGE[1], PAGE[2], 255
    if (near_seg(u, v, 48, 52, 80, 52, 3)
            or near_seg(u, v, 48, 68, 72, 68, 3)
            or near_seg(u, v, 48, 84, 66, 84, 3)):
        r, g, b, a = LINE[0], LINE[1], LINE[2], 255
    if (u - 88) ** 2 + (v - 88) ** 2 <= 400:
        r, g, b, a = ORANGE[0], ORANGE[1], ORANGE[2], 255
    if (near_seg(u, v, 80, 88, 85, 93, 2.5)
            or near_seg(u, v, 85, 93, 96, 82, 2.5)):
        r, g, b, a = CHECK[0], CHECK[1], CHECK[2], 255
    return r, g, b, a


def render(size, opaque_bg, scale):
    stride = size * 4
    buf = bytearray(stride * size)
    n = SS * SS
    for py in range(size):
        base = py * stride
        for px in range(size):
            ar = ag = ab = aa = 0
            for sy in range(SS):
                v = (py + (sy + 0.5) / SS) / size * 128.0
                for sx in range(SS):
                    u = (px + (sx + 0.5) / SS) / size * 128.0
                    r, g, b, a = sample(u, v, opaque_bg, scale)
                    ar += r * a
                    ag += g * a
                    ab += b * a
                    aa += a
            i = base + px * 4
            if aa == 0:
                buf[i:i + 4] = b'\x00\x00\x00\x00'
            else:
                buf[i] = ar // aa
                buf[i + 1] = ag // aa
                buf[i + 2] = ab // aa
                buf[i + 3] = aa // n
    return buf


def chunk(tag, data):
    return (struct.pack('>I', len(data)) + tag + data
            + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff))


def write_png(path, size, buf):
    stride = size * 4
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter type 0 (None)
        raw.extend(buf[y * stride:(y + 1) * stride])
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)  # RGBA8
    blob = (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', ihdr)
            + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
            + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(blob)


# 文件名, 尺寸, 是否铺满不透明底, 内容缩放
TARGETS = [
    ('icon-192.png', 192, False, 1.0),
    ('icon-512.png', 512, False, 1.0),
    ('icon-maskable-192.png', 192, True, 0.8),
    ('icon-maskable-512.png', 512, True, 0.8),
    ('apple-touch-icon.png', 180, True, 0.9),
]


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, size, opaque, scale in TARGETS:
        path = os.path.join(OUT, name)
        write_png(path, size, render(size, opaque, scale))
        print('%-26s %3dx%-3d %7d bytes' % (name, size, size, os.path.getsize(path)))


if __name__ == '__main__':
    main()
