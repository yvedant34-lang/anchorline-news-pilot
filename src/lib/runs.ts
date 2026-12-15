// Job wrapper: takes the lease lock, writes a runs row, records errors in plain English.
import "server-only";
import { randomUUID } from "node:crypto";
import { db, must } from "@/lib/db";

export interface JobContext {
  runId: number;
  counts: Record<string, number>;
  notes: string[];
  count(key: string, n?: number): void;
  note(msg: string): void;
  /** Milliseconds left before the job should stop starting new work (Vercel kills it at 300 s). */
  timeLeftMs(): number;
}

const JOB_BUDGET_MS = 270_000;

export interface JobResult {
  status: "ok" | "error" | "skipped";
  message: string;
  counts: Record<string, number>;
}

/**
 * Runs `fn` while holding the named lock. Jobs that touch orders share the "trading" lock so
 * two of them can never place or cancel orders at the same time.
 */
export async function runJob(job: string, lockName: string, leaseSeconds: number, fn: (ctx: JobContext) => Promise<string>): Promise<JobResult> {
  const holder = randomUUID();
  const startedAt = Date.now();
  const run = must(await db().from("runs").insert({ job }).select("id").single(), "starting run");
  const counts: Record<string, number> = {};
  const notes: string[] = [];
  const ctx: JobContext = {
    runId: run.id,
    counts,
    notes,
    count: (k, n = 1) => { counts[k] = (counts[k] ?? 0) + n; },
    note: (m) => { notes.push(m); },
    timeLeftMs: () => JOB_BUDGET_MS - (Date.now() - startedAt),
  };

  const got = must(await db().rpc("acquire_lock", { p_name: lockName, p_holder: holder, p_seconds: leaseSeconds }), "taking lock");
  if (!got) {
    const message = `Skipped: another ${lockName} job is still running.`;
    await finish(run.id, "skipped", counts, message, null);
    return { status: "skipped", message, counts };
  }

  try {
    const summary = await fn(ctx);
    const message = [summary, ...notes].filter(Boolean).join(" ");
    await finish(run.id, "ok", counts, message, null);
    return { status: "ok", message, counts };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    const message = [`Stopped with an error: ${err}`, ...notes].join(" ");
    await finish(run.id, "error", counts, message, err);
    return { status: "error", message, counts };
  } finally {
    await db().rpc("release_lock", { p_name: lockName, p_holder: holder });
  }
}

async function finish(id: number, status: string, counts: Record<string, number>, message: string, errors: string | null) {
  await db().from("runs").update({ status, counts, message: message.slice(0, 4000), errors, finished_at: new Date().toISOString() }).eq("id", id);
}
