import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { convertV4MiniflareOptions, Miniflare, Log, LogLevel } from "miniflare";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const due = 1797611400;
const endpoint = "https://ai-company.lazynext.com/internal/backup-receipt";
const repo = "lazynextai/Autonomous-AI-Company-OS";
const key = generateKeyPairSync("ed25519");
const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const mark = createHash("sha256").update("run-567-1").digest("hex").slice(0, 32);
const cron = "*/10 * * * *";
const base = { bundle: true, write: false, platform: "node", format: "esm", target: "es2022" };
const bundle = await build({ ...base, entryPoints: [join(src, "backup-alerts.ts")] });
const check = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const { decideAlert, warningText } = check;

test("late Mac and missing backup are separate, with no early warning", () => {
  assert.equal(decideAlert("ok", "wait", 1799), null);
  assert.equal(decideAlert("ok", "wait", 1800), "late");
  assert.equal(decideAlert("ok", "bad", 180), "offline");
  assert.equal(decideAlert("ok", "ok", 3600), null);
  assert.equal(decideAlert("unknown", "ok", 3600), null);
  assert.equal(decideAlert("unknown", "wait", 1800), "unconfirmed");
  assert.equal(decideAlert("waiting", "wait", 1800), "unconfirmed");
  assert.equal(decideAlert("failed", "ok", 900), "backup");
  assert.equal(decideAlert("missing", "wait", 1199), null);
  assert.equal(decideAlert("missing", "wait", 1200), "absent");
  assert.match(warningText("late", due)[0], /2026-12-18 22:00 IST/);
});

test("only fixed warning text is used, no keys, file locations or links", () => {
  for (const reason of ["test", "offline", "backup", "late", "unconfirmed", "absent"]) {
    const [subject, body] = warningText(reason, due);
    assert.match(subject, /^Lazynext /);
    assert.ok(!/http|@|token|password|[0-9]{8}|Users\/|<|>|run-/.test(subject + body));
  }
});

function headers(checked, marks = mark + ",wait,wait", pair = key) {
  const sig = sign(null, Buffer.from(["backup-status-v1", "POST", endpoint, String(checked), marks].join("\n")),
                   pair.privateKey).toString("hex");
  return { Authorization: "Check " + checked + "." + marks + "." + sig };
}

function fixture(state, at = due) {
  return {
    created_at: new Date((at + 15) * 1000).toISOString(),
    head_branch: "main", id: 567, run_attempt: 1,
    event: "workflow_dispatch", path: ".github/workflows/backup.yml",
    display_title: "Hourly history backup", status: "completed",
    conclusion: state === "failure" ? "failure" : "success",
    repository: { full_name: repo }, head_repository: { full_name: repo },
  };
}

// Use native Workers requests, conditional R2 puts and the live mail adapter.
// The outer network is replaced, including GitHub and all email delivery.
async function mock(t, defaults = {}) {
  const services = await readFile(join(src,"services.ts"),"utf8");
  const mailCode = services.slice(services.indexOf("export async function brevoCred("), services.indexOf("// Hard-blacklist"));
  const index = await readFile(join(src,"index.ts"),"utf8");
  const handler = index.slice(index.indexOf("ctx.waitUntil(checkBackupAlerts("), index.indexOf("ctx.waitUntil(agentTick("))
    .replace("_event, env, () => githubCred(env)", "event, env, async () => 'github-dummy'")
    .replace(").catch(() => {}));", ", fetch, event.scheduledTime+10500).catch(() => {}));");
  assert.ok(handler.includes("support@lazynext.com"));
  const { outputFiles } = await build({ ...base, platform: "neutral", external: ["node:*"],
    stdin: { resolveDir: src, loader: "ts", contents: `
        import { checkBackupAlerts, receiveBackupCheck } from "./backup-alerts";
        ${mailCode}
        export default {
          fetch(req, env) {
            return receiveBackupCheck(req,env,Number(req.headers.get('X-Test-Now')));
          },
          async scheduled(event, env, ctx) {
            ${handler}
          }
        };
    ` },
  });
  const dir = await mkdtemp(join(tmpdir(), "history-alert-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [], mail = [];
  const control = { state: "success", mail: 201, ...defaults };
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({
      modules: true, script: outputFiles[0].text, host: "127.0.0.1", port: 0,
      compatibilityDate: "2025-09-01", compatibilityFlags: ["nodejs_compat"], log: new Log(LogLevel.ERROR),
      kvNamespaces: ["EPHEMERAL"], r2Buckets: ["MEDIA"], bindings: { BREVO_API_KEY: "test-only" },
      outboundService: async (req) => {
        calls.push(req.url);
        if (req.url.startsWith("https://api.github.com/repos/" + repo + "/actions/")) {
          assert.equal(req.headers.get("authorization"), "Bearer github-dummy");
          if (control.state === "redirect") return Response.redirect("https://invalid.example/");
          if (req.url.includes("/workflows/")) {
            const run = fixture(control.state);
            if (control.state === "wrong") run.display_title = "D1 backup";
            return Response.json({ workflow_runs: control.state === "missing" ? [] : [run] });
          }
          const steps = [{ name: "Verify the private history destination",
            conclusion: control.state === "disabled" ? "skipped" : "success" }];
          return Response.json({ jobs: [{ conclusion: "success", steps }] });
        }
        assert.equal(req.url, "https://api.brevo.com/v3/smtp/email");
        assert.equal(req.headers.get("api-key"), "test-only");
        mail.push(await req.json());
        return Response.json({ messageId: "fake" }, { status: control.mail });
      }
    }), resourcePersistencePath: dir,
  });
  t.after(() => mf.dispose());
  const kv = await mf.getKVNamespace("EPHEMERAL");
  const worker = await mf.getWorker();
  async function mode(mode) {
    await kv.put("flag:hourly_alerts", JSON.stringify({ mode, publicKey, first: due, testUntil: due + 3000 }));
  }
  const post = async (when, auth, url = endpoint) => (await worker.fetch(url, { method: "POST",
    headers: { ...auth, "X-Test-Now": String(when * 1000) } })).status;
  const tick = (m) => worker.scheduled({ scheduledTime: new Date((due + m * 60) * 1000), cron });
  const status = () => kv.get("history:alerts:last", "json");
  return { tick, post, mode, calls, control, mail, status, kv };
}

