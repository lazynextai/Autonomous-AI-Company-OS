import Link from "next/link";
import { ArrowRight, ArrowUpRight, BookOpenCheck, ClipboardCheck, FileCheck2, LockKeyhole } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import { offering } from "@/lib/offering";

const examples = [
  { title: "Try an address mix-up", href: "/handover#address-check", icon: FileCheck2, body: "The totals and record numbers look right. See what happens when two saved addresses are exchanged." },
  { title: "See a repair", href: "/sample", icon: ClipboardCheck, body: "Compare the original and repaired forms. Both show a confirmation, but only one delivers both signups." },
  { title: "Check all six records", href: "/handover", icon: FileCheck2, body: "Try seven examples. Find the missing signup and the duplicate that hides it." },
  { title: "Compare the checks", href: "/benchmark", icon: BookOpenCheck, body: "See where a simpler checklist did just as well and where the evidence ran out." },
] as const;
const library = [
  ["Accessibility Checker", "https://checker.lazynext.com/", "Look for potential accessibility issues on an authorized page."],
  ["Copy checker", "https://slop.lazynext.com/", "Review example text before handing it over."],
  ["Review guide", "https://lazynext.com/docs", "Check supported forms and where a person needs to decide."],
  ["Project on GitHub", "https://github.com/lazynextai/Autonomous-AI-Company-OS", "Inspect the code and reproduce the examples."],
] as const;

export default function ProductsPage() {
  return (
    <div className="max-w-5xl">
      <PageHeader title={offering.name} subtitle={offering.mission} />
      <section className="rounded-2xl border border-accent/40 bg-accentBg p-5 sm:p-7 mb-6">
        <div className="flex items-center gap-2 text-xs font-semibold text-accentSoft">
          <LockKeyhole aria-hidden size={16} /> Customer access is closed
        </div>
        <h2 className="mt-3 text-xl font-bold text-fg">From a request to a reviewed repair</h2>
        <p className="mt-2 text-sm text-fg max-w-2xl leading-6">{offering.work}</p>
        <ol className="grid grid-cols-2 lg:grid-cols-4 gap-3 my-5">
          {["Agree on the request", "Record the repair", "Check the evidence", "Hand back the work"].map((text, index) => (
            <li className="rounded-xl bg-card border border-border p-3.5 text-sm font-medium text-fg" key={text}>
              <span className="block text-accentSoft font-mono text-xs mb-2">0{index + 1}</span>{text}
            </li>
          ))}
        </ol>
        <p className="text-sm mb-4 text-fg">Use invented examples only. Keep private details out of the practice workspace.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-3 items-center">
          <Link href="/workspace" className="inline-flex items-center gap-2 min-h-11 rounded-lg bg-accent px-4 py-2 text-white text-sm font-semibold">
            Prepare a review <ArrowRight aria-hidden size={16} />
          </Link>
          <Link href="/delivery" className="text-sm font-semibold underline underline-offset-4 text-accentSoft">Open release checks</Link>
        </div>
      </section>
      <h2 className="mb-3 text-lg font-semibold text-fg">Try the public examples</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        {examples.map(({title, href, icon: Icon, body}) => (
          <a key={href} href={"https://lazynext.com" + href} rel="noreferrer" target="_blank"
            className="block rounded-[14px] bg-card border border-border p-5 transition hover:border-accent">
            <Icon aria-hidden className="text-accentSoft mb-3" size={22} />
            <h3 className="font-semibold text-fg text-sm">{title} <ArrowUpRight aria-hidden className="inline" size={15} /></h3>
            <p className="text-sm mt-2 leading-6 text-muted">{body}</p>
          </a>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card>
          <h2 className="font-semibold text-fg">Proposed agency trial</h2>
          <p className="text-sm leading-6 text-fg mt-3">{offering.proposal}</p>
          <p className="text-sm leading-6 text-muted mt-2">No charge starts here. Before real work, confirm the privacy review, written permission for the exact preview and a separate reviewer.</p>
          <p className="text-sm mt-4"><Link href="/analytics" className="font-semibold text-accentSoft underline underline-offset-4">Review buyer evidence as owner</Link></p>
        </Card>
        <Card>
          <h2 className="font-semibold text-fg">Free tools and references</h2>
          <ul className="divide-y divide-border">
            {library.map(([title, href, body]) => (
              <li key={title} className="py-3 text-sm">
                <a href={href} target="_blank" rel="noreferrer" className="text-accentSoft font-semibold underline underline-offset-4">{title}</a>
                <p className="mt-1.5 text-muted">{body}</p>
              </li>
            ))}
          </ul>
          <Link href="/brain" className="text-accentSoft text-sm underline underline-offset-4">View separate maintenance records</Link>
        </Card>
      </div>
    </div>
  );
}
