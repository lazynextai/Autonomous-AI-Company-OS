"use client";

import { useEffect, useState } from "react";
import { X, Zap, Brain, Plug, Rocket } from "lucide-react";

const STEPS = [
  {
    icon: Zap,
    title: "Welcome to Lazynext",
    body: "Start with one issue. Release checks link a preview, a test submission and the person who can accept the result.",
  },
  {
    icon: Brain,
    title: "A local walkthrough",
    body: "After installing the local dependencies, run make demo in the project directory. It shows how a form can appear to succeed while a test record goes missing.",
  },
  {
    icon: Plug,
    title: "Integrations",
    body: "Readiness depends on the configured account and evidence from a recent check. Review Governance before relying on a connection.",
  },
  {
    icon: Rocket,
    title: "Choose what can run",
    body: "Start with an isolated preview, a test inbox and explicit limits. The live fleet and its external actions require separate setup and authorization.",
  },
];

export default function OnboardingModal() {
  // SSR-stable initial value (closed). Reading localStorage here made the
  // client's first paint differ from the prerendered HTML whenever the flag
  // was already set — part of the React #418 hydration mismatch. The flag is
  // applied in the effect below, after hydration.
  const [open, setOpen] = useState<boolean>(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (localStorage.getItem("lz_onboarded") !== "1") setOpen(true);
  }, []);

  const done = () => {
    localStorage.setItem("lz_onboarded", "1");
    setOpen(false);
  };

  if (!open) return null;
  const s = STEPS[step];
  const Icon = s.icon;
  const last = step === STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-[150] bg-bg/70 backdrop-blur-sm flex items-center justify-center px-4" onClick={done}>
      <div
        className="w-full max-w-md bg-card border border-border rounded-[14px] p-8 relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={done} className="absolute top-4 right-4 text-muted hover:text-fg" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
        <div className="w-12 h-12 rounded-[12px] bg-accentBg flex items-center justify-center mb-5">
          <Icon className="w-6 h-6 text-accentSoft" />
        </div>
        <h2 className="text-xl font-bold text-fg mb-2">{s.title}</h2>
        <p className="text-sm text-muted leading-relaxed mb-8">{s.body}</p>
        <div className="flex items-center justify-between">
          <div className="flex gap-1.5">
            {STEPS.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? "w-6 bg-accent" : "w-1.5 bg-border"
                }`}
              />
            ))}
          </div>
          <button
            onClick={() => (last ? done() : setStep((x) => x + 1))}
            className="bg-accent hover:bg-accentSoft text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition"
          >
            {last ? "Get started" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
