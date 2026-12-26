import { NextRequest } from "next/server";
import { workerFetch, testBillingFetch } from "@/lib/worker";
import { checkoutRequest, checkoutSession } from "@/lib/test-checkout";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const error = (status: number, message: string) => Response.json({ error: message }, { status, headers });

export async function POST(req: NextRequest) {
  const token = process.env.DASHBOARD_SESSION_TOKEN;
  if (!token || req.cookies.get("lazynext_session")?.value !== token)
    return error(401, "Owner access required.");
  if (!checkoutRequest(req.headers, req.nextUrl.search))
    return error(403, "Open test mode in the owner dashboard.");
  let data: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 180) throw Error();
    data = JSON.parse(raw);
  } catch {
    return error(400, "Choose a listed test plan.");
  }
  const configured =
    (data as { plan?: string } | null)?.plan === "Team"
      ? process.env.DODO_PRODUCT_TEAM
      : process.env.DODO_PRODUCT_SCALE;
  const { status, ...result } = await checkoutSession(data, testBillingFetch, configured);
  return Response.json(result, { status, headers });
}

// Active test subscriptions, proxied to the admin route (internal token).
export async function GET() {
  return workerFetch("/api/v1/billing/subscriptions", undefined, "GET", true);
}
