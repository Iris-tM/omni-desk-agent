import React, { useEffect, useRef } from 'react';
import type { ThemeId } from '../stores/appStore';

interface HeroEmblemProps {
  theme: ThemeId;
  size?: number;
}

/* 04 圣诞松影 — 四层发丝线圣诞树（参考 theme-showcase.html #noelTreeShape） */
const NoelTree: React.FC = () => (
  <g strokeLinejoin="miter">
    <line x1="260" y1="114" x2="260" y2="398" stroke="#4EA37F" strokeWidth="0.75" opacity="0.7" />
    <polygon points="260,118 220,186 300,186" fill="rgba(78,163,127,0.08)" stroke="#7CC9A7" strokeWidth="0.9" />
    <polygon points="260,164 202,246 318,246" fill="rgba(78,163,127,0.07)" stroke="#7CC9A7" strokeWidth="0.9" />
    <polygon points="260,218 182,306 338,306" fill="rgba(78,163,127,0.06)" stroke="#7CC9A7" strokeWidth="0.9" />
    <polygon points="260,274 162,366 358,366" fill="rgba(78,163,127,0.05)" stroke="#7CC9A7" strokeWidth="0.9" />
    <circle cx="220" cy="186" r="2.2" fill="#D93848" />
    <circle cx="300" cy="186" r="2.2" fill="#E5C98B" />
    <circle cx="202" cy="246" r="2.2" fill="#E5C98B" />
    <circle cx="318" cy="246" r="2.2" fill="#D93848" />
    <circle cx="182" cy="306" r="2.4" fill="#D93848" />
    <circle cx="338" cy="306" r="2.4" fill="#E5C98B" />
    <path
      d="M 260 88 C 260 100, 263 104, 276 104 C 263 104, 260 108, 260 120 C 260 108, 257 104, 244 104 C 257 104, 260 100, 260 88 Z"
      fill="#F3DBB0"
    />
  </g>
);

/* 槲寄生 / 冬青小枝（叶片 + 红果 + 金果） */
const MistletoeSprig: React.FC<{ angle: number }> = ({ angle }) => (
  <g transform={`rotate(${angle} 260 248)`}>
    <path d="M 260 80 Q 272 72 280 78 Q 272 86 260 80 Z" fill="rgba(78, 163, 127, 0.22)" stroke="#5FB892" strokeWidth="0.7" />
    <circle cx="261" cy="79" r="2.1" fill="#D93848" />
    <circle cx="265" cy="82" r="1.4" fill="#E5C98B" />
  </g>
);

const WREATH_ANGLES = Array.from({ length: 12 }, (_, i) => i * 30);

