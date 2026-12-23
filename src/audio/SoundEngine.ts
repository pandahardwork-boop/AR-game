/**
 * Procedural Web Audio sound engine mirroring the 6 spec sound files:
 * shot.ogg, reload.ogg, empty.ogg, hit.ogg, hurt.ogg, pickup.ogg.
 * Zero external audio files required, so missing assets never break playback.
 */
export type SoundId = 'shot' | 'reload' | 'empty' | 'hit' | 'hurt' | 'pickup' | 'countdown' | 'go';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private volume = 0.8;
  private muted = false;
  private vibrationEnabled = true;

  public configure(volume: number, muted: boolean, vibrationEnabled: boolean): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    this.vibrationEnabled = vibrationEnabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.015,
      );
    }
  }

  public unlock(): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      console.warn('[SoundEngine] Web Audio API unavailable; skipping sounds silently.');
      return;
    }
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.0);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public vibrate(pattern: number | number[]): void {
    if (!this.vibrationEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore browsers blocking vibration without gesture
      }
    }
  }

  public play(id: SoundId): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted || this.volume <= 0.001) {
      if (id === 'shot') this.vibrate(28);
      if (id === 'empty') this.vibrate(12);
      return;
    }

    const now = this.ctx.currentTime;
    switch (id) {
      case 'shot':
        this.playShot(now);
        this.vibrate(32);
        break;
      case 'reload':
        this.playReload(now);
        this.vibrate([16, 40, 22]);
        break;
      case 'empty':
        this.playEmpty(now);
        this.vibrate(12);
        break;
      case 'hit':
        this.playHit(now);
        this.vibrate(18);
        break;
      case 'hurt':
        this.playHurt(now);
        this.vibrate([50, 30, 50]);
        break;
      case 'pickup':
        this.playPickup(now);
        this.vibrate([18, 25, 28]);
        break;
      case 'countdown':
        this.playBeep(now, 520, 0.11, 0.22);
        break;
      case 'go':
        this.playBeep(now, 880, 0.22, 0.28);
        break;
    }
  }

  /** Sharp electric crack with a short tail (~0.25s) */
  private playShot(now: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    // 1. Electric laser chirp down-sweep
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1680, now);
    osc.frequency.exponentialRampToValueAtTime(135, now + 0.14);

    oscGain.gain.setValueAtTime(0.32, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.Q.value = 1.4;

    osc.connect(filter);
    filter.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);

    // 2. Low punch body
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(220, now);
    sub.frequency.exponentialRampToValueAtTime(52, now + 0.12);
    subGain.gain.setValueAtTime(0.45, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.15);

    // 3. Sharp crack noise tail (~0.24s)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(950, now);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.36, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.25);
  }

  /** Magazine out (0.08s), magazine in (0.78s), slide click (1.28s) (~1.5s total) */
  private playReload(now: number): void {
    this.playMechClick(now + 0.08, 720, 320, 0.09, 0.26); // mag eject
    this.playMechClick(now + 0.78, 340, 880, 0.11, 0.34); // mag seat
    this.playMechClick(now + 1.24, 1300, 540, 0.08, 0.36); // bolt rack back
    this.playMechClick(now + 1.38, 1750, 920, 0.07, 0.32); // slide lock forward
  }

  /** Dry mechanical click */
  private playEmpty(now: number): void {
    this.playMechClick(now, 2100, 780, 0.045, 0.3);
  }

  /** Short hit-confirm tick */
  private playHit(now: number): void {
    this.playBeep(now, 1480, 0.05, 0.24);
  }

  /** Low impact thud */
  private playHurt(now: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  /** Bright collect chime */
  private playPickup(now: number): void {
    this.playBeep(now, 740, 0.09, 0.2);
    this.playBeep(now + 0.08, 1110, 0.16, 0.22);
  }

  private playMechClick(
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainAmt: number,
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freqStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(freqEnd, startTime + duration);
    oGain.gain.setValueAtTime(gainAmt * 0.45, startTime);
    oGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((freqStart + freqEnd) * 0.5, startTime);
    bp.Q.value = 2.4;

    osc.connect(bp);
    bp.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(gainAmt * 0.55, startTime);
    nGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration * 0.8);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(startTime);
    noise.stop(startTime + duration);
  }

  private playBeep(startTime: number, freq: number, duration: number, gainAmt: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(gainAmt, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
  }
}
