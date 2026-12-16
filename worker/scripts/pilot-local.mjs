// Private child process for the demo. The parent supplies only temporary,
// in-memory fixture credentials on stdin. No production settings are read.
import { createInterface } from "node:readline";
import { pilot, roles } from "./pilot-runtime.mjs";

const input = createInterface({ input: process.stdin, terminal: false });
let runtime;
try {
  for await (const line of input) {
    if (runtime) break;
    const { origin, keys, limit, window } = JSON.parse(line);
    if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(origin)) throw Error("Loopback preview required.");
    runtime = await pilot({
      DELIVERY_PREVIEW_ORIGIN: origin, DELIVERY_RUN_LIMIT: String(limit ?? 20),
      DELIVERY_WINDOW_SECONDS: String(window ?? 1),
      ...Object.fromEntries(Object.entries(roles).map(([name, env]) => [env, keys[name]])),
    });
    process.stdout.write(JSON.stringify({ url: runtime.url }) + "\n");
  }
} finally {
  input.close();
  if (runtime) await runtime.close();
}
