import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from "miniflare";

// Intercept network traffic after workerd validates the native Request.
// A stub in place of fetch would accept unsupported redirect options.
test("the scheduled Worker dispatches in workerd and never follows a redirect", async (t) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
      contents: `
        import { requestHourlyHistory } from "./history-clock.ts";
        export default {
          async scheduled(event, env, ctx) {
            Date.now = () => event.scheduledTime + 15000;
            ctx.waitUntil(requestHourlyHistory(event, env.STORE, async () => "test-only-placeholder"));
          }
        };
      `,
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
  });
  const dir = await mkdtemp(join(tmpdir(), "history-clock-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const requests = [];
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({
      modules: true,
      script: outputFiles[0].text,
      host: "127.0.0.1",
      port: 0,
      compatibilityDate: "2025-09-01",
      compatibilityFlags: ["nodejs_compat"],
      log: new Log(LogLevel.ERROR),
      kvNamespaces: ["STORE"],
      outboundService: async (request) => {
        requests.push(request.url);
        if (requests.length === 1) {
          return Response.redirect("https://invalid.example/blocked", 302);
        }
        return Response.json({ workflow_run_id: 987654 });
      },
    }),
    resourcePersistencePath: dir,
  });
  try {
    const kv = await mf.getKVNamespace("STORE");
    await kv.put("flag:hourly_history_clock", "on");
    const worker = await mf.getWorker();
    const tick = (hour) => worker.scheduled({
      scheduledTime: new Date(Date.UTC(2026, 11, 18, hour, 30)),
      cron: "*/10 * * * *",
    });
    await tick(13);
    assert.deepEqual(await kv.get("history:clock:last", "json"), {
      slot: "2026-12-18T13", state: "http_302",
    });
    await tick(14);
    await tick(14);
    assert.deepEqual(await kv.get("history:clock:last", "json"), {
      slot: "2026-12-18T14", state: "accepted", run: 987654,
    });
    const target = "https://api.github.com/repos/lazynextai/Autonomous-AI-Company-OS/actions/workflows/backup.yml/dispatches";
    assert.deepEqual(requests, [target, target]);
  } finally {
    await mf.dispose();
  }
});
