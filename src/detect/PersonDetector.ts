import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { GameConfig } from '../game/GameConfig';
import type { TeamColor } from '../game/types';
import type { HitZone } from '../firebase/roomService';
import { scoreTeamColorInTorso } from './ColorLockDetector';

export type DetectorStatus = 'loading' | 'ready' | 'fallback';

export interface ScreenPoint2D {
  x: number;
  y: number;
}

export interface HitZoneResult {
  zone: HitZone;
  damage: number;
  confidence: number;
  poseConfidence: number;
  enemyColorScore: number;
  ownColorScore: number;
  colorVerified: boolean;
}

export interface DetectedPersonZones {
  timestampMs: number;
  confidence: number;
  head: { cx: number; cy: number; r: number } | null;
  torso: ScreenPoint2D[];
  limbs: Array<{ a: ScreenPoint2D; b: ScreenPoint2D; width: number }>;
}

const MIN_LANDMARK_VISIBILITY = 0.34;
const POSE_MAX_AGE_MS = 450;

function mapLandmarkToScreen(
  lm: NormalizedLandmark,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  zoomScale: number,
): ScreenPoint2D {
  // Match CSS object-cover framing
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

  let sx = offsetX + lm.x * drawW;
  let sy = offsetY + lm.y * drawH;

  // Match CSS scale(zoomScale) centered on viewport
  if (zoomScale !== 1) {
    sx = (sx - viewW * 0.5) * zoomScale + viewW * 0.5;
    sy = (sy - viewH * 0.5) * zoomScale + viewH * 0.5;
  }
  return { x: sx, y: sy };
}

function pointInPolygon(px: number, py: number, poly: ScreenPoint2D[]): boolean {
  if (poly.length < 3) return false;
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

function distToSegment(
  px: number,
  py: number,
  a: ScreenPoint2D,
  b: ScreenPoint2D,
): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-4) {
    return Math.hypot(px - a.x, py - a.y);
  }
  const t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / lenSq));
  return Math.hypot(px - (a.x + t * vx), py - (a.y + t * vy));
}

export interface CrosshairColorContext {
  frameCanvas: HTMLCanvasElement;
  enemyColor: TeamColor;
  videoW: number;
  videoH: number;
  viewW: number;
  viewH: number;
  zoomScale: number;
  requireColorMatch?: boolean;
}

/**
 * Real on-device person detector powered by MediaPipe Pose Landmarker + Red/Blue torso verifier.
 * Runs locally on the phone/browser rear camera stream. Zero video leaves the device.
 */
export class PersonDetector {
  private landmarker: PoseLandmarker | null = null;
  private status: DetectorStatus = 'loading';
  private latestZones: DetectedPersonZones | null = null;
  private lastVideoTime = -1;
  private disposed = false;

