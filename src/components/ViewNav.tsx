import Link from "next/link";

const LINKS = [["Home", "/"], ["Investment head", "/karthik"], ["Families", "/family"], ["Owner", "/anand"]] as const;

export function ViewNav({ active }: { active: string }) {
  return (
    <nav className="flex h-[66px] flex-wrap items-center justify-between text-[12px]">
      <Link href="/" className="text-[16px]">anchorline news pilot</Link>
      <div className="flex gap-6 uppercase">
        {LINKS.slice(1).map(([t, href]) => <Link key={href} href={href} className={href === active ? "text-ink" : "text-slate"}>{t}</Link>)}
      </div>
    </nav>
  );
}
