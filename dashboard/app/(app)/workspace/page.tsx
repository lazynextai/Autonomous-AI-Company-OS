"use client";

import { useRef, useState } from "react";
import { ArrowRight, ClipboardList, ShieldCheck, SendToBack } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import { agencyOrigin, practice } from "@/lib/workspace";

const dedicated = agencyOrigin(process.env.NEXT_PUBLIC_AGENCY_HOST);
const steps = [
  {
    title: "Finish the privacy review",
    text: "Confirm that required reporting is complete and decide what can be stored. Keep private records separate.",
    Icon: ClipboardList,
  },
  {
    title: "Get written permission",
    text: "Agree which private form to check, when to stop and when to erase test records. Do not enter a customer’s details here.",
    Icon: ShieldCheck,
  },
  {
    title: "Check before handover",
    text: "Ask an independent reviewer to match each saved test address with the one typed. Hold the handover if the test list is incomplete or has changed.",
    Icon: SendToBack,
  },
];

export default function WorkspacePage() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function open(view: "practice" | "prepare" | "agency") {
    const agency = view === "agency";
    const target = agency ? dedicated : practice;
    if (!target) return;
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const pass = await fetch("/api/workspace", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "x-workspace-action": agency ? "open-agency" : "open" },
      });
      if (pass.status === 401) {
        setError("Only the company owner can open this area.");
        return;
      }
      if (!pass.ok) throw Error();
      const { code } = await pass.json();
      if (!/^[a-f0-9]{64}$/.test(code)) throw Error();
      const session = await fetch(target + "/api/open", {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        redirect: "error",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ code }),
      });
      if (!session.ok || !(await session.json()).ok) throw Error();
      window.location.assign(target + (view === "prepare" ? "/#first-agency" : "/"));
    } catch {
      setError("We couldn’t open the workspace. Check your owner sign-in and try again in a minute.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 text-fg">
      <PageHeader
        title="Client workspace"
        subtitle="Prepare for your first agency and keep practice work separate."
      />
      <Card className="space-y-5">
        <h2 className="text-lg font-semibold">Customer access is closed in the practice workspace</h2>
        <p className="text-sm opacity-85">
          Only you can open it. Use the checklist to plan a review without inviting anyone. Your choices stay
          on this device. Sign out of the workspace separately when you finish.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            className="inline-flex items-center gap-2 rounded-lg bg-[#075cd6] text-white font-semibold py-3 px-5 disabled:opacity-60"
            disabled={pending}
            onClick={() => open("prepare")}
          >
            {pending ? "Opening…" : "Prepare for first agency"} <ArrowRight aria-hidden="true" size={17} />
          </button>
          <button
            type="button"
            onClick={() => open("practice")}
            disabled={pending}
            className="rounded-lg border border-current font-semibold py-3 px-5 disabled:opacity-60"
          >
            Open workspace
          </button>
          {dedicated && (
            <button
              type="button"
              onClick={() => open("agency")}
              disabled={pending}
              className="rounded-lg border border-current font-semibold py-3 px-5 disabled:opacity-60"
            >
              Open separate agency workspace
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium">
            {error}
          </p>
        )}
        <p className="text-sm">
          <a className="text-accentSoft underline" rel="noreferrer" href="https://lazynext.com/retry">
            See how a repair can break a different signup
          </a>{" · "}
          <a className="text-accentSoft underline" rel="noreferrer" href="https://lazynext.com/retry#saved-order">
            Replay a saved practice order on this device
          </a>{" · "}
          <a className="text-accentSoft underline" rel="noreferrer" href="https://lazynext.com/handover#address-check">
            Try an address mix-up
          </a>{" · "}
          <a className="text-accentSoft underline" href="https://lazynext.com/replay">
            Try eight repair decisions with invented records
          </a>{" · "}
          <a className="text-accentSoft underline" href="https://lazynext.com/pilot">
            Preview the public planning checklist
          </a>
        </p>
      </Card>
      <ol className="grid md:grid-cols-3 gap-4">
        {steps.map(({ title, text, Icon }, i) => (
          <li key={title}>
            <Card className="space-y-3 h-full">
              <Icon aria-hidden="true" className="text-accentSoft" size={24} />
              <h2 className="font-semibold">
                {i + 1}. {title}
              </h2>
              <p className="text-sm leading-relaxed opacity-85">{text}</p>
            </Card>
          </li>
        ))}
      </ol>
      <p className="text-sm opacity-80 leading-relaxed">
        Signup form checks use the private practice site. Do not enter private customer details or sign-in
        information. Messages, payments and live releases stay off.
      </p>
    </div>
  );
}