/* 05 星尘圣诞 — 3D 银白粒子圣诞树 + 螺旋光带 + 红金挂饰 + 璀璨顶星（纯 Canvas 代码生成） */
const StarlightTreeCanvas: React.FC<{ size: number }> = ({ size }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dim = Math.max(size, 260);
    canvas.width = Math.floor(dim * dpr);
    canvas.height = Math.floor(dim * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let seed = 20261225;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    interface TreeParticle {
      y: number;
      r: number;
      angle: number;
      size: number;
      alpha: number;
      phase: number;
      twinkleSpeed: number;
      tint: 'white' | 'ice' | 'silver';
    }

    interface Ornament {
      y: number;
      r: number;
      angle: number;
      size: number;
      kind: 'gold' | 'red' | 'bell';
    }

    // 1. Conical layered pine-tree particles
    const treeParticles: TreeParticle[] = [];
    const particleCount = 1250;
    for (let i = 0; i < particleCount; i++) {
      const y = Math.pow(rand(), 0.72);
      const tierWave = 1 + 0.14 * Math.sin(y * Math.PI * 14) * (0.35 + y * 0.65);
      const maxR = (0.04 + y * 0.96) * tierWave;
      const radialBias = Math.pow(rand(), 0.42);
      const r = maxR * radialBias;
      const angle = rand() * Math.PI * 2;
      const tintRoll = rand();
      treeParticles.push({
        y,
        r,
        angle,
        size: 0.45 + rand() * 1.45,
        alpha: 0.28 + rand() * 0.72,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.0018 + rand() * 0.0035,
        tint: tintRoll < 0.62 ? 'white' : tintRoll < 0.88 ? 'ice' : 'silver',
      });
    }

    // 2. Ornaments (warm gold & crimson spheres + delicate gold bells)
    const ornaments: Ornament[] = [
      { y: 0.24, r: 0.27, angle: 0.9, size: 2.3, kind: 'gold' },
      { y: 0.36, r: 0.41, angle: 2.6, size: 2.6, kind: 'red' },
      { y: 0.44, r: 0.48, angle: 4.8, size: 2.7, kind: 'gold' },
      { y: 0.52, r: 0.56, angle: 1.5, size: 3.1, kind: 'bell' },
      { y: 0.58, r: 0.62, angle: 3.4, size: 2.9, kind: 'red' },
      { y: 0.66, r: 0.71, angle: 5.7, size: 3.1, kind: 'gold' },
      { y: 0.72, r: 0.76, angle: 0.6, size: 3.2, kind: 'red' },
      { y: 0.77, r: 0.82, angle: 2.3, size: 3.5, kind: 'bell' },
      { y: 0.83, r: 0.87, angle: 4.1, size: 3.2, kind: 'gold' },
      { y: 0.88, r: 0.92, angle: 5.2, size: 3.0, kind: 'red' },
      { y: 0.92, r: 0.62, angle: 1.8, size: 3.3, kind: 'gold' },
      { y: 0.94, r: 0.96, angle: 3.1, size: 2.8, kind: 'red' },
    ];

    const ribbonTurns = 5.4;
    const ribbonSamples = 260;

    let rafId = 0;
    const cx = dim * 0.5;
    const topY = dim * 0.14;
    const treeH = dim * 0.72;
    const baseRadius = dim * 0.34;
    const tiltY = 0.26;

    const project = (normY: number, normR: number, angle: number) => {
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const px = cx + cosA * normR * baseRadius;
      const py = topY + normY * treeH + sinA * normR * baseRadius * tiltY;
      const depth = sinA;
      const scale = 0.84 + (depth + 1) * 0.16;
      return { x: px, y: py, depth, scale };
    };

    const drawStar = (x: number, y: number, now: number) => {
      const pulse = 0.9 + 0.14 * Math.sin(now * 0.0024);
      ctx.save();
      ctx.translate(x, y);

      const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, dim * 0.095 * pulse);
      halo.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      halo.addColorStop(0.28, 'rgba(218, 232, 255, 0.45)');
      halo.addColorStop(1, 'rgba(218, 232, 255, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, dim * 0.095 * pulse, 0, Math.PI * 2);
      ctx.fill();

      const rayH = dim * 0.115 * pulse;
      const rayV = dim * 0.085 * pulse;
      const hGrad = ctx.createLinearGradient(-rayH, 0, rayH, 0);
      hGrad.addColorStop(0, 'rgba(255,255,255,0)');
      hGrad.addColorStop(0.5, 'rgba(255,255,255,0.92)');
      hGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = hGrad;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(-rayH, 0);
      ctx.lineTo(rayH, 0);
      ctx.stroke();

      const vGrad = ctx.createLinearGradient(0, -rayV, 0, rayV);
      vGrad.addColorStop(0, 'rgba(255,255,255,0)');
      vGrad.addColorStop(0.5, 'rgba(255,255,255,0.92)');
      vGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = vGrad;
      ctx.beginPath();
      ctx.moveTo(0, -rayV);
      ctx.lineTo(0, rayV);
      ctx.stroke();

      const outerR = dim * 0.036 * pulse;
      const innerR = outerR * 0.42;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? outerR : innerR;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const sx = Math.cos(a) * rad;
        const sy = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawRibbon = (rot: number, pass: 'back' | 'front') => {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < ribbonSamples; i++) {
        const t0 = i / ribbonSamples;
        const t1 = (i + 1) / ribbonSamples;
        const a0 = t0 * Math.PI * 2 * ribbonTurns + rot;
        const a1 = t1 * Math.PI * 2 * ribbonTurns + rot;
        const r0 = 0.04 + Math.pow(t0, 0.94) * 1.08;
        const r1 = 0.04 + Math.pow(t1, 0.94) * 1.08;
        const p0 = project(t0, r0, a0);
        const p1 = project(t1, r1, a1);
        const avgDepth = (p0.depth + p1.depth) * 0.5;
        if (pass === 'back' && avgDepth >= 0) continue;
        if (pass === 'front' && avgDepth < 0) continue;

        const baseAlpha = pass === 'front'
          ? 0.42 + avgDepth * 0.48
          : 0.14 + (avgDepth + 1) * 0.18;
        const width = (0.75 + t0 * 1.55) * (pass === 'front' ? 1.15 : 0.72);

        ctx.strokeStyle = `rgba(210, 228, 255, ${(baseAlpha * 0.38).toFixed(3)})`;
        ctx.lineWidth = width * 3.1;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, baseAlpha).toFixed(3)})`;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    };

    const drawOrnament = (o: Ornament, rot: number) => {
      const p = project(o.y, o.r, o.angle + rot);
      const visAlpha = p.depth >= 0 ? 0.95 : 0.35 + (p.depth + 1) * 0.25;
      const r = o.size * p.scale * (dim / 260);
      ctx.save();
      ctx.globalAlpha = visAlpha;
      if (o.kind === 'bell') {
        ctx.strokeStyle = '#F2C572';
        ctx.fillStyle = 'rgba(242, 197, 114, 0.22)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r * 1.4);
        ctx.quadraticCurveTo(p.x + r * 1.25, p.y - r * 0.3, p.x + r * 1.35, p.y + r * 1.0);
        ctx.lineTo(p.x - r * 1.35, p.y + r * 1.0);
        ctx.quadraticCurveTo(p.x - r * 1.25, p.y - r * 0.3, p.x, p.y - r * 1.4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFE2A8';
        ctx.beginPath();
        ctx.arc(p.x, p.y + r * 1.15, r * 0.32, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const g = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.3, 0, p.x, p.y, r * 1.4);
        if (o.kind === 'gold') {
          g.addColorStop(0, '#FFF2C6');
          g.addColorStop(0.55, '#EBB146');
          g.addColorStop(1, 'rgba(235, 177, 70, 0)');
        } else {
          g.addColorStop(0, '#FF9A9E');
          g.addColorStop(0.55, '#DC3C42');
          g.addColorStop(1, 'rgba(220, 60, 66, 0)');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      ctx.clearRect(0, 0, dim, dim);
      const rot = now * 0.00032;

      const coreGrad = ctx.createRadialGradient(
        cx,
        topY + treeH * 0.56,
        dim * 0.02,
        cx,
        topY + treeH * 0.56,
        dim * 0.38
      );
      coreGrad.addColorStop(0, 'rgba(215, 232, 255, 0.16)');
      coreGrad.addColorStop(0.6, 'rgba(180, 205, 240, 0.05)');
      coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = coreGrad;
      ctx.fillRect(0, 0, dim, dim);

      drawRibbon(rot, 'back');

      for (const pt of treeParticles) {
        const p = project(pt.y, pt.r, pt.angle + rot);
        const twinkle = 0.55 + 0.45 * Math.sin(now * pt.twinkleSpeed + pt.phase);
        const depthFade = 0.42 + (p.depth + 1) * 0.29;
        const a = Math.min(1, pt.alpha * twinkle * depthFade);
        const pr = pt.size * p.scale * (dim / 280);

        if (pt.tint === 'white') {
          ctx.fillStyle = `rgba(255, 255, 255, ${a.toFixed(3)})`;
        } else if (pt.tint === 'ice') {
          ctx.fillStyle = `rgba(206, 224, 248, ${a.toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(176, 190, 210, ${(a * 0.85).toFixed(3)})`;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const o of ornaments) {
        drawOrnament(o, rot);
      }

      drawRibbon(rot, 'front');
      drawStar(cx, topY - dim * 0.015, now);

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        pointerEvents: 'none',
      }}
    />
  );
};

export const HeroEmblem: React.FC<HeroEmblemProps> = ({ theme, size = 180 }) => {
  if (theme === 'astrolabe') {
    return (
      <svg viewBox="0 0 520 520" width={size} height={size} fill="none" style={{ overflow: 'visible' }}>
        {/* 外层衬轨：虚线大圆 + 两段断弧（反向慢旋） */}
        <g className="pa-spin-reverse" stroke="#F5F5F7" opacity="0.22">
          <circle cx="260" cy="260" r="198" strokeWidth="0.55" strokeDasharray="2 10" />
          <path d="M 90 160 A 198 198 0 0 1 260 62" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.75" />
          <path d="M 430 360 A 198 198 0 0 1 260 458" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.75" />
        </g>
        {/* 倾斜透视椭圆星轨 + 行星（正向慢旋） */}
        <g className="pa-spin">
          <ellipse cx="260" cy="260" rx="205" ry="96" transform="rotate(-18 260 260)" stroke="#F5F5F7" strokeWidth="0.8" opacity="0.52" />
          <ellipse cx="260" cy="260" rx="176" ry="74" transform="rotate(14 260 260)" stroke="#A1A1A6" strokeWidth="0.65" opacity="0.48" />
          <circle cx="448" cy="196" r="2.6" fill="#FFFFFF" />
          <circle cx="96" cy="212" r="2" fill="#D2D2D7" />
        </g>
        {/* 中心十字星芒（呼吸脉动） */}
        <g className="pa-star-pulse">
          <line x1="214" y1="260" x2="306" y2="260" stroke="#FFFFFF" strokeWidth="1.1" />
          <line x1="260" y1="214" x2="260" y2="306" stroke="#FFFFFF" strokeWidth="1.1" />
          <circle cx="260" cy="260" r="4.5" fill="#FFFFFF" />
        </g>
      </svg>
    );
  }

  if (theme === 'snow') {
    const arms = [0, 60, 120, 180, 240, 300];
    return (
      <svg viewBox="0 0 200 200" width={size} height={size} fill="none" style={{ overflow: 'visible' }}>
        <g className="emblem-spin-cw">
          <polygon
            points="100,66 129,83 129,117 100,134 71,117 71,83"
            stroke="#0071E3"
            strokeWidth="0.75"
            opacity="0.48"
          />
          {arms.map((deg) => (
            <g key={deg} transform={`rotate(${deg} 100 100)`}>
              <line x1="100" y1="100" x2="100" y2="28" stroke="#1D1D1F" strokeWidth="0.85" strokeLinejoin="miter" />
              <polyline points="88,58 100,48 112,58" stroke="#6E6E73" strokeWidth="0.75" strokeLinejoin="miter" />
              <polyline points="92,42 100,34 108,42" stroke="#0071E3" strokeWidth="0.75" strokeLinejoin="miter" />
              <polygon points="100,22 103,28 100,33 97,28" fill="#0071E3" />
            </g>
          ))}
        </g>
      </svg>
    );
  }

  if (theme === 'vermilion') {
    return (
      <svg viewBox="0 0 520 520" width={size} height={size} fill="none" style={{ overflow: 'visible' }}>
        <g className="pa-spin-reverse" stroke="#1F1D1B">
          <circle cx="260" cy="260" r="172" strokeWidth="0.65" opacity="0.24" />
          <circle cx="260" cy="260" r="160" strokeWidth="0.5" strokeDasharray="2 8" opacity="0.22" />
          <path d="M 108 176 A 172 172 0 0 1 260 88" strokeWidth="1" opacity="0.45" />
          <path d="M 412 344 A 172 172 0 0 1 260 432" strokeWidth="1" opacity="0.45" />
        </g>
        <g className="pa-spin" stroke="#1F1D1B">
          <rect x="172" y="172" width="176" height="176" strokeWidth="0.7" opacity="0.32" />
          <rect x="172" y="172" width="176" height="176" transform="rotate(45 260 260)" strokeWidth="0.7" opacity="0.32" />
        </g>
        <g className="pa-star-pulse">
          <rect x="234" y="234" width="52" height="52" transform="rotate(45 260 260)" fill="#B81D24" />
          <rect x="240" y="240" width="40" height="40" transform="rotate(45 260 260)" fill="none" stroke="#FDFCF9" strokeWidth="0.85" />
          <circle cx="260" cy="260" r="2.4" fill="#FDFCF9" />
        </g>
      </svg>
    );
  }

  if (theme === 'apple-light' || theme === 'apple-dark') {
    const strokeMain = theme === 'apple-light' ? '#1d1d1f' : '#f5f5f7';
    const strokeSub = theme === 'apple-light' ? '#d1d1d6' : '#3a3a3c';
    const accentDot = theme === 'apple-light' ? '#5b8fd9' : '#7da6e0';
    return (
      <svg width={size} height={size} viewBox="0 0 520 520" fill="none" aria-hidden="true">
        <circle cx="260" cy="260" r="156" stroke={strokeSub} strokeWidth="0.9" />
        <circle cx="260" cy="260" r="112" stroke={strokeSub} strokeWidth="0.75" strokeDasharray="3 5" />
        <circle cx="260" cy="260" r="64" stroke={strokeMain} strokeWidth="1.1" opacity="0.75" />
        <circle cx="260" cy="260" r="5" fill={accentDot} />
      </svg>
    );
  }

  if (theme === 'starlight') {
    return (
      <div className="pa-starlight-emblem" style={{ width: size, height: size }}>
        <StarlightTreeCanvas size={size} />
      </div>
    );
  }

  // 04 圣诞松影 — 背景旋转槲寄生花环 + 3D Y 轴旋转圣诞树
  return (
    <div className="pa-noel" style={{ width: size, height: size }}>
      <svg className="pa-noel-backdrop" viewBox="0 0 520 520" fill="none">
        <g className="pa-spin-reverse pa-origin-wreath">
          <circle cx="260" cy="248" r="168" stroke="#4EA37F" strokeWidth="0.75" opacity="0.48" />
          {WREATH_ANGLES.map((a) => (
            <MistletoeSprig key={a} angle={a} />
          ))}
        </g>
        <line x1="112" y1="398" x2="408" y2="398" stroke="#7CC9A7" strokeWidth="0.7" opacity="0.42" />
      </svg>
      <div className="pa-noel-spinner">
        <svg className="pa-noel-plane" viewBox="0 0 520 520" fill="none">
          <NoelTree />
        </svg>
        <svg className="pa-noel-plane pa-noel-plane-b" viewBox="0 0 520 520" fill="none" opacity="0.78">
          <NoelTree />
        </svg>
      </div>
    </div>
  );
};
