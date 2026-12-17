"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export default function VerifyPage() {
  const [state, setState] = useState<"ready" | "busy" | "done" | "expired" | "retry">("ready");

  useEffect(() => {
    // A second link opened in the same tab may only change the fragment.
    const ready = () => setState("ready");
    window.addEventListener("hashchange", ready);
    return () => window.removeEventListener("hashchange", ready);
  }, []);

  async function confirm() {
    // A mail preview that opens the page must not consume a member's link.
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (!token) return setState("expired");
    setState("busy");
    try {
      const r = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "verify", token }),
      });
      if (new URLSearchParams(window.location.hash.slice(1)).get("token") !== token) return;
      if (r.ok) {
        window.history.replaceState(null, "", "/verify");
        setState("done");
      } else {
        setState(r.status === 400 ? "expired" : "retry");
      }
    } catch {
      setState("retry");
    }
  }

  return (
    <main className="min-h-screen bg-bg flex items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-4 bg-card border border-border rounded-[14px] p-8 text-center">
        <div className="text-2xl font-bold"><span className="text-accentSoft">◆</span> Lazynext</div>
        <h1 className="text-lg font-semibold text-fg" aria-live="polite">
          {state === "done" ? "Email confirmed" : state === "expired" ? "This link is no longer valid" : "Confirm your email"}
        </h1>
        {state === "expired" ? (
          <p className="text-sm text-muted">
            Already confirmed? Sign in below. Otherwise,{" "}
            <Link href="/forgot" className="text-accentSoft underline">request a new recovery link</Link>.
          </p>
        ) : state !== "done" && (
          <>
            <p className="text-sm text-muted">Only continue if you created this member account.</p>
            {state === "retry" && <p role="alert" className="text-sm text-bad">We could not confirm your email. Please try again.</p>}
            <button onClick={confirm} disabled={state === "busy"}
              className="w-full bg-accent hover:bg-accentSoft disabled:opacity-50 text-white font-semibold rounded-lg py-2.5 text-sm">
              {state === "busy" ? "Confirming…" : "Confirm email"}
            </button>
          </>
        )}
        <Link href="/login" className="inline-block text-sm text-accentSoft underline">Sign in</Link>
      </div>
    </main>
  );
}
