"use client";
// DESIGN.md signature visual: a constellation of small outlined triangles forming a brain,
// with sparse ambient particles around it. Canvas only; no data, no network.
import { useEffect, useRef } from "react";

const COLORS = ["#8052ff", "#ffb829", "#15846e", "#d946ef", "#3b82f6", "#a78bfa", "#22d3ee"];

type P = { x: number; y: number; hx: number; hy: number; r: number; a: number; s: number; c: string; amb: boolean; ph: number };

function insideBrain(x: number, y: number): boolean {
  // Two overlapping lobes (cerebrum) plus a small cerebellum and stem, in unit space [-1,1].
  const lobe = (cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  const cerebrum = lobe(-0.18, -0.08, 0.62, 0.5) || lobe(0.22, -0.12, 0.6, 0.48) || lobe(0.02, 0.1, 0.72, 0.42);
  const cerebellum = lobe(0.42, 0.42, 0.26, 0.16);
  const stem = x > 0.12 && x < 0.28 && y > 0.3 && y < 0.72;
  // A shallow fissure between the hemispheres gives the folded look.
  const fissure = Math.abs(y + 0.1 - 0.18 * Math.sin(x * 6)) < 0.018 && x > -0.6 && x < 0.6;
  return (cerebrum || cerebellum || stem) && !fissure;
}

export function Brain() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, raf = 0;
    let pts: P[] = [];
    const build = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const scale = Math.min(w, h) * 0.48;
      pts = [];
      const n = w < 600 ? 1400 : 2600;
      while (pts.length < n) {
        const x = Math.random() * 2 - 1, y = Math.random() * 2 - 1;
        if (!insideBrain(x, y)) continue;
        const hx = w / 2 + x * scale, hy = h / 2 + y * scale;
        pts.push({ x: hx, y: hy, hx, hy, r: 1.6 + Math.random() * 2.6, a: Math.random() * Math.PI * 2, s: (Math.random() - 0.5) * 0.02, c: COLORS[(Math.random() * COLORS.length) | 0], amb: false, ph: Math.random() * 6.28 });
      }
      for (let i = 0; i < 180; i++) {
        const hx = Math.random() * w, hy = Math.random() * h;
        pts.push({ x: hx, y: hy, hx, hy, r: 1.4 + Math.random() * 2, a: Math.random() * 6.28, s: (Math.random() - 0.5) * 0.01, c: COLORS[(Math.random() * COLORS.length) | 0], amb: true, ph: Math.random() * 6.28 });
      }
    };
    const tri = (p: P, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = p.c;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const ang = p.a + (k * 2 * Math.PI) / 3;
        const px = p.x + Math.cos(ang) * p.r, py = p.y + Math.sin(ang) * p.r;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = 1;
      for (const p of pts) {
        p.a += p.s;
        const drift = p.amb ? 6 : 1.6;
        p.x = p.hx + Math.sin(t / 1400 + p.ph) * drift;
        p.y = p.hy + Math.cos(t / 1700 + p.ph) * drift;
        tri(p, p.amb ? 0.25 : 0.55 + 0.45 * Math.sin(t / 900 + p.ph) ** 2);
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    build();
    draw(0);
    const onResize = () => { build(); if (reduce) draw(0); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="h-[420px] w-full md:h-[620px]" />;
}
