import { NextRequest } from "next/server";
import { workerFetch } from "@/lib/worker";

export const dynamic = "force-dynamic";

// Never inherit another company's product identifiers.
const PLAN_PRODUCTS = new Map([
  ["Team", process.env.DODO_PRODUCT_TEAM],
  ["Scale", process.env.DODO_PRODUCT_SCALE],
]);

export async function POST(req: NextRequest) {
  const { plan } = await req.json();
  const product_id = PLAN_PRODUCTS.get(plan);
  if (!product_id || !/^pdt_[a-zA-Z0-9]+$/.test(product_id)) {
    return Response.json(
      { error: `No test product configured for "${plan}"` },
      { status: 400 },
    );
  }
  return workerFetch("/api/v1/billing/checkout", { product_id, plan });
}

// Active subscriptions, proxied to the admin route (internal token).
export async function GET() {
  return workerFetch("/api/v1/billing/subscriptions", undefined, "GET", true);
}
