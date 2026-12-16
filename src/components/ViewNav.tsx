import Link from "next/link";

const LINKS = [["Home", "/"], ["Investment head", "/karthik"], ["Families", "/family"], ["Owner", "/anand"]] as const;

export function ViewNav({ active }: { active: string }) {
  return (
    <nav className="flex flex-wrap items-center gap-6 py-6 text-[14px] font-semibold uppercase tracking-[0.025em]">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 14H1z" fill="#8052ff" /></svg>
      {LINKS.map(([t, href]) => <Link key={href} href={href} className={href === active ? "!text-ink" : "!text-slate hover:!text-ink"}>{t}</Link>)}
    </nav>
  );
}
