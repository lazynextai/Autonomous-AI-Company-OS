import { NextRequest, NextResponse } from "next/server";
import { workerFetch } from "@/lib/worker";
import { rateLimited } from "@/lib/auth";
import { checkUnavailable, ownerAuthenticator } from "@/lib/owner-authenticator";

export const dynamic = "force-dynamic";

async function env() {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    return (await getCloudflareContext({ async: true })).env as Record<string, string | undefined>;
  } catch {
    return process.env as Record<string, string | undefined>;
  }
}

export async function POST(req: NextRequest) {
  if (await rateLimited(req, "owner-login", 10))
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const { passphrase, code } = await req.json();
  const e = await env();
  const expected = e.DASHBOARD_PASSPHRASE || process.env.DASHBOARD_PASSPHRASE;
  const token = e.DASHBOARD_SESSION_TOKEN || process.env.DASHBOARD_SESSION_TOKEN;
  if (!expected || !token || passphrase !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const verify = await ownerAuthenticator(workerFetch);
  const headers = { "Cache-Control": "no-store" };
  if (!verify) return NextResponse.json({ error: checkUnavailable }, { status: 503, headers });
  if (!code) return NextResponse.json({ totp: true }, { headers });
  if (!verify(code)) {
    return NextResponse.json({ error: "invalid authenticator code" }, { status: 401, headers });
  }

  const res = NextResponse.json({ ok: true }, { headers });
  res.cookies.set("lazynext_session", token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });
  return res;
}
