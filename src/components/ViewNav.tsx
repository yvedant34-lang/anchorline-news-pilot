import Link from "next/link";

const LINKS = [["Investment head", "/karthik"], ["Families", "/family"], ["Owner", "/anand"]] as const;

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-3 !text-white">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="10" fill="none" stroke="#cbfffc" strokeWidth="1.2" /><circle cx="11" cy="11" r="4" fill="#fde9ff" /></svg>
      <span className="text-[15px] font-medium tracking-[-0.02em]">Anchorline</span>
    </Link>
  );
}

export function ViewNav({ active }: { active?: string }) {
  return (
    <nav className="grid h-20 grid-cols-[1fr_auto_1fr] items-center">
      <Logo />
      <div className="flex gap-6 text-[12px] uppercase tracking-[0.12em]">
        {LINKS.map(([t, href]) => <Link key={href} href={href} className={href === active ? "!text-white" : ""}>{t}</Link>)}
      </div>
      <span className="caption justify-self-end">Alpaca paper · live</span>
    </nav>
  );
}
