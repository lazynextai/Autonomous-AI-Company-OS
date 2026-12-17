"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

function ResetInner() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (!token) return setError("This link is invalid. Request a fresh link below.");
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reset", token, password }),
      });
      if (r.ok) {
        router.replace("/login");
      } else {
        const d = await r.json().catch(() => ({}));
        setError(d.error ?? "Could not change your password.");
      }
    } catch {
      setError("Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="bg-card border border-border rounded-[14px] p-6 space-y-4">
      <div>
        <label htmlFor="new-password" className="text-xs text-muted">New password</label>
        <input id="new-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)}
          className="w-full bg-input border border-border rounded-lg px-3.5 py-2.5 mt-1.5 text-sm text-fg outline-none focus:border-accent transition"
          placeholder="8+ characters" />
      </div>
      <p className="text-sm text-muted">Setting a password also confirms your email for this member account.</p>
      {error && <div role="alert" className="text-sm text-bad">{error}</div>}
      <button type="submit" disabled={busy}
        className="w-full bg-accent hover:bg-accentSoft disabled:opacity-50 text-white font-semibold rounded-lg py-2.5 text-sm transition">
        {busy ? "Resetting…" : "Reset password"}
      </button>
      <p className="text-center text-xs text-muted">
        <Link href="/forgot" className="text-accentSoft underline">Request a fresh link</Link>
        <br />
        <Link href="/login" className="text-accentSoft">Back to sign in</Link>
      </p>
    </form>
  );
}

export default function ResetPage() {
  return (
    <div className="min-h-screen bg-bg flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="text-2xl font-bold"><span className="text-accentSoft">◆</span> Lazynext</div>
          <h1 className="text-sm text-muted mt-2">Set a new password</h1>
        </div>
        <ResetInner />
      </div>
    </div>
  );
}