  public async init(): Promise<DetectorStatus> {
    this.status = 'loading';
    try {
      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
      );
      if (this.disposed) return 'fallback';

      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
      if (this.disposed) {
        this.landmarker.close();
        this.landmarker = null;
        return 'fallback';
      }
      this.status = 'ready';
      return 'ready';
    } catch (err) {
      console.warn('[PersonDetector] GPU init failed, retrying CPU:', err);
      try {
        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
        );
        if (this.disposed) return 'fallback';
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.4,
          minPosePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
        this.status = 'ready';
        return 'ready';
      } catch (err2) {
        console.warn('[PersonDetector] Unavailable, falling back:', err2);
        this.status = 'fallback';
        return 'fallback';
      }
    }
  }

  public getStatus(): DetectorStatus {
    return this.status;
  }

  public detectFrame(
    video: HTMLVideoElement,
    viewW: number,
    viewH: number,
    zoomScale: number,
  ): DetectedPersonZones | null {
    if (this.status !== 'ready' || !this.landmarker) return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;

    const nowMs = performance.now();
    if (video.currentTime === this.lastVideoTime) {
      return this.getFreshZones(nowMs);
    }
    this.lastVideoTime = video.currentTime;

    try {
      const result = this.landmarker.detectForVideo(video, nowMs);
      if (!result.landmarks || result.landmarks.length === 0) {
        this.latestZones = null;
        return null;
      }

      const lms = result.landmarks[0];
      const mapPt = (idx: number): ScreenPoint2D | null => {
        const lm = lms[idx];
        if (!lm) return null;
        if ((lm.visibility ?? 1) < MIN_LANDMARK_VISIBILITY) return null;
        return mapLandmarkToScreen(lm, video.videoWidth, video.videoHeight, viewW, viewH, zoomScale);
      };

      // Head circle from nose (0), left ear (7), right ear (8), shoulders (11,12)
      const nose = mapPt(0);
      const lEar = mapPt(7);
      const rEar = mapPt(8);
      const lShoulder = mapPt(11);
      const rShoulder = mapPt(12);
      const lHip = mapPt(23);
      const rHip = mapPt(24);

      let head: DetectedPersonZones['head'] = null;
      if (nose) {
        let r = Math.min(viewW, viewH) * 0.072;
        if (lEar && rEar) {
          r = Math.max(26, Math.hypot(rEar.x - lEar.x, rEar.y - lEar.y) * 0.85);
        } else if (lShoulder && rShoulder) {
          r = Math.max(26, Math.hypot(rShoulder.x - lShoulder.x, rShoulder.y - lShoulder.y) * 0.4);
        }
        head = { cx: nose.x, cy: nose.y - r * 0.1, r };
      }

      // Torso polygon from shoulders & hips (slightly padded for moving players)
      const torso: ScreenPoint2D[] = [];
      if (lShoulder && rShoulder && lHip && rHip) {
        const raw = [lShoulder, rShoulder, rHip, lHip];
        const midX = (lShoulder.x + rShoulder.x + rHip.x + lHip.x) * 0.25;
        const midY = (lShoulder.y + rShoulder.y + rHip.y + lHip.y) * 0.25;
        for (const p of raw) {
          torso.push({
            x: midX + (p.x - midX) * 1.12,
            y: midY + (p.y - midY) * 1.08,
          });
        }
      }

      // Limb segments
      const limbPairs: Array<[number, number]> = [
        [11, 13], [13, 15], // left arm
        [12, 14], [14, 16], // right arm
        [23, 25], [25, 27], // left leg
        [24, 26], [26, 28], // right leg
      ];
      const baseLimbW = Math.max(22, Math.min(viewW, viewH) * 0.055);
      const limbs: DetectedPersonZones['limbs'] = [];
      for (const [aIdx, bIdx] of limbPairs) {
        const a = mapPt(aIdx);
        const b = mapPt(bIdx);
        if (a && b) limbs.push({ a, b, width: baseLimbW });
      }

      const conf = Math.min(
        1,
        ((lms[0]?.visibility ?? 0.5) +
          (lms[11]?.visibility ?? 0.5) +
          (lms[12]?.visibility ?? 0.5)) / 3,
      );

      this.latestZones = {
        timestampMs: nowMs,
        confidence: conf,
        head,
        torso,
        limbs,
      };
      return this.latestZones;
    } catch {
      return this.getFreshZones(nowMs);
    }
  }

  public getFreshZones(nowMs = performance.now()): DetectedPersonZones | null {
    if (!this.latestZones) return null;
    if (nowMs - this.latestZones.timestampMs > POSE_MAX_AGE_MS) return null;
    return this.latestZones;
  }

  /**
   * Evaluates whether the crosshair point (cx, cy) is inside a detected person's
   * head (50 dmg), torso (25 dmg), or limb (15 dmg) zone AND verifies the opponent's
   * Red/Blue shirt color on the person's torso when a live frame context is supplied.
   */
  public evaluateCrosshairHit(
    cx: number,
    cy: number,
    colorCtx?: CrosshairColorContext,
  ): HitZoneResult {
    const z = this.getFreshZones();
    if (!z) {
      return {
        zone: 'none',
        damage: 0,
        confidence: 0,
        poseConfidence: 0,
        enemyColorScore: 0,
        ownColorScore: 0,
        colorVerified: false,
      };
    }

    let rawZone: HitZone = 'none';
    let rawDamage = 0;

    if (z.head && Math.hypot(cx - z.head.cx, cy - z.head.cy) <= z.head.r) {
      rawZone = 'head';
      rawDamage = GameConfig.DAMAGE_HEAD;
    } else if (z.torso.length >= 3 && pointInPolygon(cx, cy, z.torso)) {
      rawZone = 'torso';
      rawDamage = GameConfig.DAMAGE_TORSO;
    } else {
      for (let i = 0; i < z.limbs.length; i++) {
        const seg = z.limbs[i];
        if (distToSegment(cx, cy, seg.a, seg.b) <= seg.width * 0.55) {
          rawZone = 'limb';
          rawDamage = GameConfig.DAMAGE_LIMB;
          break;
        }
      }
    }

    // Optional team-color verification (disabled by default so any moving person in any clothes takes damage)
    const enforceColor = Boolean(colorCtx?.requireColorMatch);
    let enemyColorScore = 0;
    let ownColorScore = 0;
    let colorVerified = !enforceColor;
    const hasTorsoCheck = Boolean(colorCtx && z.torso.length >= 3);

    if (enforceColor && hasTorsoCheck && colorCtx) {
      const check = scoreTeamColorInTorso(
        colorCtx.frameCanvas,
        colorCtx.videoW,
        colorCtx.videoH,
        colorCtx.viewW,
        colorCtx.viewH,
        colorCtx.zoomScale,
        z.torso,
        colorCtx.enemyColor,
      );
      enemyColorScore = check.enemyScore;
      ownColorScore = check.ownScore;
      colorVerified = check.verified;
    }

    if (rawZone === 'none') {
      return {
        zone: 'none',
        damage: 0,
        confidence: 0,
        poseConfidence: z.confidence,
        enemyColorScore,
        ownColorScore,
        colorVerified,
      };
    }

    if (enforceColor && hasTorsoCheck && !colorVerified) {
      return {
        zone: 'none',
        damage: 0,
        confidence: 0,
        poseConfidence: z.confidence,
        enemyColorScore,
        ownColorScore,
        colorVerified: false,
      };
    }

    return {
      zone: rawZone,
      damage: rawDamage,
      confidence: z.confidence,
      poseConfidence: z.confidence,
      enemyColorScore,
      ownColorScore,
      colorVerified: true,
    };
  }

  public dispose(): void {
    this.disposed = true;
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore close errors
      }
      this.landmarker = null;
    }
    this.latestZones = null;
  }
}
