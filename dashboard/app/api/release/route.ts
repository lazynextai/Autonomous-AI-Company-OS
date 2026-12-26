import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = process.env.DASHBOARD_SESSION_TOKEN;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!token || request.cookies.get("lazynext_session")?.value !== token)
    return Response.json({ error: "Owner access required." }, { status: 401, headers });
  const sha = process.env.NEXT_PUBLIC_LAZYNEXT_REVISION;
  return Response.json({ revision: sha && /^[a-f0-9]{40}$/.test(sha) ? sha : null }, { headers });
}
