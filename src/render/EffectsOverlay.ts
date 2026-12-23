/**
 * Zero-allocation pooled 2D particle & combat effects overlay.
 * Handles muzzle flash glow, light smoke wisps, ejected energy casings,
 * micro sparks, and screen-center tracer flash at 60fps.
 */

interface Particle {
  active: boolean;
  kind: 'smoke' | 'spark' | 'casing';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  angle: number;
  spin: number;
}

const MAX_PARTICLES = 96;

export class EffectsOverlayController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private pool: Particle[];
  private frameId = 0;
  private lastTs = 0;
  private flashLife = 0;
  private flashX = 0;
  private flashY = 0;
  private disposed = false;
  private width = 1280;
  private height = 720;
  private needsClear = false;
  private resizeObserver: ResizeObserver;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pool = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool.push({
        active: false,
        kind: 'smoke',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 6,
        alpha: 1,
        life: 0,
        maxLife: 0.5,
        angle: 0,
        spin: 0,
      });
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    if (canvas.parentElement) {
      this.resizeObserver.observe(canvas.parentElement);
    }
    this.handleResize();

    this.lastTs = performance.now();
    this.startLoop();
  }

  public spawnFireEffect(muzzleX: number, muzzleY: number, ejectX: number, ejectY: number): void {
    this.flashLife = 0.085;
    this.flashX = muzzleX;
    this.flashY = muzzleY;

    // 5 light smoke wisps
    for (let i = 0; i < 5; i++) {
      const p = this.acquire();
      if (!p) break;
      p.kind = 'smoke';
      p.x = muzzleX + (Math.random() - 0.5) * 14;
      p.y = muzzleY + (Math.random() - 0.5) * 10;
      p.vx = (Math.random() - 0.5) * 48;
      p.vy = -52 - Math.random() * 68;
      p.size = 10 + Math.random() * 14;
      p.alpha = 0.34;
      p.life = 0;
      p.maxLife = 0.42 + Math.random() * 0.32;
      p.angle = Math.random() * Math.PI * 2;
      p.spin = (Math.random() - 0.5) * 1.4;
    }

    // 8 sharp muzzle sparks
    for (let i = 0; i < 8; i++) {
      const p = this.acquire();
      if (!p) break;
      const a = Math.random() * Math.PI * 2;
      const spd = 160 + Math.random() * 260;
      p.kind = 'spark';
      p.x = muzzleX;
      p.y = muzzleY;
      p.vx = Math.cos(a) * spd;
      p.vy = Math.sin(a) * spd;
      p.size = 2.5 + Math.random() * 2.5;
      p.alpha = 0.95;
      p.life = 0;
      p.maxLife = 0.14 + Math.random() * 0.12;
      p.angle = a;
      p.spin = 0;
    }

    // 1 ejected energy casing spinning right & down
    const c = this.acquire();
    if (c) {
      c.kind = 'casing';
      c.x = ejectX;
      c.y = ejectY;
      c.vx = 180 + Math.random() * 95;
      c.vy = -210 - Math.random() * 85;
      c.size = 10;
      c.alpha = 1;
      c.life = 0;
      c.maxLife = 0.95;
      c.angle = Math.random() * Math.PI;
      c.spin = 11 + Math.random() * 6;
    }
  }

  public spawnHitEffect(x: number, y: number, isHeadshot: boolean): void {
    const count = isHeadshot ? 16 : 10;
    for (let i = 0; i < count; i++) {
      const p = this.acquire();
      if (!p) break;
      const a = Math.random() * Math.PI * 2;
      const spd = (isHeadshot ? 260 : 180) + Math.random() * 240;
      p.kind = 'spark';
      p.x = x;
      p.y = y;
      p.vx = Math.cos(a) * spd;
      p.vy = Math.sin(a) * spd;
      p.size = isHeadshot ? 4.2 : 3.0;
      p.alpha = 1;
      p.life = 0;
      p.maxLife = 0.22 + Math.random() * 0.16;
      p.angle = a;
      p.spin = 0;
    }
  }

  private acquire(): Particle | null {
    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].active) {
        this.pool[i].active = true;
        return this.pool[i];
      }
    }
    return null;
  }

  private handleResize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const isMobile =
      window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.width = Math.max(1, parent.clientWidth);
    this.height = Math.max(1, parent.clientHeight);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      const dt = Math.min(Math.max((now - this.lastTs) / 1000, 0.001), 0.05);
      this.lastTs = now;
      this.render(dt);
      this.frameId = requestAnimationFrame(tick);
    };
    this.frameId = requestAnimationFrame(tick);
  }

  private render(dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;

    let hasActive = this.flashLife > 0;
    if (!hasActive) {
      for (let i = 0; i < this.pool.length; i++) {
        if (this.pool[i].active) {
          hasActive = true;
          break;
        }
      }
    }

    if (!hasActive) {
      if (this.needsClear) {
        ctx.clearRect(0, 0, this.width, this.height);
        this.needsClear = false;
      }
      return;
    }

    this.needsClear = true;
    ctx.clearRect(0, 0, this.width, this.height);

    // Additive muzzle flash bloom + brief center laser tracer
    if (this.flashLife > 0) {
      this.flashLife = Math.max(0, this.flashLife - dt);
      const t = this.flashLife / 0.085;

      ctx.save();
      const grad = ctx.createRadialGradient(
        this.flashX,
        this.flashY,
        4,
        this.flashX,
        this.flashY,
        88 * (0.65 + t * 0.45),
      );
      grad.addColorStop(0, `rgba(255, 244, 214, ${0.82 * t})`);
      grad.addColorStop(0.35, `rgba(249, 115, 22, ${0.46 * t})`);
      grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(this.flashX, this.flashY, 100, 0, Math.PI * 2);
      ctx.fill();

      // Crisp cyan-white tracer streak straight from muzzle to center aim
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      ctx.strokeStyle = `rgba(103, 232, 249, ${0.88 * t})`;
      ctx.lineWidth = 2.6 * t + 0.8;
      ctx.beginPath();
      ctx.moveTo(this.flashX, this.flashY);
      ctx.lineTo(cx, cy);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 255, 255, ${0.95 * t})`;
      ctx.lineWidth = 1.1 * t;
      ctx.beginPath();
      ctx.moveTo(this.flashX, this.flashY);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.restore();
    }

    // Update & draw pooled particles
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }

      const ratio = 1 - p.life / p.maxLife;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;

      if (p.kind === 'smoke') {
        p.vx *= 0.96;
        p.vy *= 0.97;
        p.size += dt * 34;
        ctx.fillStyle = `rgba(226, 232, 240, ${p.alpha * ratio})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'spark') {
        p.vx *= 0.92;
        p.vy *= 0.92;
        ctx.strokeStyle = `rgba(254, 240, 138, ${p.alpha * ratio})`;
        ctx.lineWidth = p.size * ratio;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.028, p.y - p.vy * 0.028);
        ctx.stroke();
      } else if (p.kind === 'casing') {
        p.vy += 1080 * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = `rgba(217, 164, 65, ${Math.min(1, ratio * 1.8)})`;
        ctx.fillRect(-p.size * 0.52, -p.size * 0.24, p.size * 1.04, p.size * 0.48);
        ctx.fillStyle = `rgba(254, 243, 199, ${Math.min(1, ratio * 1.8)})`;
        ctx.fillRect(-p.size * 0.35, -p.size * 0.14, p.size * 0.6, p.size * 0.14);
        ctx.restore();
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
    this.resizeObserver.disconnect();
  }
}
