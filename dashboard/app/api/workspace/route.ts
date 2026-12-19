import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface WorkspaceEnv {
  WORKSPACE_OWNER?: { open(): Promise<string> };
}
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers });

// Only the owner dashboard can mint a one-minute pass. A team membership,
// a service API key or a guest workspace cookie cannot be exchanged here.
export async function POST(request: NextRequest) {
  const token = process.env.DASHBOARD_SESSION_TOKEN;
  if (!token || request.cookies.get("lazynext_session")?.value !== token)
    return fail("Owner access required.", 401);
  if (
    request.headers.get("origin") !== "https://dashboard.lazynext.com" ||
    request.headers.get("host") !== "dashboard.lazynext.com" ||
    (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin") ||
    request.headers.get("x-workspace-action") !== "open" ||
    request.nextUrl.search ||
    Number(request.headers.get("content-length") ?? "0") !== 0
  )
    return fail("Open this from your dashboard.", 403);
  try {
    const { env } = await getCloudflareContext({ async: true });
    const binding = (env as WorkspaceEnv).WORKSPACE_OWNER;
    const code = await binding?.open();
    if (code && /^[a-f0-9]{64}$/.test(code)) return NextResponse.json({ code }, { headers });
  } catch {
    // Never forward provider errors or credential material.
  }
  return fail("Unable to open your workspace. Try again in a minute.", 503);
}
