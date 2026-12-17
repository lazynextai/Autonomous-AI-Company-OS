import { NextRequest, NextResponse } from "next/server";
import { workerFetch, queryWorker } from "@/lib/worker";
import { hashPassword, verifyPassword, genToken, signSession, rateLimited } from "@/lib/auth";
import { confirmMember, memberLinkDigest, recoverMember } from "@/lib/member-links";
import * as OTPAuth from "otpauth";

export const dynamic = "force-dynamic";

const APP = "https://dashboard.lazynext.com";

async function email(to: string, subject: string, html: string) {
  try {
    const response = await workerFetch("/email/send", { to, subject, html });
    return response.ok && (await response.json()).ok === true;
  } catch {
    return false;
  }
}

function branded(title: string, body: string, cta?: { href: string; label: string }) {
  return `<div style="font-family:sans-serif;background:#0A0A0B;color:#FAFAFA;padding:32px;border-radius:12px;max-width:480px">
    <h2 style="margin:0 0 12px"><span style="color:#A78BFA">◆</span> Lazynext</h2>
    <p style="color:#9C9CAA;line-height:1.5">${body}</p>
    ${cta ? `<a href="${cta.href}" style="display:inline-block;margin-top:16px;background:#8B5CF6;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:700">${cta.label}</a>` : ""}
  </div>`;
}

async function setSession(res: NextResponse, userId: number) {
  const token = genToken();
  await workerFetch("/kv/put", { key: `session:${token}`, value: String(userId), ttl: 60 * 60 * 24 * 30 });
  let secret = process.env.DASHBOARD_SESSION_TOKEN;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const ctx = await getCloudflareContext({ async: true });
    secret = (ctx.env as Record<string, string | undefined>).DASHBOARD_SESSION_TOKEN ?? secret;
  } catch {}
  const value = secret ? await signSession(token, secret) : token;
  res.cookies.set("lz_user_session", value, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 30, path: "/" });
}

export async function POST(req: NextRequest) {
  if (await rateLimited(req, "auth", 20))
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const { action, email: rawEmail, password, code, token } = await req.json();
  const emailAddr = String(rawEmail ?? "").trim().toLowerCase();

  // ── Signup → create user + send verify link ─────────────────────────────
  if (action === "signup") {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr))
      return NextResponse.json({ error: "valid email required" }, { status: 400 });
    if (typeof password !== "string" || password.length < 8)
      return NextResponse.json({ error: "password must be 8+ chars" }, { status: 400 });
    const existing = await queryWorker("SELECT id FROM users WHERE email = ?", [emailAddr]);
    const rows = await existing.json();
    if (rows.results?.length) return NextResponse.json({ error: "account exists" }, { status: 409 });
    const { salt, hash } = await hashPassword(password);
    const verifyToken = genToken();
    const inserted = await queryWorker(
      "INSERT INTO users (email, password_hash, salt, role, verify_token) VALUES (?, ?, ?, 'member', ?)",
      [emailAddr, hash, salt, await memberLinkDigest("verify", verifyToken)]
    );
    if (!inserted.ok || (await inserted.json()).meta?.changes !== 1)
      return NextResponse.json({ error: "Could not create account. Please try again." }, { status: 503 });
    const accepted = await email(emailAddr, "Verify your Lazynext account",
      branded("Welcome", "Confirm your email within 24 hours to activate your account.", { href: `${APP}/verify#token=${verifyToken}`, label: "Verify email" }));
    if (!accepted)
      return NextResponse.json({ error: "Account created. We could not send the confirmation. Request a recovery link." }, { status: 503 });
    return NextResponse.json({ ok: true });
  }

  // ── Verify email link ───────────────────────────────────────────────────
  if (action === "verify") {
    const digest = await memberLinkDigest("verify", token);
    const invalid = () => NextResponse.json({ error: "invalid or expired link" }, { status: 400 });
    if (!digest) return invalid();
    const r = await queryWorker(confirmMember, [digest]);
    if (!r.ok) return NextResponse.json({ error: "Please try again." }, { status: 503 });
    if ((await r.json()).meta?.changes !== 1) return invalid();
    return NextResponse.json({ ok: true });
  }

  // ── Login → password → optional TOTP → session ──────────────────────────
  if (action === "login") {
    if (await rateLimited(req, "login", 10))
      return NextResponse.json({ error: "rate limited" }, { status: 429 });
    const r = await queryWorker("SELECT id, password_hash, salt, email_verified FROM users WHERE email = ?", [emailAddr]);
    const d = await r.json();
    const u = d.results?.[0];
    if (!u || !(await verifyPassword(String(password ?? ""), u.salt, u.password_hash)))
      return NextResponse.json({ error: "invalid credentials" }, { status: 401 });
    if (!u.email_verified) return NextResponse.json({ error: "Confirm your email first. Use Forgot password if your link has expired." }, { status: 403 });
    // Founder TOTP (flag:two_factor + 2fa:secret / Google Authenticator
    // "Lazynext: Admin") is OWNER-ONLY via /api/login. Members must never
    // authenticate against that shared secret. Optional per-member factor
    // lives at KV 2fa:user:<id> when enrolled separately.
    const memberSecret = (
      await (await workerFetch("/kv/get", { key: `2fa:user:${u.id}` })).json()
    ).value as string | null | undefined;
    if (memberSecret) {
      if (!code) return NextResponse.json({ totp: true });
      const t = new OTPAuth.TOTP({
        issuer: "Lazynext",
        label: emailAddr,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(memberSecret),
      });
      if (t.validate({ token: String(code), window: 1 }) === null)
        return NextResponse.json({ error: "invalid code" }, { status: 401 });
    }
    const res = NextResponse.json({ ok: true });
    await setSession(res, u.id);
    return res;
  }

  // ── Forgot → send reset link ────────────────────────────────────────────
  if (action === "forgot") {
    const r = await queryWorker("SELECT id FROM users WHERE email = ?", [emailAddr]);
    const d = await r.json();
    if (d.results?.length) {
      const resetToken = genToken();
      const expires = new Date(Date.now() + 3600_000).toISOString();
      const saved = await queryWorker("UPDATE users SET reset_token = ?, reset_expires = ? WHERE email = ?",
        [await memberLinkDigest("reset", resetToken), expires, emailAddr]);
      if (saved.ok && (await saved.json()).meta?.changes === 1) {
        await email(emailAddr, "Reset your Lazynext password",
          branded("Password reset", "Choose a new password within one hour. This also confirms your email. Ignore this message if you did not request it.", { href: `${APP}/reset#token=${resetToken}`, label: "Reset password" }));
      }
    }
    return NextResponse.json({ ok: true }); // always ok — don't leak accounts
  }

  // ── Reset → set new password via token ─────────────────────────────────
  if (action === "reset") {
    if (typeof password !== "string" || password.length < 8)
      return NextResponse.json({ error: "password must be 8+ chars" }, { status: 400 });
    const digest = await memberLinkDigest("reset", token);
    const invalid = () => NextResponse.json({ error: "invalid or expired link" }, { status: 400 });
    if (!digest) return invalid();
    const { salt, hash } = await hashPassword(password);
    const r = await queryWorker(recoverMember, [hash, salt, digest]);
    if (!r.ok) return NextResponse.json({ error: "Please try again." }, { status: 503 });
    if ((await r.json()).meta?.changes !== 1) return invalid();
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
