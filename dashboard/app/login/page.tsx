"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";

export default function LoginPage() {
  const [pass, setPass] = useState("");
  const [code, setCode] = useState("");
  const [totpStep, setTotpStep] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const router = useRouter();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passphrase: pass, code: code || undefined }),
    }).catch(() => null);
    if (!r) {
      setBusy(false);
      setError("Check your connection and try again.");
      return;
    }
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (d.totp) {
      setTotpStep(true);
    } else if (r.ok) {
      // Only a fixed internal destination can follow owner sign-in.
      const workspace = new URLSearchParams(window.location.search).get("next") === "workspace";
      router.push(workspace ? "/workspace" : "/");
      router.refresh();
    } else {
      setError(d.error ?? "Wrong passphrase");
    }
  };

  return (
    <main className="min-h-screen bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="text-2xl font-bold">
            <span className="text-accentSoft">◆</span> Lazynext
          </div>
          <h1 className="text-xl font-semibold mt-4">Owner sign-in</h1>
          <p className="text-sm text-muted mt-2">Member sign-in and account recovery are paused.</p>
        </div>
        <form
          onSubmit={submit}
          className="bg-card border border-border rounded-[14px] p-6 space-y-4"
        >
          <div>
            <label htmlFor="login-password" className="text-sm text-muted">Owner passphrase</label>
            <div className="relative mt-1.5">
              <input
                id="login-password"
                autoComplete="current-password"
                type={show ? "text" : "password"}
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                autoFocus
                className="w-full bg-input border border-border rounded-lg pl-3.5 pr-10 py-2.5 text-sm text-fg outline-none focus:border-accent transition-[border-color]"
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShow(!show)}
                aria-label={`${show ? "Hide" : "Show"} passphrase`}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition"
              >
                {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          {totpStep && (
            <div>
              <label htmlFor="login-code" className="text-sm text-muted">Authenticator code</label>
              <input
                id="login-code"
                aria-describedby="code-help"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoFocus
                autoComplete="one-time-code"
                className="w-full bg-input border border-border rounded-lg px-3.5 py-2.5 mt-1.5 text-sm text-fg font-mono tracking-[0.3em] text-center outline-none focus:border-accent transition-[border-color]"
                placeholder="000000"
              />
              <p id="code-help" className="text-xs text-muted mt-1.5">Enter the six digits from your authenticator app.</p>
            </div>
          )}
          {error && <div role="alert" className="text-xs text-bad">{error}</div>}
          <button
            type="submit"
            disabled={busy || !pass}
            className="w-full bg-accentDim hover:underline disabled:opacity-50 text-white font-semibold rounded-lg py-2.5 text-sm"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <p className="text-center text-xs text-muted">
            New accounts are closed. <a href="https://lazynext.com/replay" className="text-accentSoft underline">Try a sample review</a>
          </p>
        </form>
        <p className="text-center text-xs text-muted mt-6">
          Agency reviews and operations ·{" "}
          <a href="https://lazynext.com" className="text-accentSoft underline">
            lazynext.com
          </a>
        </p>
      </div>
    </main>
  );
}
