import React, { useEffect, useRef } from 'react';
import type { ThemeId } from '../stores/appStore';

interface AmbientCanvasProps {
  theme: ThemeId;
}

interface Particle {
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  angle: number;
  phase: number;
  speed: number;
  colorIndex: number;
  elongated: boolean;
}

export const AmbientCanvas: React.FC<AmbientCanvasProps> = ({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 经典 Apple 纯净白/黑主题不渲染背景粒子，保持绝对干净无干扰
    if (theme === 'apple-light' || theme === 'apple-dark') {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const count = theme === 'starlight' ? 120 : theme === 'noel' ? 42 : theme === 'vermilion' ? 24 : 28;
    const particles: Particle[] = Array.from({ length: count }, (_, idx) => {
      const startX = Math.random() * width;
      const startY = Math.random() * height;
      return {
        baseX: startX,
        baseY: startY,
        x: startX,
        y: startY,
        vx: (Math.random() - 0.5) * (theme === 'starlight' ? 0.3 : 0.25),
        vy: theme === 'starlight' ? 0.45 + Math.random() * 0.95 : 0.22 + Math.random() * 0.35,
        size:
          theme === 'starlight'
            ? 1.1 + Math.random() * 2.8
            : theme === 'vermilion'
              ? 1.5 + Math.random() * 1.8
              : 1 + Math.random() * 2,
        alpha:
          theme === 'starlight'
            ? 0.32 + Math.random() * 0.58
            : theme === 'vermilion'
              ? 0.32 + Math.random() * 0.35
              : 0.14 + Math.random() * 0.28,
        angle: Math.random() * Math.PI,
        phase: Math.random() * Math.PI * 2,
        speed: 0.0005 + Math.random() * 0.0005,
        colorIndex: idx % 4,
        elongated: idx % 2 === 0,
      };
    });

    interface VortexDot {
      arm: number;
      radiusNorm: number;
      angleOffset: number;
      size: number;
      alpha: number;
      twinklePhase: number;
    }
    const vortexDots: VortexDot[] =
      theme === 'starlight'
        ? Array.from({ length: 620 }, (_, i) => {
            const radiusNorm = 0.06 + Math.pow(Math.random(), 0.72) * 0.94;
            return {
              arm: i % 5,
              radiusNorm,
              angleOffset: (Math.random() - 0.5) * (0.42 + radiusNorm * 0.55),
              size: 0.5 + Math.random() * 1.4,
              alpha: (0.14 + Math.random() * 0.48) * (1 - radiusNorm * 0.55),
              twinklePhase: Math.random() * Math.PI * 2,
            };
          })
        : [];

    const drawCornerFrost = () => {
      if (theme !== 'snow') return;
      ctx.save();
      let seed = 4219;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      const drawCrystal = (
        x: number,
        y: number,
        len: number,
        angle: number,
        depth: number,
        alpha: number
      ) => {
        if (depth <= 0 || len < 3.5) return;
        const mx = x + Math.cos(angle + (rand() - 0.5) * 0.22) * (len * 0.5);
        const my = y + Math.sin(angle + (rand() - 0.5) * 0.22) * (len * 0.5);
        const x2 = x + Math.cos(angle) * len;
        const y2 = y + Math.sin(angle) * len;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(mx, my, x2, y2);
        ctx.strokeStyle = `rgba(138, 182, 226, ${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.28, depth * 0.19);
        ctx.stroke();

        const branches = depth >= 3 ? 3 : 2;
        for (let i = 1; i <= branches; i++) {
          const t = (i / 3.4) * (0.85 + rand() * 0.25);
          if (t > 0.96) continue;
          const bx = x + (x2 - x) * t;
          const by = y + (y2 - y) * t;
          if (rand() > 0.24) {
            drawCrystal(bx, by, len * 0.38 * (1 - t * 0.35), angle + 0.75, depth - 1, alpha * 0.7);
          }
          if (rand() > 0.24) {
            drawCrystal(bx, by, len * 0.38 * (1 - t * 0.35), angle - 0.75, depth - 1, alpha * 0.7);
          }
        }
      };

      // 右上角与右下角有机分形窗霜
      for (let i = 0; i < 9; i++) {
        drawCrystal(width - rand() * 140, 0, 48 + rand() * 75, Math.PI * (0.55 + rand() * 0.35), 3, 0.32);
      }
      for (let i = 0; i < 7; i++) {
        drawCrystal(width - rand() * 120, height, 42 + rand() * 68, -Math.PI * (0.55 + rand() * 0.35), 3, 0.28);
      }
      // 角落微粒霜尘
      for (let i = 0; i < 200; i++) {
        const r = Math.pow(rand(), 1.8) * 280;
        const a = Math.PI * 0.5 + rand() * Math.PI * 0.5;
        ctx.fillStyle = `rgba(142, 186, 230, ${((1 - r / 280) * 0.32).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(width + Math.cos(a) * r, Math.sin(a) * r, 0.45 + rand() * 0.95, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const drawStarlightVortex = (now: number) => {
      if (theme !== 'starlight' || vortexDots.length === 0) return;
      ctx.save();
      const cx = width * 0.54;
      const cy = height * 0.78;
      const rx = Math.max(width * 0.52, 420);
      const ry = Math.max(height * 0.24, 150);

      const floorGlow = ctx.createRadialGradient(cx, cy, 10, cx, cy, rx * 0.85);
      floorGlow.addColorStop(0, 'rgba(200, 218, 248, 0.11)');
      floorGlow.addColorStop(0.5, 'rgba(140, 162, 198, 0.04)');
      floorGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = floorGlow;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry * 1.25, 0, 0, Math.PI * 2);
      ctx.fill();

      for (const d of vortexDots) {
        const spiralAngle =
          (d.arm * Math.PI * 2) / 5 + d.radiusNorm * 5.2 + d.angleOffset;
        const x = cx + Math.cos(spiralAngle) * d.radiusNorm * rx;
        const y = cy + Math.sin(spiralAngle) * d.radiusNorm * ry;
        if (x < -10 || x > width + 10 || y < -10 || y > height + 10) continue;

        const twinkle = 0.65 + 0.35 * Math.sin(now * 0.0018 + d.twinklePhase);
        const depthScale = 0.72 + (Math.sin(spiralAngle) + 1) * 0.24;
        const a = d.alpha * twinkle * depthScale;
        ctx.fillStyle = `rgba(224, 236, 255, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, d.size * depthScale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      drawCornerFrost();
      drawStarlightVortex(now);

      for (const p of particles) {
        let drawAlpha = p.alpha;

        if (theme === 'starlight') {
          // 轻柔左右微摆的自然落雪
          p.x += p.vx + Math.sin(now * 0.0009 + p.phase) * 0.22;
          p.y += p.vy;
          if (p.x < -12) p.x = width + 12;
          if (p.x > width + 12) p.x = -12;
          if (p.y > height + 12) {
            p.y = -12;
            p.x = Math.random() * width;
          }
        } else if (theme === 'snow' || theme === 'noel') {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < -10) p.x = width + 10;
          if (p.x > width + 10) p.x = -10;
          if (p.y < -10) p.y = height + 10;
          if (p.y > height + 10) p.y = -10;
        } else {
          // 宣纸墨点 & 天体星芒：原地小范围柔和浮动 + 呼吸感透明
          const wave = Math.sin(now * p.speed + p.phase);
          p.x = p.baseX + Math.cos(now * p.speed * 0.7 + p.phase) * 2.5;
          p.y = p.baseY + wave * 6;
          drawAlpha = p.alpha * (0.65 + 0.35 * (wave * 0.5 + 0.5));
        }

        ctx.save();
        ctx.translate(p.x, p.y);

        if (theme === 'astrolabe') {
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = `rgba(245, 245, 247, ${drawAlpha})`;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        } else if (theme === 'snow') {
          ctx.fillStyle = `rgba(0, 113, 227, ${drawAlpha * 0.7})`;
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.75, 0, Math.PI * 2);
          ctx.fill();
        } else if (theme === 'vermilion') {
          const vermilionPalette = [
            `rgba(184, 29, 36, ${drawAlpha})`,
            `rgba(198, 164, 108, ${drawAlpha})`,
            `rgba(43, 40, 39, ${drawAlpha * 0.78})`,
            `rgba(214, 207, 197, ${drawAlpha})`,
          ];
          ctx.rotate(p.angle);
          ctx.fillStyle = vermilionPalette[p.colorIndex];
          ctx.beginPath();
          ctx.ellipse(
            0,
            0,
            p.elongated ? p.size * 1.45 : p.size,
            p.size,
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();
        } else if (theme === 'starlight') {
          const isBokeh = p.size > 2.2;
          if (isBokeh) {
            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 1.5);
            g.addColorStop(0, `rgba(245, 250, 255, ${(drawAlpha * 0.85).toFixed(3)})`);
            g.addColorStop(1, 'rgba(220, 236, 255, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 1.5, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = `rgba(236, 244, 255, ${Math.min(1, drawAlpha * 1.1).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.72, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${drawAlpha})`;
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.8, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        opacity:
          theme === 'vermilion'
            ? 0.42
            : theme === 'snow'
              ? 0.55
              : 0.58,
        pointerEvents: 'none',
      }}
    />
  );
};
