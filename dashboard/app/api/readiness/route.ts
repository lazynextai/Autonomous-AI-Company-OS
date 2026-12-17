import { NextRequest, NextResponse } from "next/server";
import { hasMutateConfirm } from "@/lib/blast_radius";
import { workerFetch } from "@/lib/worker";

export const dynamic = "force-dynamic";

// The dashboard session gate runs in proxy.ts. This endpoint can ask the
// operator service to check one installed connector, with no payload or URL.
export async function POST(req: NextRequest) {
  if (!hasMutateConfirm(req.headers) || req.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Confirmation required" }, { status: 403 });
  }
  const input = await req.json().catch(() => null);
  if (!input || typeof input.capability !== "string" || !/^[a-z]{1,32}$/.test(input.capability) ||
      Object.keys(input).length !== 1) {
    return NextResponse.json({ error: "One connector name is required" }, { status: 400 });
  }
  return workerFetch("/capability/check", { capability: input.capability });
}
