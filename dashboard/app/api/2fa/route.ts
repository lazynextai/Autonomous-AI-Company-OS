import { NextRequest, NextResponse } from "next/server";
import { workerFetch } from "@/lib/worker";
import { checkUnavailable, ownerAuthenticator } from "@/lib/owner-authenticator";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { action, code } = await req.json();
  const headers = { "Cache-Control": "no-store" };

  // Preserve the enrolled authenticator during owner-only operation. A stale
  // settings screen cannot disable it or replace it with a new enrollment.
  if (action !== "status" && action !== "verify") {
    return NextResponse.json({ error: "The owner phone check is required." }, { status: 403, headers });
  }
  const verify = await ownerAuthenticator(workerFetch);
  if (!verify) return NextResponse.json({ error: checkUnavailable }, { status: 503, headers });
  if (action === "status") return NextResponse.json({ enabled: true }, { headers });
  if (!verify(code)) return NextResponse.json({ error: "invalid code" }, { status: 401, headers });
  return NextResponse.json({ ok: true }, { headers });
}
