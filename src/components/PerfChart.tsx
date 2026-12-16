"use client";
// Portfolio vs S&P 500 since the start, % change, with each trade's entry and exit marked on the curve.
import { motion } from "motion/react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type Pt = { t: number; pf: number; spy: number | null };
export type Mark = { t: number; symbol: string; kind: "entry" | "exit" };

const fmt = (t: number) => new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function PerfChart({ points, marks, height = 280 }: { points: Pt[]; marks: Mark[]; height?: number }) {
  if (points.length < 2) return <p>The chart fills in as the account is valued every few minutes.</p>;
  const near = (t: number) => points.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b), points[0]);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.19, 1, 0.22, 1] }}>
      <div className="mb-3 flex gap-6 text-[12px] uppercase tracking-[0.12em]">
        <span className="flex items-center gap-2"><i className="inline-block h-[2px] w-5 bg-[#cbfffc]" />Portfolio</span>
        <span className="flex items-center gap-2"><i className="inline-block h-[2px] w-5 bg-[#707777]" />S&amp;P 500</span>
        <span className="flex items-center gap-2"><i className="inline-block h-2 w-2 rounded-full bg-[#fde9ff]" />Trade</span>
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
          <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} scale="time" tickFormatter={(t) => new Date(t).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })} stroke="#707777" tick={{ fontSize: 11, fill: "#bbc7c6" }} tickLine={false} axisLine={false} minTickGap={40} />
          <YAxis tickFormatter={(v) => `${v.toFixed(1)}%`} stroke="#707777" tick={{ fontSize: 11, fill: "#bbc7c6" }} tickLine={false} axisLine={false} width={56} />
          <Tooltip contentStyle={{ background: "#011d1c", border: "0", borderRadius: 6, color: "#edfffe", fontSize: 12 }} labelFormatter={(t) => fmt(Number(t))} formatter={(v, n) => [`${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`, n === "pf" ? "Portfolio" : "S&P 500"]} />
          <Line dataKey="spy" stroke="#707777" strokeWidth={1.5} dot={false} connectNulls isAnimationActive />
          <Line dataKey="pf" stroke="#cbfffc" strokeWidth={2} dot={false} isAnimationActive />
          {marks.map((m, i) => { const p = near(m.t); return <ReferenceDot key={i} x={p.t} y={p.pf} r={4} fill={m.kind === "entry" ? "#fde9ff" : "#012624"} stroke="#fde9ff" />; })}
        </LineChart>
      </ResponsiveContainer>
    </motion.div>
  );
}
