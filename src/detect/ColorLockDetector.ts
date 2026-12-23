import type { TeamColor } from '../game/types';

export interface TorsoPoint2D {
  x: number;
  y: number;
}

export interface TeamColorCheckResult {
  enemyScore: number; // 0..1 ratio of pixels matching enemy team color inside torso
  ownScore: number;   // 0..1 ratio of pixels matching own team color inside torso
  verified: boolean;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) * 60;
    } else {
      h = ((rn - gn) / d + 4) * 60;
    }
  }
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function classifyTeamColor(h: number, s: number, v: number): TeamColor | null {
  if (s < 0.28 || v < 0.16) return null;
  if (h < 22 || h > 335) return 'red';
  if (h > 188 && h < 258) return 'blue';
  return null;
}

function pointInPoly(px: number, py: number, poly: TorsoPoint2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Verifies whether the MediaPipe-detected person's torso is actually wearing the enemy team's
 * shirt color (RED vs BLUE), rejecting plain walls, empty frames, and self/mirror reflections.
 */
export function scoreTeamColorInTorso(
  canvas: HTMLCanvasElement,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  zoomScale: number,
  torsoPolyScreen: TorsoPoint2D[],
  enemyColor: TeamColor,
): TeamColorCheckResult {
  if (torsoPolyScreen.length < 3 || videoW <= 0 || videoH <= 0 || viewW <= 0 || viewH <= 0) {
    return { enemyScore: 0, ownScore: 0, verified: false };
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { enemyScore: 0, ownScore: 0, verified: false };
  }

  // Inverse of CSS object-cover + centered scale(zoomScale)
  const videoAspect = videoW / Math.max(1, videoH);
  const viewAspect = viewW / Math.max(1, viewH);
  let drawW = viewW;
  let drawH = viewH;
  if (videoAspect > viewAspect) {
    drawH = viewH;
    drawW = viewH * videoAspect;
  } else {
    drawW = viewW;
    drawH = viewW / videoAspect;
  }
  const offsetX = (viewW - drawW) * 0.5;
  const offsetY = (viewH - drawH) * 0.5;

  const cw = canvas.width;
  const ch = canvas.height;
  const ownColor: TeamColor = enemyColor === 'red' ? 'blue' : 'red';

  // Convert screen torso polygon to analysis canvas coordinates & shrink 12% inward to avoid wall edges
  let sumX = 0;
  let sumY = 0;
  const rawPts: TorsoPoint2D[] = torsoPolyScreen.map((p) => {
    let ux = p.x;
    let uy = p.y;
    if (zoomScale !== 1) {
      ux = (ux - viewW * 0.5) / zoomScale + viewW * 0.5;
      uy = (uy - viewH * 0.5) / zoomScale + viewH * 0.5;
    }
    const nx = (ux - offsetX) / Math.max(1, drawW);
    const ny = (uy - offsetY) / Math.max(1, drawH);
    const cx = nx * cw;
    const cy = ny * ch;
    sumX += cx;
    sumY += cy;
    return { x: cx, y: cy };
  });

  const midX = sumX / rawPts.length;
  const midY = sumY / rawPts.length;
  const poly = rawPts.map((p) => ({
    x: midX + (p.x - midX) * 0.88,
    y: midY + (p.y - midY) * 0.88,
  }));

  let minX = cw;
  let minY = ch;
  let maxX = 0;
  let maxY = 0;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(cw - 1, Math.ceil(maxX));
  const y1 = Math.min(ch - 1, Math.ceil(maxY));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w < 6 || h < 6) {
    return { enemyScore: 0, ownScore: 0, verified: false };
  }

  const img = ctx.getImageData(x0, y0, w, h).data;
  const stride = Math.max(2, Math.floor(Math.min(w, h) / 18));

  let total = 0;
  let enemyCount = 0;
  let ownCount = 0;

  for (let ly = 0; ly < h; ly += stride) {
    const py = y0 + ly;
    for (let lx = 0; lx < w; lx += stride) {
      const px = x0 + lx;
      if (!pointInPoly(px, py, poly)) continue;
      const idx = (ly * w + lx) * 4;
      const [hue, sat, val] = rgbToHsv(img[idx], img[idx + 1], img[idx + 2]);
      const cls = classifyTeamColor(hue, sat, val);
      if (cls === enemyColor) enemyCount += 1;
      else if (cls === ownColor) ownCount += 1;
      total += 1;
    }
  }

  if (total < 12) {
    return { enemyScore: 0, ownScore: 0, verified: false };
  }

  const enemyScore = enemyCount / total;
  const ownScore = ownCount / total;
  const verified = enemyScore >= 0.16 && enemyScore > ownScore * 1.15;

  return { enemyScore, ownScore, verified };
}
