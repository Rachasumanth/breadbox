#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Shared helpers for wave-3 2D graphics: validate a 3-panel Nano Banana sheet
and split it into (display, top, bottom) trimmed RGBA panels."""
import numpy as np
from PIL import Image


def load_rgba(path):
    im = Image.open(path)
    return im.convert('RGBA')


def split_sheet(path_or_img):
    """Split a 3-panel sheet (left display, middle top, right bottom).

    Returns (panels, meta) where panels is a list of 3 trimmed RGBA numpy
    arrays (H, W, 4) and meta has the sheet size / cut positions / alpha stats.
    Raises ValueError when the image is not a usable 3-panel transparent sheet.
    """
    im = path_or_img if isinstance(path_or_img, Image.Image) else Image.open(path_or_img)
    im = im.convert('RGBA')
    arr = np.asarray(im)
    h, w = arr.shape[:2]
    alpha = arr[..., 3]
    transparent_frac = float((alpha < 10).mean())
    if transparent_frac < 0.05:
        raise ValueError(f'sheet has no transparent background (transparent={transparent_frac:.3f})')

    occ = (alpha > 20).any(axis=0)
    # Empty column runs (alpha fully transparent across the whole column).
    runs = []
    i = 0
    while i < w:
        if not occ[i]:
            j = i
            while j < w and not occ[j]:
                j += 1
            runs.append((i, j))
            i = j
        else:
            i += 1

    def pick_cut(lo, hi, fallback):
        cands = []
        for a, b in runs:
            if a <= 0 or b >= w:
                continue
            mid = (a + b) / 2.0
            if lo * w <= mid <= hi * w:
                cands.append((b - a, mid))
        if cands:
            cands.sort(reverse=True)
            return int(round(cands[0][1]))
        return int(round(fallback * w))

    cut1 = pick_cut(0.18, 0.48, 1 / 3)
    cut2 = pick_cut(0.52, 0.85, 2 / 3)
    if not (cut1 > 0.08 * w and cut2 > cut1 + 0.12 * w and cut2 < 0.92 * w):
        raise ValueError(f'could not locate 3 panels (cuts={cut1},{cut2}, w={w})')

    regions = [(0, cut1), (cut1, cut2), (cut2, w)]
    panels = []
    for x0, x1 in regions:
        sub = arr[:, x0:x1]
        ys, xs = np.where(sub[..., 3] > 8)
        if len(xs) == 0:
            raise ValueError('one of the 3 panels is empty')
        bx0, bx1 = int(xs.min()), int(xs.max()) + 1
        by0, by1 = int(ys.min()), int(ys.max()) + 1
        panel = sub[by0:by1, bx0:bx1]
        if panel.shape[0] < 24 or panel.shape[1] < 24:
            raise ValueError(f'panel too small: {panel.shape}')
        opaque = float((panel[..., 3] > 20).mean())
        if opaque < 0.05:
            raise ValueError(f'panel has almost no content (opaque={opaque:.3f})')
        panels.append(panel)

    meta = {
        'sheetWidth': w,
        'sheetHeight': h,
        'transparentFrac': round(transparent_frac, 3),
        'cuts': [cut1, cut2],
        'panelDims': [[int(p.shape[1]), int(p.shape[0])] for p in panels],
    }
    return panels, meta


def validate_sheet(path):
    """Cheap validation used by the runner; returns meta dict or raises."""
    panels, meta = split_sheet(path)
    return meta


def _empty_runs(occ):
    runs = []
    n = len(occ)
    i = 0
    while i < n:
        if not occ[i]:
            j = i
            while j < n and not occ[j]:
                j += 1
            if i > 0 and j < n:
                runs.append((i, j))
            i = j
        else:
            i += 1
    return runs


def _pick_cuts(runs, size, parts):
    cuts = []
    for k in range(1, parts):
        target = k / parts
        cands = []
        for a, b in runs:
            mid = (a + b) / 2.0 / size
            if abs(mid - target) <= 0.17:
                cands.append((b - a, (a + b) / 2.0))
        if cands:
            cands.sort(reverse=True)
            cuts.append(int(round(cands[0][1])))
        else:
            cuts.append(int(round(target * size)))
    return cuts


def split_grid_sheet(path_or_img, rows, cols=3):
    """Split an R x C multi-part sheet (each row = one part with 3 panels:
    display | top | bottom). Returns (grid, meta) where grid is a list of
    `rows` lists of `cols` trimmed RGBA numpy arrays."""
    im = path_or_img if isinstance(path_or_img, Image.Image) else Image.open(path_or_img)
    im = im.convert('RGBA')
    arr = np.asarray(im)
    h, w = arr.shape[:2]
    alpha = arr[..., 3]
    transparent_frac = float((alpha < 10).mean())
    if transparent_frac < 0.05:
        raise ValueError(f'group sheet has no transparent background (transparent={transparent_frac:.3f})')
    row_occ = (alpha > 20).any(axis=1)
    col_occ = (alpha > 20).any(axis=0)
    rcuts = _pick_cuts(_empty_runs(row_occ), h, rows)
    ccuts = _pick_cuts(_empty_runs(col_occ), w, cols)
    r_bounds = [0] + rcuts + [h]
    c_bounds = [0] + ccuts + [w]
    # validate region sizes
    for k in range(rows):
        if r_bounds[k + 1] - r_bounds[k] < 0.15 * h:
            raise ValueError(f'row {k} too small ({r_bounds[k]}..{r_bounds[k+1]} of {h})')
    for k in range(cols):
        if c_bounds[k + 1] - c_bounds[k] < 0.15 * w:
            raise ValueError(f'col {k} too small ({c_bounds[k]}..{c_bounds[k+1]} of {w})')
    grid = []
    for r in range(rows):
        row_cells = []
        for c in range(cols):
            sub = arr[r_bounds[r]:r_bounds[r + 1], c_bounds[c]:c_bounds[c + 1]]
            ys, xs = np.where(sub[..., 3] > 8)
            if len(xs) == 0:
                raise ValueError(f'cell r{r}c{c} is empty')
            bx0, bx1 = int(xs.min()), int(xs.max()) + 1
            by0, by1 = int(ys.min()), int(ys.max()) + 1
            cell = sub[by0:by1, bx0:bx1]
            if cell.shape[0] < 20 or cell.shape[1] < 20:
                raise ValueError(f'cell r{r}c{c} too small: {cell.shape}')
            opaque = float((cell[..., 3] > 20).mean())
            if opaque < 0.04:
                raise ValueError(f'cell r{r}c{c} has almost no content (opaque={opaque:.3f})')
            row_cells.append(cell)
        grid.append(row_cells)
    meta = {
        'sheetWidth': w, 'sheetHeight': h, 'rows': rows, 'cols': cols,
        'transparentFrac': round(transparent_frac, 3),
        'rowCuts': rcuts, 'colCuts': ccuts,
        'cells': [[[int(cell.shape[1]), int(cell.shape[0])] for cell in row] for row in grid],
    }
    return grid, meta


def compose_row_png(cells, out_path, gap=24):
    """Combine a part's 3 trimmed panels into a transparent 3-panel row PNG
    (same format as a single-part Nano Banana sheet, consumable by split_sheet)."""
    max_h = max(c.shape[0] for c in cells)
    total_w = sum(c.shape[1] for c in cells) + gap * (len(cells) - 1)
    canvas = np.zeros((max_h, total_w, 4), dtype=np.uint8)
    x = 0
    for c in cells:
        ch, cw = c.shape[:2]
        y = (max_h - ch) // 2
        canvas[y:y + ch, x:x + cw] = c
        x += cw + gap
    Image.fromarray(canvas, 'RGBA').save(out_path)
    return out_path


def validate_group_sheet(path, rows, cols=3):
    grid, meta = split_grid_sheet(path, rows, cols)
    return meta
