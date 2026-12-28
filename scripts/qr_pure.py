#!/usr/bin/env python3
"""Minimal pure-Python ISO/IEC 18004 QR Code generator (Byte mode, ECC Level M, Versions 1-6).
Zero external dependencies besides optional Pillow for PNG export.
"""
from PIL import Image, ImageDraw

# GF(256) with primitive polynomial 0x11d
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gf_mul(a, b):
    return 0 if (a == 0 or b == 0) else _EXP[_LOG[a] + _LOG[b]]


def _rs_gen_poly(degree):
    poly = [1]
    for i in range(degree):
        nxt = [0] * (len(poly) + 1)
        factor = _EXP[i]
        for j, c in enumerate(poly):
            nxt[j] ^= c
            nxt[j + 1] ^= _gf_mul(c, factor)
        poly = nxt
    return poly


def _rs_encode(data, ec_len):
    gen = _rs_gen_poly(ec_len)
    res = list(data) + [0] * ec_len
    for i in range(len(data)):
        coef = res[i]
        if coef != 0:
            for j in range(1, len(gen)):
                res[i + j] ^= _gf_mul(gen[j], coef)
    return res[len(data):]


# Version table for ECC Level M: (version, total_data_cw, ec_cw_per_block, num_blocks, align_centers)
_VER_M = [
    (1, 16, 10, 1, []),
    (2, 28, 16, 1, [6, 18]),
    (3, 44, 26, 1, [6, 22]),
    (4, 64, 18, 2, [6, 26]),
    (5, 86, 24, 2, [6, 30]),
    (6, 108, 16, 4, [6, 34]),
]


def _encode_data(text_bytes):
    # Pick smallest version (1..6) for ECC M byte mode
    ver_info = None
    for info in _VER_M:
        # 4 bits mode + 8 bits len + 8*N data bits <= total_data_cw*8
        if 4 + 8 + 8 * len(text_bytes) <= info[1] * 8:
            ver_info = info
            break
    if ver_info is None:
        raise ValueError("Payload too long for QR Version 1-6")
    ver, total_data_cw, ec_per_block, num_blocks, align = ver_info

    bits = []
    def push(val, nbits):
        for b in range(nbits - 1, -1, -1):
            bits.append((val >> b) & 1)

    push(0b0100, 4)  # Byte mode
    push(len(text_bytes), 8)
    for byte in text_bytes:
        push(byte, 8)
    # Terminator
    rem = total_data_cw * 8 - len(bits)
    push(0, min(4, rem))
    while len(bits) % 8 != 0:
        bits.append(0)
    codewords = []
    for i in range(0, len(bits), 8):
        v = 0
        for b in bits[i:i + 8]:
            v = (v << 1) | b
        codewords.append(v)
    pad_bytes = [0xEC, 0x11]
    pi = 0
    while len(codewords) < total_data_cw:
        codewords.append(pad_bytes[pi % 2])
        pi += 1

    # Split into equal blocks (true for M versions 1-6)
    blk_len = total_data_cw // num_blocks
    data_blocks = [codewords[i * blk_len:(i + 1) * blk_len] for i in range(num_blocks)]
    ec_blocks = [_rs_encode(b, ec_per_block) for b in data_blocks]

    interleaved = []
    for i in range(blk_len):
        for b in data_blocks:
            interleaved.append(b[i])
    for i in range(ec_per_block):
        for b in ec_blocks:
            interleaved.append(b[i])
    return ver, interleaved, align


def _format_bits(ecc_bits, mask_id):
    # ECC M = 00
    data = (ecc_bits << 3) | mask_id
    rem = data
    for _ in range(10):
        rem = (rem << 1) ^ (0x537 if (rem >> 9) & 1 else 0)
    bits = ((data << 10) | rem) ^ 0x5412
    return bits


