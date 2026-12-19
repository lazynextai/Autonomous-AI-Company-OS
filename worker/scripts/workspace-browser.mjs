// Only stdin from the local browser test can ask for a simulated owner pass.
// Public pages in this test cannot access the helper or a live service.
import { createInterface } from "node:readline";
import { workspace } from "./workspace-runtime.mjs";

const runner = await workspace({ practiceBuild: "build-101" });
try {
  for await (const line of createInterface({ input: process.stdin })) {
    const data = JSON.parse(line);
    if (data.command === "owner") {
      process.stdout.write(JSON.stringify({ code: await runner.pass() }) + "\n");
      continue;
    }
    if (data.command === "finish") {
      process.stdout.write(JSON.stringify({ external: runner.external() }) + "\n");
      break;
    }
    const response = await runner.send(data.path, {
      method: data.method,
      headers: data.headers,
      body: data.body ?? undefined,
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    process.stdout.write(
      JSON.stringify({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: bytes.toString("base64"),
      }) + "\n",
    );
  }
} finally {
  await runner.close();
}
