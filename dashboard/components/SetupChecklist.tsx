"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

const STEPS = [
  { label: "Try the six-record example", detail: "In the product guide, find a missing signup that a duplicate hides." },
  { label: "Prepare a request", detail: "Use invented information in the private workspace. Keep guest access closed." },
  { label: "Check the repair", detail: "Compare the keyboard result with the test list and ask a separate reviewer." },
  { label: "Keep the evidence", detail: "Download the shared practice record and check the saved copy against the same job." },
];

export default function SetupChecklist({ agentsActive }: { agentsActive: number }) {
  // SSR-stable initial value (true = render nothing). The stored flag is read
  // in the effect, never in the initializer — reading storage during render is
  // what caused the React #418 hydration mismatch across the dashboard.
  const [dismissed, setDismissed] = useState<boolean>(true);

  useEffect(() => {
    if (localStorage.getItem("lz_setup_dismissed") !== "1") setDismissed(false);
  }, []);

  if (dismissed || agentsActive > 0) return null;

  return (
    <div className="bg-accentBg border border-accent/30 rounded-[14px] p-5 mb-6">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h2 className="text-sm font-bold text-fg">Try a practice handover</h2>
          <p className="text-xs text-muted mt-0.5">Four steps to a supervised test</p>
        </div>
        <button
          onClick={() => {
            localStorage.setItem("lz_setup_dismissed", "1");
            setDismissed(true);
          }}
          className="text-muted hover:text-fg"
          aria-label="Dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="space-y-2.5">
        {STEPS.map((s, i) => (
          <div key={i} className="flex items-start gap-3">
            <div className="w-5 h-5 rounded-full border-2 border-accent/40 flex items-center justify-center text-[10px] font-bold text-accentSoft shrink-0 mt-0.5">
              {i + 1}
            </div>
            <div>
              <div className="text-sm font-medium text-fg">{s.label}</div>
              <div className="text-xs text-muted">{s.detail}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
