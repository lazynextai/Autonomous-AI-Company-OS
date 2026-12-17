import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./helpers/lift.mjs";

function fixture(failAt) {
  const calls = [];
  const visit = (name) => {
    calls.push(name);
    if (name === failAt) throw new Error("test fault");
  };
  const page = {
    setViewport: async () => {},
    setUserAgent: async () => {},
    goto: async () => visit("goto"),
    url: () => "https://example.invalid/",
    title: async () => "Test",
    $eval: async () => "Heading",
    isClosed: () => false,
    close: async () => visit("closePage"),
  };
  const browser = {
    sessionId() {
      visit("sessionId");
      return "reusable";
    },
    async pages() {
      visit("pages");
      return [page];
    },
    async newPage() {
      visit("newPage");
      return page;
    },
    async close() {
      visit("close");
    },
    async disconnect() {
      visit("disconnect");
    },
  };
  const puppeteer = {
    async launch(_binding, opts) {
      visit("launch");
      assert.equal(opts, undefined);
      return browser;
    },
    async sessions() {
      visit("sessions");
      return [{ sessionId: "reusable" }];
    },
    async connect() {
      visit("connect");
      return browser;
    },
  };
  const { handleBrowse } = loadModule(
    "scrape.ts",
    {
      puppeteer,
      isPublicHttpUrl: () => true,
      json: (data, status = 200) => Response.json(data, { status }),
    },
    ["handleBrowse"],
  );
  const invoke = (extra) =>
    handleBrowse(
      {
        json: async () => ({
          fresh: true,
          actions: [{ goto: "https://example.invalid/" }, { read: "h1" }],
          ...extra,
        }),
      },
      { BROWSER: {} },
    );
  return { calls, invoke };
}

test("fresh mode never touches a leased page and releases the entire browser", async () => {
  const { calls, invoke } = fixture();
  const data = await (await invoke({ keep: false })).json();
  assert.equal(data.isolated, true);
  assert.equal("sessionId" in data, false);
  assert.equal(data.results[1].read, "Heading");
  assert.deepEqual(calls, ["launch", "newPage", "goto", "close"]);
});

test("fresh mode refuses ambiguous requests before allocating a browser", async () => {
  const { calls, invoke } = fixture();
  for (const extra of [{ fresh: "true" }, { sessionId: "xyz" }, { page: 0 }, { keep: true }, { keep: 1 }]) {
    assert.equal((await invoke(extra)).status, 400);
  }
  assert.deepEqual(calls, []);
});

test("launch and page faults never trigger reuse", async () => {
  for (const point of ["launch", "newPage", "goto"]) {
    const { calls, invoke } = fixture(point);
    const res = await invoke();
    if (point === "goto") assert.equal((await res.json()).results[0].error, "test fault");
    else assert.equal(res.status, 502);
    if (point === "launch") assert.deepEqual(calls, ["launch"]);
    else assert.equal(calls.at(-1), "close");
    assert.ok(!calls.some((name) => ["sessions", "pages", "connect", "disconnect"].includes(name)));
  }
});

test("reconnect mode continues to return the session and disconnect", async () => {
  const { calls, invoke } = fixture();
  const data = await (await invoke({ fresh: false, sessionId: "reusable", keep: false })).json();
  assert.equal(data.sessionId, "reusable");
  assert.deepEqual(calls, ["connect", "sessionId", "pages", "goto", "closePage", "disconnect"]);
});