test("valid receipt, no anonymous or replayed writes, no unrelated mail", async (t) => {
  const x = await mock(t);
  const when = due + 190;
  await x.tick(10);
  assert.equal(x.calls.length, 0);
  assert.equal(await x.post(when, headers(when)), 404);
  await x.mode("live");
  for (const bad of [{}, headers(when - 121), headers(when + 121), headers(when, "wait,wait,mail"),
                     headers(when, "bad,wait,wait", generateKeyPairSync("ed25519"))]) {
    assert.equal(await x.post(when, bad), 404);
  }
  assert.equal(await x.post(when, headers(when), endpoint+"?force=1"), 404);
  assert.equal(await x.post(when, headers(when)), 204);
  assert.equal(await x.post(when, headers(when)), 409);
  await x.tick(30);
  assert.equal((await x.status()).mac,"ok");
  assert.equal((await x.status()).cloud,"ok");
  assert.equal(x.mail.length,0);
  await x.tick(60.25);
  assert.equal((await x.status()).due,due);
  assert.equal(x.mail.length,0);
});

test("a sleeping or powered-off Mac has no role in detecting an overdue check", async (t) => {
  const x = await mock(t);
  await x.mode("live");
  await x.tick(10);
  await x.tick(20);
  assert.equal(x.mail.length,0);
  await Promise.all([x.tick(30), x.tick(30)]);
  await x.tick(40);
  assert.equal(x.mail.length,1);
  assert.match(x.mail[0].subject,/overdue/);
  assert.deepEqual(x.mail[0].to,[{ email: "support@lazynext.com" }]);
  assert.equal(x.mail[0].bcc,undefined);
  assert.equal(x.mail[0].cc,undefined);
  assert.deepEqual(x.mail[0].headers, { "X-Priority": "1" });
  assert.equal((await x.status()).delivery,"accepted");
  assert.equal(await x.post(due+2480,headers(due+2480)),204);
  await x.tick(50);
  assert.equal((await x.status()).delivery,"quiet");
  assert.equal(x.mail.length,1);
  await x.tick(80);
  assert.equal(x.mail.length,2);
  assert.match(x.mail[1].subject,/missing/);
});

test("a second run with the right title cannot cover up a missing dispatch", async t => {
  const x = await mock(t);
  await x.mode("live");
  await x.kv.put("history:clock:last", JSON.stringify({
    slot: new Date(due * 1000).toISOString().slice(0, 13), state: "accepted", run: 794,
  }));
  assert.equal(await x.post(due+90, headers(due+90)), 204);
  await x.tick(20);
  assert.equal((await x.status()).warning,"absent");
  assert.equal(x.mail.length,1);
  await x.kv.put("history:clock:last", JSON.stringify({
    slot: new Date(due * 1000).toISOString().slice(0, 13), state: "accepted", run: 567,
  }));
  await x.tick(30);
  assert.equal((await x.status()).warning,null);
  assert.equal(x.mail.length,1);
});

test("test mode is single-use, even after an ambiguous response and configuration changes", async (t) => {
  const x = await mock(t,{mail:503});
  await x.mode("observe");
  await x.tick(10);
  assert.equal(x.mail.length,0);
  await x.mode("test");
  await x.tick(20);
  await x.tick(30);
  assert.equal(x.mail.length,1);
  assert.match(x.mail[0].subject,/alerts test/);
  assert.equal((await x.status()).delivery,"uncertain");
  await x.mode("off");
  await x.tick(40);
  assert.equal(x.mail.length,1);
});

for (const [kind,expected] of [["failure","backup"],["disabled","backup"],["missing","absent"],
                               ["wrong","absent"],["redirect","unconfirmed"]]) {
  test("cloud status without Mac for "+kind,async t=>{
    const x=await mock(t,{state:kind});
    await x.mode("live");
    await x.tick(30);
    const status=await x.status();
    assert.equal(status.warning,expected);
    assert.equal(x.mail.length,1);
    assert.ok(!x.calls.some(u=>u.includes("invalid.example")));
  });
}

test("failed local check alerts before timeout, different run never confirms, all recipients pinned",async t=>{
  const x=await mock(t);
  await x.mode("live");
  assert.equal(await x.post(due+90,headers(due+90,"bad,wait,wait")),204);
  await x.tick(10);
  assert.equal((await x.status()).warning,"offline");
  assert.equal(await x.post(due+800,headers(due+800,"0".repeat(32)+",wait,wait")),204);
  await x.tick(30);
  assert.equal((await x.status()).warning,"late");
  assert.equal(x.mail.length,1);
});