def make_qr_matrix(text: str):
    ver, codewords, align = _encode_data(text.encode("utf-8"))
    size = 17 + 4 * ver
    grid = [[None] * size for _ in range(size)]
    is_func = [[False] * size for _ in range(size)]

    def set_func(r, c, val):
        if 0 <= r < size and 0 <= c < size:
            grid[r][c] = bool(val)
            is_func[r][c] = True

    # Finder patterns + separators
    def draw_finder(r0, c0):
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = r0 + dr, c0 + dc
                if 0 <= r < size and 0 <= c < size:
                    in_outer = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_border = dr in (0, 6) or dc in (0, 6)
                    in_center = 2 <= dr <= 4 and 2 <= dc <= 4
                    set_func(r, c, in_outer and (on_border or in_center))

    draw_finder(0, 0)
    draw_finder(0, size - 7)
    draw_finder(size - 7, 0)

    # Alignment patterns
    for r in align:
        for c in align:
            if is_func[r][c]:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    val = max(abs(dr), abs(dc)) != 1
                    set_func(r + dr, c + dc, val)

    # Timing patterns
    for i in range(8, size - 8):
        set_func(6, i, i % 2 == 0)
        set_func(i, 6, i % 2 == 0)

    # Dark module & reserve format areas
    set_func(size - 8, 8, True)
    for i in range(9):
        if not is_func[8][i]:
            set_func(8, i, False)
        if not is_func[i][8]:
            set_func(i, 8, False)
    for i in range(8):
        set_func(8, size - 1 - i, False)
        set_func(size - 1 - i, 8, False)

    # Place data bits in zigzag
    bit_stream = []
    for cw in codewords:
        for b in range(7, -1, -1):
            bit_stream.append((cw >> b) & 1)
    bi = 0
    up = True
    c = size - 1
    while c > 0:
        if c == 6:
            c -= 1
        rows = range(size - 1, -1, -1) if up else range(size)
        for r in rows:
            for dc in (0, -1):
                cc = c + dc
                if not is_func[r][cc]:
                    bit = bit_stream[bi] if bi < len(bit_stream) else 0
                    bi += 1
                    grid[r][cc] = bool(bit)
        up = not up
        c -= 2

    # Apply mask 0: (r + c) % 2 == 0 (clean, fast, spec-valid)
    mask_id = 0
    for r in range(size):
        for c in range(size):
            if not is_func[r][c] and ((r + c) % 2 == 0):
                grid[r][c] = not grid[r][c]

    # Write format info (ECC M = 00)
    fbits = _format_bits(0b00, mask_id)
    for i in range(6):
        bit = bool((fbits >> i) & 1)
        grid[8][i] = bit
        grid[size - 1 - i][8] = bit
    grid[8][7] = bool((fbits >> 6) & 1)
    grid[size - 7][8] = bool((fbits >> 6) & 1)
    grid[8][8] = bool((fbits >> 7) & 1)
    grid[8][size - 8] = bool((fbits >> 7) & 1)
    grid[7][8] = bool((fbits >> 8) & 1)
    grid[8][size - 7] = bool((fbits >> 8) & 1)
    for i in range(9, 15):
        bit = bool((fbits >> i) & 1)
        grid[14 - i][8] = bit
        grid[8][size - 15 + i] = bit

    return grid


def qr_to_svg(text: str, dark="#0B3A2E", light="#FFFFFF", border=3) -> str:
    m = make_qr_matrix(text)
    n = len(m)
    tot = n + 2 * border
    rects = [f'<rect width="{tot}" height="{tot}" fill="{light}"/>']
    for r in range(n):
        for c in range(n):
            if m[r][c]:
                rects.append(f'<rect x="{c + border}" y="{r + border}" width="1" height="1" fill="{dark}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {tot} {tot}" shape-rendering="crispEdges">'
        + "".join(rects)
        + "</svg>"
    )


def qr_to_png(text: str, out_path: str, scale=10, border=4, dark=(11, 58, 46), light=(255, 255, 255)):
    m = make_qr_matrix(text)
    n = len(m)
    tot = (n + 2 * border) * scale
    img = Image.new("RGB", (tot, tot), light)
    draw = ImageDraw.Draw(img)
    for r in range(n):
        for c in range(n):
            if m[r][c]:
                x0 = (c + border) * scale
                y0 = (r + border) * scale
                draw.rectangle([x0, y0, x0 + scale - 1, y0 + scale - 1], fill=dark)
    img.save(out_path, "PNG")
    return out_path


if __name__ == "__main__":
    svg = qr_to_svg("https://dibbawetlands.github.io/#bird-1")
    print("QR SVG length:", len(svg))
