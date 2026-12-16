"use client";
// Limit radar: the investment head drags each spoke to set a limit. Nothing changes from the web
// page itself. The brief makes email from squad_1 the only way to change the pilot, so the radar
// writes that email: "Send to the pilot" opens a pre-filled message to the pilot's address, and the
// pilot applies it only after it arrives from Karthik's verified address, within the allowed ranges.
import { useMemo, useRef, useState } from "react";

export type Axis = { key: string; label: string; unit: string; lo: number; hi: number; step: number; value: number; phrase: string };

const SIZE = 460, C = SIZE / 2, R = 170;

export function LimitRadar({ axes, to }: { axes: Axis[]; to: string }) {
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(axes.map((a) => [a.key, a.value])));
  const [drag, setDrag] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
  const frac = (a: Axis, v: number) => (v - a.lo) / (a.hi - a.lo);
  const point = (i: number, f: number) => [C + Math.cos(angle(i)) * R * f, C + Math.sin(angle(i)) * R * f] as const;
  const snap = (a: Axis, v: number) => Math.min(a.hi, Math.max(a.lo, Math.round(v / a.step) * a.step));

  const move = (e: React.PointerEvent) => {
    if (!drag || !svg.current) return;
    const i = axes.findIndex((a) => a.key === drag);
    const a = axes[i];
    const box = svg.current.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * SIZE - C, y = ((e.clientY - box.top) / box.height) * SIZE - C;
    const along = (x * Math.cos(angle(i)) + y * Math.sin(angle(i))) / R; // projection onto the spoke
    setVals((v) => ({ ...v, [a.key]: snap(a, a.lo + Math.min(1, Math.max(0, along)) * (a.hi - a.lo)) }));
  };
  const key = (a: Axis) => (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    setVals((v) => ({ ...v, [a.key]: snap(a, v[a.key] + d * a.step) }));
  };

  const changed = axes.filter((a) => vals[a.key] !== a.value);
  const poly = (get: (a: Axis) => number) => axes.map((a, i) => point(i, frac(a, get(a))).join(",")).join(" ");
  const fmt = (a: Axis, v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}${a.unit}`;
  const mailto = useMemo(() => {
    const body = ["Please change the pilot's conditions:", "", ...changed.map((a) => `- ${a.phrase} to ${fmt(a, vals[a.key])} (now ${fmt(a, a.value)}).`)].join("\n");
    return `mailto:${to}?subject=${encodeURIComponent("Change to the pilot's limits")}&body=${encodeURIComponent(body)}`;
  }, [changed, vals, to]);

  return (
    <div className="grid items-center gap-10 lg:grid-cols-[460px_1fr]">
      <svg ref={svg} viewBox={`0 0 ${SIZE} ${SIZE}`} className="w-full max-w-[460px] touch-none select-none" onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)} role="group" aria-label="Limit radar">
        {[0.25, 0.5, 0.75, 1].map((f) => <polygon key={f} points={axes.map((_, i) => point(i, f).join(",")).join(" ")} fill="none" stroke="rgba(255,255,255,0.1)" />)}
        {axes.map((a, i) => { const [x, y] = point(i, 1); return <line key={a.key} x1={C} y1={C} x2={x} y2={y} stroke="rgba(255,255,255,0.1)" />; })}
        <polygon points={poly((a) => a.value)} fill="none" stroke="#bbc7c6" strokeDasharray="3 4" strokeOpacity="0.6" />
        <polygon points={poly((a) => vals[a.key])} fill="rgba(0,130,124,0.22)" stroke="#cbfffc" strokeWidth="1.5" />
        {axes.map((a, i) => {
          const [lx, ly] = point(i, 1.17);
          const [hx, hy] = point(i, frac(a, vals[a.key]));
          const moved = vals[a.key] !== a.value;
          return (
            <g key={a.key}>
              <text x={lx} y={ly - 6} textAnchor="middle" fill="#bbc7c6" fontSize="10" letterSpacing="1.5">{a.label.toUpperCase()}</text>
              <text x={lx} y={ly + 10} textAnchor="middle" fill={moved ? "#fde9ff" : "#ffffff"} fontSize="14" fontWeight="500">{fmt(a, vals[a.key])}</text>
              <circle cx={hx} cy={hy} r="14" fill="transparent" className="cursor-grab" onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); setDrag(a.key); }} />
              <circle cx={hx} cy={hy} r={drag === a.key ? 7 : 5} fill={moved ? "#fde9ff" : "#cbfffc"} pointerEvents="none" />
              <circle cx={hx} cy={hy} r="12" fill="none" stroke="transparent" tabIndex={0} role="slider" aria-label={a.label} aria-valuemin={a.lo} aria-valuemax={a.hi} aria-valuenow={vals[a.key]} onKeyDown={key(a)} className="outline-none focus:stroke-[#fde9ff]" />
            </g>
          );
        })}
      </svg>

      <div>
        <p className="label">Proposed changes</p>
        {changed.length === 0 ? (
          <p className="mt-4 max-w-[420px]">Drag a point along its spoke, or focus it and use the arrow keys. The dashed outline is what the pilot runs on now.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {changed.map((a) => (
              <li key={a.key} className="flex justify-between gap-6 border-b border-mist pb-2 text-[15px]">
                <span>{a.label}</span>
                <span className="num text-white">{fmt(a, a.value)} → <span className="text-[#fde9ff]">{fmt(a, vals[a.key])}</span></span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-8 flex flex-wrap gap-3">
          <a href={changed.length ? mailto : undefined} aria-disabled={!changed.length} className={`cta ${changed.length ? "" : "pointer-events-none opacity-40"}`}>Send to the pilot</a>
          <button type="button" className="ghost" onClick={() => setVals(Object.fromEntries(axes.map((a) => [a.key, a.value])))}>Reset</button>
        </div>
        <p className="mt-6 max-w-[460px] text-[13px]">This opens an email to the pilot. It takes effect only when sent from squad_1@pg27.mesaschool.co, is applied within about 10 minutes, and is confirmed by reply. Open trades are adjusted or sold to fit the new limits.</p>
      </div>
    </div>
  );
}
