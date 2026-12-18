import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadModule } from "./helpers/lift.mjs";

const hour = 3_600_000;
const start = Date.parse("2026-12-18T23:00:00Z");
const flag = "flag:hourly_history_clock";
const last = "history:clock:last";
const example = "fixture-credential-only";

function clock(status = 200) {
  const data = new Map([[flag, "on"]]);
  const counts = { reads: 0, calls: 0, credentials: 0 };
  const kv = {
    async get(key) { counts.reads++; return data.get(key) ?? null; },
    async put(key, value, options) {
      assert.ok(options.expirationTtl >= 3600 && options.expirationTtl <= 172800);
      assert.ok(!value.includes(example));
      data.set(key, value);
    },
  };
  const calls = [];
  let now = start;
  const clockApi = loadModule("history-clock.ts", {
    Date: class extends Date { static now() { return now; } },
    fetch: async (url, init) => {
      calls.push({ url, init });
      counts.calls++;
      if (status === 0) throw new Error(example);
      if (status === 204) return new Response(null, { status });
      if (status === 200) return Response.json({ workflow_run_id: 173, irrelevant: example });
      return new Response(example, { status });
    },
  }, ["requestHourlyHistory"]);
  async function tick(at, { cron = "*/10 * * * *", lag = 15_000, token = example } = {}) {
    now = at + lag;
    await clockApi.requestHourlyHistory(
      { scheduledTime: at, cron }, kv, async () => { counts.credentials++; return token; },
    );
  }
  return { counts, data, calls, tick };
}

test("the existing ten-minute clock only requests one protected history run per hour", async () => {
  const { counts, data, calls, tick } = clock();
  for (let minute = 0; minute < 7 * 24 * 60; minute += 10) {
    const at = start + minute * 60_000;
    const previous = counts.calls;
    await tick(at);
    await tick(at);
    assert.equal(counts.calls - previous, minute % 60 === 30 ? 1 : 0);
  }
  assert.equal(counts.calls, 168);
  assert.equal(counts.credentials, 168);
  for (const { url, init } of calls) {
    assert.equal(url, "https://api.github.com/repos/lazynextai/Autonomous-AI-Company-OS/actions/workflows/backup.yml/dispatches");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Authorization, "Bearer " + example);
    assert.deepEqual(JSON.parse(init.body), {
      ref: "main",
      inputs: { hourly_history: true, export_database: false, verify_access: false, save_history: false },
    });
  }
  assert.equal(JSON.parse(data.get(last)).run, 173);
  assert.equal(JSON.parse(data.get(last)).state, "accepted");
  assert.ok(!JSON.stringify([...data]).includes(example));
});

test("disabled or stale ticks do not read credentials or contact GitHub", async () => {
  const { counts, data, tick } = clock();
  const at = start + hour / 2;
  await tick(at, { cron: "* * * * *" });
  await tick(at, { lag: 600_000 });
  await tick(at, { lag: -180_000 });
  await tick(NaN);
  await tick(start);
  assert.equal(counts.reads, 0);
  for (const value of [null, "off", "", "ON", "true"]) {
    data.set(flag, value);
    await tick(at);
  }
  assert.equal(counts.calls, 0);
  assert.equal(counts.credentials, 0);
});

test("missing or malformed credentials cannot start a backup", async () => {
  const { counts, data, tick } = clock();
  for (const token of [null, "", "short", example + "\nother"]) await tick(start + hour / 2, { token });
  assert.equal(counts.calls, 0);
  assert.equal(JSON.parse(data.get(last)).state, "unavailable");
});

for (const status of [0, 204, 302, 403, 404, 422, 429, 503]) {
  test(`dispatch status ${status} is recorded safely without replaying an ambiguous request`, async () => {
    const { counts, data, tick } = clock(status);
    const at = start + hour / 2;
    await tick(at);
    await tick(at);
    assert.equal(counts.calls, 1);
    const saved = JSON.parse(data.get(last));
    assert.equal(saved.state, !status ? "unconfirmed" : status === 204 ? "accepted" : "http_" + status);
    assert.ok(!JSON.stringify([...data]).includes(example));
    await tick(at + hour);
    assert.equal(counts.calls, 2);
  });
}

test("only the existing production scheduled handler can start the clock path", () => {
  const source = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  const handler = source.slice(source.indexOf("async scheduled("), source.indexOf("async queue("));
  assert.equal(source.match(/requestHourlyHistory\(/g)?.length, 1);
  assert.ok(handler.includes("requestHourlyHistory(_event, env.EPHEMERAL, () => githubCred(env))"));
});
