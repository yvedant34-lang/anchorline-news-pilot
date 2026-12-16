"use client";
// DESIGN 12 particle sphere: a rotating orb of teal-cyan and white points that picks up lavender
// at its rim. Pure canvas, no data. Points sit on a Fibonacci lattice so the orb reads as engineered.
import { useEffect, useRef } from "react";

export function Sphere({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const N = 2400;
    const golden = Math.PI * (3 - Math.sqrt(5));
    const pts = Array.from({ length: N }, (_, i) => {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const t = golden * i;
      return { x: Math.cos(t) * r, y, z: Math.sin(t) * r, j: Math.random() };
    });
    let w = 0, h = 0, raf = 0;
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (time: number) => {
      ctx.clearRect(0, 0, w, h);
      const R = Math.min(w, h) * 0.36;
      const a = time / 9000, tilt = 0.38;
      const ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(tilt), st = Math.sin(tilt);
      for (const p of pts) {
        const breathe = 1 + 0.018 * Math.sin(time / 1300 + p.j * 6.28);
        const x1 = p.x * ca + p.z * sa, z1 = -p.x * sa + p.z * ca;
        const y2 = p.y * ct - z1 * st, z2 = p.y * st + z1 * ct;
        const depth = (z2 + 1) / 2;                       // 0 back, 1 front
        const rim = Math.sqrt(x1 * x1 + y2 * y2);         // 1 at the silhouette edge
        const px = w / 2 + x1 * R * breathe, py = h / 2 + y2 * R * breathe;
        const alpha = 0.12 + depth * 0.78;
        ctx.fillStyle = rim > 0.86 && p.j > 0.55 ? `rgba(253,233,255,${alpha})` : p.j > 0.7 ? `rgba(255,255,255,${alpha})` : `rgba(${Math.round(0 + 203 * depth)},${Math.round(130 + 125 * depth)},${Math.round(124 + 128 * depth)},${alpha})`;
        const s = 0.6 + depth * 1.3;
        ctx.fillRect(px, py, s, s);
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    size(); draw(0);
    const onResize = () => { size(); if (reduce) draw(0); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className={className} />;
}
