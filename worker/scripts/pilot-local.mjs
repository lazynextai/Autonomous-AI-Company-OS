// Private child process for the demo. The parent supplies only temporary,
// in-memory fixture credentials on stdin. No production settings are read.
import { createInterface } from "node:readline";
import { inbox, pilot, preview, roles } from "./pilot-runtime.mjs";

const input = createInterface({ input: process.stdin, terminal: false });
let runtime;
let destination;
let rehearsal;
try {
  for await (const line of input) {
    if (runtime) break;
    const { origin, keys, limit, window, sink } = JSON.parse(line);
    if (sink)
      destination = await inbox({ TEST_INBOX_READ_TOKEN: sink.reader, TEST_INBOX_WRITE_TOKEN: sink.writer,
        ...(sink.eraser ? { TEST_INBOX_ERASE_TOKEN: sink.eraser } : {}) });
    // Only the test parent can select a negative control. No request,
    // deployed Worker or real destination can enable this branch.
    const challenge = sink?.challenge;
    if (challenge && (!sink.reference || !["matched", "different", "legacy", "retry"].includes(challenge)))
      throw Error("Unsupported local challenge");
    if (sink?.reference) {
      if (!["qa-list", "other-list"].includes(sink.reference) || origin !== null)
        throw Error("Unsupported rehearsal");
      const changes = challenge && challenge !== "matched" ? {
        handler: async req => {
          if (req.url !== "https://inbox.invalid/records" || req.method !== "POST")
            throw Error("Unexpected local destination");
          const wire = await req.json();
          if (challenge === "retry") {
            const first = await destination.request("writer", "records", wire);
            const repeat = await destination.request("writer", "records", { ...wire, destination: "wrong-list" });
            if (first.status !== 200 || repeat.status !== 409) throw Error("Unexpected test result");
            return first;
          }
          if (challenge === "legacy") delete wire.savedAlias;
          else wire.savedAlias = (wire.trace.startsWith("f") ? "a" : "f") + wire.trace.slice(1);
          return destination.request("writer", "records", wire);
        },
      } : {};
      rehearsal = await preview(destination, { PREVIEW_TEST_LIST: sink.reference }, changes);
    }
    const site = rehearsal?.url ?? origin;
    if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(site)) throw Error("Loopback preview required.");
    runtime = await pilot({
      DELIVERY_PREVIEW_ORIGIN: site,
      DELIVERY_RUN_LIMIT: String(limit ?? 20),
      DELIVERY_WINDOW_SECONDS: String(window ?? 1),
      ...(challenge ? { DELIVERY_MODE: "pilot", DELIVERY_WINDOW_SECONDS: "5",
        DELIVERY_PREVIEW_ORIGIN: "https://preview.invalid" } : {}),
      ...Object.fromEntries(Object.entries(roles).map(([name, env]) => [env, keys[name]])),
    });
    process.stdout.write(JSON.stringify({ url: runtime.url, inbox: destination?.url, preview: site }) + "\n");
  }
} finally {
  input.close();
  await rehearsal?.close();
  await Promise.all([runtime?.close(), destination?.close()]);
}
