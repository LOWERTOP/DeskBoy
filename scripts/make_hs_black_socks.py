# -*- coding: utf-8 -*-
"""把根目录素材的袜子换成黑色，输出到 hs 目录（同名 PNG）。

流程：
1. 袜部种子：summer 与 summer\\black_socks 的差异（夏季版与根目录帧姿态/画布一一对应；
   根目录 black_socks 正被其他进程改写、并出现衬衫被误涂，故不再使用）；
2. 种子向外扩 9px 的低饱和浅色像素（白袜自身抗锯齿柔边），整片按亮度等比压暗成暖调近黑，
   保留罗纹褶皱与柔边过渡，深色背景上不会出现白色描边；
3. alpha 通道、画布尺寸严格沿用根目录原图。
"""
import os

import numpy as np
from PIL import Image, ImageFilter

ROOT = r"D:\C聊天\dazhuang\src\assets"
SUM = os.path.join(ROOT, "summer")
SUM_REF = os.path.join(SUM, "black_socks")
OUT = os.path.join(ROOT, "hs")
os.makedirs(OUT, exist_ok=True)

K = np.array([0.2217, 0.2035, 0.2298], dtype=np.float32)
L0, CONTRAST = 205.0, 1.35


def dilate(m, r=1):
    for _ in range(r):
        p = np.pad(m, 1, mode="constant", constant_values=False)
        m = (p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:])
    return m


def erode(m, r=1):
    return ~dilate(~m, r)


report = []
for name in sorted(os.listdir(ROOT)):
    if not name.lower().endswith(".png"):
        continue
    src_p = os.path.join(ROOT, name)
    s_p, sr_p = os.path.join(SUM, name), os.path.join(SUM_REF, name)
    if not (os.path.isfile(s_p) and os.path.isfile(sr_p)):
        report.append(f"{name}: 缺少夏季版对照，跳过")
        continue

    A = Image.open(src_p).convert("RGBA")
    a = np.array(A).astype(np.float32)
    orig, alpha_ch = a[:, :, :3], a[:, :, 3]
    H, W = orig.shape[:2]

    S = Image.open(s_p).convert("RGB")
    SR = Image.open(sr_p).convert("RGB")
    s = np.array(S if S.size == (W, H) else S.resize((W, H), Image.LANCZOS)).astype(np.float32)
    sr = np.array(SR if SR.size == (W, H) else SR.resize((W, H), Image.LANCZOS)).astype(np.float32)

    diff = np.abs(s - sr).sum(axis=2)
    seed8 = Image.fromarray(((diff > 8) * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3))
    seed = (np.array(seed8) > 127) & (alpha_ch > 0)

    mn, mx = orig.min(axis=2), orig.max(axis=2)
    L0_ = 0.299 * orig[:, :, 0] + 0.587 * orig[:, :, 1] + 0.114 * orig[:, :, 2]

    # 掩码：先对种子做开闭运算去掉锯齿，再向外补 3px 白袜面；
    # 人物外轮廓附近再补一圈浅色柔边，清掉白袜抗锯齿白边（衬衫/皮肤上的内边不在此范围）
    seed = erode(dilate(seed, 2), 2)
    seed = dilate(erode(seed, 2), 2)
    allowed = (L0_ > 195) & (alpha_ch > 0)
    mask = seed | (dilate(seed, 3) & allowed)
    near_bg = dilate(alpha_ch < 40, 6)
    mask = mask | (allowed & dilate(seed, 12) & (near_bg | (alpha_ch < 150)))
    mask &= alpha_ch > 0
    mask = erode(dilate(mask, 1), 1)

    # 目标色：按原图亮度等比压暗，轻微加强对比
    L = 0.299 * orig[:, :, 0] + 0.587 * orig[:, :, 1] + 0.114 * orig[:, :, 2]
    Lc = np.clip(L0 + (L - L0) * CONTRAST, 0, 255)
    T = Lc[:, :, None] * K[None, None, :]

    cov = np.array(
        Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))
    ).astype(np.float32) / 255.0
    out = np.clip(orig + cov[:, :, None] * (T - orig), 0, 255)

    # 收尾：袜面上残留的零星浅色小点（白袜抗锯齿碎点）按袜色压掉；
    # 只处理“浅色 + 紧邻深色 + 面积很小”的连通块，白衬衫、皮肤不会被误伤
    def label_small(light, dark, max_area):
        cand = light & dilate(dark, 1) & dilate(mask, 4)
        visited = np.zeros_like(cand)
        kill = np.zeros_like(cand)
        ys_all, xs_all = np.where(cand)
        for y0, x0 in zip(ys_all, xs_all):
            if visited[y0, x0]:
                continue
            stack = [(y0, x0)]
            comp = []
            visited[y0, x0] = True
            while stack:
                y, x = stack.pop()
                comp.append((y, x))
                if len(comp) > max_area:
                    break
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        ny, nx = y + dy, x + dx
                        if 0 <= ny < H and 0 <= nx < W and cand[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            stack.append((ny, nx))
            if len(comp) <= max_area:
                for y, x in comp:
                    kill[y, x] = True
        return kill

    for _ in range(2):
        Lo = 0.299 * out[:, :, 0] + 0.587 * out[:, :, 1] + 0.114 * out[:, :, 2]
        light = (Lo > 135) & (mn > 150) & ((mx - mn) < 55) & (alpha_ch > 0)
        dark = (Lo < 95) & (alpha_ch > 0)
        kill = label_small(light, dark, 160)
        if not kill.any():
            break
        out[kill] = T[kill]

    out = np.concatenate([out, alpha_ch[:, :, None]], axis=2)
    Image.fromarray(out.astype(np.uint8), "RGBA").save(os.path.join(OUT, name))
    report.append(f"{name}: {W}x{H} 袜部={int(mask.sum())}")

with open(os.path.join(OUT, "_report.txt"), "w", encoding="utf-8") as f:
    f.write("\n".join(report))
print("\n".join(report))