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
    if (sink?.reference) {
      if (!["qa-list", "other-list"].includes(sink.reference) || origin !== null)
        throw Error("Unsupported rehearsal");
      rehearsal = await preview(destination, { PREVIEW_TEST_LIST: sink.reference });
    }
    const site = rehearsal?.url ?? origin;
    if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(site)) throw Error("Loopback preview required.");
    runtime = await pilot({
      DELIVERY_PREVIEW_ORIGIN: site,
      DELIVERY_RUN_LIMIT: String(limit ?? 20),
      DELIVERY_WINDOW_SECONDS: String(window ?? 1),
      ...Object.fromEntries(Object.entries(roles).map(([name, env]) => [env, keys[name]])),
    });
    process.stdout.write(JSON.stringify({ url: runtime.url, inbox: destination?.url, preview: site }) + "\n");
  }
} finally {
  input.close();
  await rehearsal?.close();
  await Promise.all([runtime?.close(), destination?.close()]);
}
