import { GameConfig } from '../game/GameConfig';
import type { CameraStatus } from '../game/types';

/**
 * Abstraction over camera input so future phases can swap in pose-detection
 * or WebXR/ARCore-like frame feeds without touching HUD or rendering code.
 */
export interface CameraFrameProvider {
  start(videoEl: HTMLVideoElement): Promise<CameraStatus>;
  stop(): void;
  getStatus(): CameraStatus;
  getLatestFrameCanvas(): HTMLCanvasElement | null;
  getErrorMessage(): string | null;
}

export class WebCameraFrameProvider implements CameraFrameProvider {
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private status: CameraStatus = 'idle';
  private errorMessage: string | null = null;
  private analysisCanvas: HTMLCanvasElement;
  private analysisCtx: CanvasRenderingContext2D | null;

  constructor() {
    this.analysisCanvas = document.createElement('canvas');
    this.analysisCanvas.width = GameConfig.ANALYSIS_WIDTH;
    this.analysisCanvas.height = GameConfig.ANALYSIS_HEIGHT;
    this.analysisCtx = this.analysisCanvas.getContext('2d', {
      willReadFrequently: true,
    });
  }

  public async start(videoEl: HTMLVideoElement): Promise<CameraStatus> {
    this.stop();
    this.videoEl = videoEl;
    this.status = 'requesting';
    this.errorMessage = null;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      this.status = 'fallback';
      this.errorMessage = 'Camera API unavailable in this browser. Using practice room view.';
      return this.status;
    }

    try {
      const isMobile =
        typeof window !== 'undefined' &&
        (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: isMobile ? 640 : 960 },
          height: { ideal: isMobile ? 480 : 540 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });

      this.stream = stream;
      videoEl.srcObject = stream;
      videoEl.playsInline = true;
      videoEl.muted = true;
      await videoEl.play();
      this.status = 'active';
      return this.status;
    } catch (err) {
      this.status = 'fallback';
      const msg = err instanceof Error ? err.message : 'Camera permission declined';
      this.errorMessage = msg;
      console.warn('[CameraFrameProvider] Falling back to practice room:', msg);
      return this.status;
    }
  }

  public stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.status = 'idle';
  }

  public getStatus(): CameraStatus {
    return this.status;
  }

  public getErrorMessage(): string | null {
    return this.errorMessage;
  }

  /**
   * Captures the latest camera frame downscaled to ~640x480 for Phase 2 pose analysis.
   */
  public getLatestFrameCanvas(): HTMLCanvasElement | null {
    if (this.status !== 'active' || !this.videoEl || !this.analysisCtx) {
      return null;
    }
    if (this.videoEl.readyState < 2) {
      return null;
    }
    this.analysisCtx.drawImage(
      this.videoEl,
      0,
      0,
      GameConfig.ANALYSIS_WIDTH,
      GameConfig.ANALYSIS_HEIGHT,
    );
    return this.analysisCanvas;
  }
}
