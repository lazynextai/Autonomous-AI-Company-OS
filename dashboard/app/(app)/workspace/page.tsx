"use client";

import { useRef, useState } from "react";
import { ArrowRight, ClipboardList, ShieldCheck, SendToBack } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";

const workspace = "https://workspace.lazynext.com";
const steps = [
  {
    title: "Start a request",
    text: "Describe a job or create a private code for a customer. Codes are never emailed automatically.",
    Icon: ClipboardList,
  },
  {
    title: "Plan and review",
    text: "Set the limit, assign tasks and collect evidence. A separate reviewer checks a specific version.",
    Icon: ShieldCheck,
  },
  {
    title: "Hand over the work",
    text: "Share the reviewed version inside the job. The customer can accept it or ask for changes.",
    Icon: SendToBack,
  },
];

export default function WorkspacePage() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function open() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const pass = await fetch("/api/workspace", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "x-workspace-action": "open" },
      });
      if (pass.status === 401) {
        setError("Only the company owner can open this area. Guests can use the link below.");
        return;
      }
      if (!pass.ok) throw Error();
      const { code } = await pass.json();
      if (!/^[a-f0-9]{64}$/.test(code)) throw Error();
      const session = await fetch(workspace + "/api/open", {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        redirect: "error",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ code }),
      });
      if (!session.ok || !(await session.json()).ok) throw Error();
      window.location.assign(workspace + "/");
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
        subtitle="One place to manage a request from the first brief to a customer decision."
      />
      <Card className="space-y-5">
        <h2 className="text-lg font-semibold">Open as the company owner</h2>
        <p className="text-sm opacity-85">
          This opens a separate eight-hour session for your jobs. Sign out there when you finish, even if you also
          sign out here.
        </p>
        <button
          className="inline-flex items-center gap-2 rounded-lg bg-[#075cd6] text-white font-semibold py-3 px-5 disabled:opacity-60"
          disabled={pending}
          onClick={open}
        >
          {pending ? "Opening…" : "Open workspace"} <ArrowRight size={17} />
        </button>
        {error && (
          <p role="alert" className="text-sm font-medium">
            {error}
          </p>
        )}
        <p className="text-sm">
          Have a one-time guest code?{" "}
          <a className="text-accentSoft underline" href={workspace + "/"}>
            Open a single job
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
