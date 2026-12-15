import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runNamedJob } from "@/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function same(a: string | null, b: string | undefined) {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Called by Supabase pg_cron (x-cron-secret) or by hand for a dry run (x-admin-secret). */
export async function POST(req: Request, { params }: { params: Promise<{ job: string }> }) {
  const ok = same(req.headers.get("x-cron-secret"), process.env.CRON_SECRET) || same(req.headers.get("x-admin-secret"), process.env.ADMIN_SECRET);
  if (!ok) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const { job } = await params;
  const result = await runNamedJob(job);
  if (!result) return NextResponse.json({ error: "unknown job" }, { status: 404 });
  return NextResponse.json(result);
}
