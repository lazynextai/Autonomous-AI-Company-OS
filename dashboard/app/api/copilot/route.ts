import { NextRequest, NextResponse } from "next/server";
import { workerFetch } from "@/lib/worker";

export const dynamic = "force-dynamic";

// The copilot: user message → Workers AI → reply posted back to the bus.
export async function POST(req: NextRequest) {
  const { text } = await req.json();
  if (!text) return NextResponse.json({ error: "text required" }, { status: 400 });

  const r = await workerFetch("/agent/generate", {
    system:
      "You help the Lazynext owner review work on agency signup forms. " +
      "Distinguish the browser result, the test list records and a human decision. " +
      "Use only the facts supplied. Point out gaps. You cannot approve a release, " +
      "contact people or grant access. Keep replies short.",
    prompt: text,
    max_tokens: 512,
  });
  const d = await r.json();
  const reply = d.text ?? "The company is thinking — try again.";
  await workerFetch("/bus/publish", {
    channel: "copilot",
    payload: { from: "lazynext_copilot", text: reply },
  });
  return NextResponse.json({ reply });
}
