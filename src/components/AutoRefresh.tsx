"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-reads the page data every 30 seconds so new trades and job runs appear without a reload. */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
