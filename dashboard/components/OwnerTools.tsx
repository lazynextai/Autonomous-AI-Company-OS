"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CreditCard, PencilRuler, Rocket } from "lucide-react";

export const field =
  "block rounded-xl px-3 py-2.5 min-h-11 w-full bg-input border border-border text-base text-fg";
export const quiet = "text-sm leading-relaxed text-muted";
export const tag = "text-xs font-semibold tracking-widest uppercase text-accentSoft";
export const link = "text-accentSoft underline underline-offset-4 font-medium";

export function ToolNav() {
  const path = usePathname();
  const items = [
    { href: "/studio", name: "Studio", Icon: PencilRuler },
    { href: "/checkout-test", name: "Checkout tests", Icon: CreditCard },
    { href: "/deployments", name: "Releases", Icon: Rocket },
  ];
  return (
    <nav className="flex flex-wrap gap-1 mb-5" aria-label="Owner tools">
      {items.map(({ href, name, Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={path === href ? "page" : undefined}
          className={`flex gap-2 items-center text-sm font-semibold px-3 min-h-11 rounded-xl ${path === href ? "text-accentSoft bg-accentBg" : "text-muted hover:text-fg"}`}
        >
          <Icon size={16} aria-hidden="true" />
          {name}
        </Link>
      ))}
    </nav>
  );
}

export function ToolButton({
  primary,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex min-h-11 max-w-full items-center justify-center gap-2
    rounded-xl text-sm font-semibold px-4 py-2 disabled:opacity-50 disabled:cursor-default
    ${
      primary
        ? "bg-[#075bd3] text-white enabled:hover:bg-[#004bb3]"
        : "border border-border bg-input text-fg enabled:hover:border-accentSoft"
    } ${props.className ?? ""}`}
    />
  );
}

export function Panel({ title, children, label }: { title: string; children: ReactNode; label?: string }) {
  return (
    <section className="bg-card border border-border rounded-2xl p-4 sm:p-6 min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <div>
        {label && <p className={tag}>{label}</p>}
        <h2 className="text-xl font-semibold mt-1 tracking-tight">{title}</h2>
      </div>
      {children}
    </section>
  );
}

export function saveFile(name: string, content: string | Blob, type = "text/plain;charset=utf-8") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(typeof content === "string" ? new Blob([content], { type }) : content);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
