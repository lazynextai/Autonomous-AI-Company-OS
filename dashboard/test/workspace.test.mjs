import { test } from "node:test";
import assert from "node:assert/strict";
import { agencyOrigin, openFromBinding, practice, workspaceOrigin } from "../lib/workspace.ts";

const allowed = "agency-sample.lazynext.com";
const blocked = [
  "workspace.lazynext.com",
  "agency-.lazynext.com",
  "agency-tenant-.lazynext.com",
  "agency-sample.lazynext.com.example.org",
  "agency-test.lazynext.com:3000",
  "https://agency-test.lazynext.com",
  "agency-test.lazynext.com/path",
  "agency-other.lazynext.com?url=x",
  "agency-sample.lazynext.com https://example.invalid",
];

test("no agency destination or alternate access without deliberate configuration", async () => {
  const calls = [];
  const env = {
    WORKSPACE_OWNER: {
      open() {
        calls.push("practice");
        return "a".repeat(64);
      },
    },
    AGENCY_OWNER: {
      openAgency(host) {
        calls.push(host);
        return "b".repeat(64);
      },
    },
  };
  for (const host of [undefined, "", ...blocked]) {
    assert.equal(agencyOrigin(host), null);
    assert.equal(await openFromBinding(env, "open-agency", host), null);
  }
  assert.equal(await openFromBinding(env, null, allowed), null);
  assert.equal(await openFromBinding(env, "unknown", allowed), null);
  assert.equal(await openFromBinding({ WORKSPACE_OWNER: env.WORKSPACE_OWNER }, "open-agency", allowed), null);
  assert.deepEqual(calls, []);
  assert.equal(workspaceOrigin("open", allowed), practice);
  assert.equal(workspaceOrigin("open-agency", allowed), "https://" + allowed);
  assert.equal(await openFromBinding(env, "open", allowed), "a".repeat(64));
  assert.equal(await openFromBinding(env, "open-agency", allowed), "b".repeat(64));
  assert.deepEqual(calls, ["practice", allowed]);
  assert.equal(await openFromBinding({ WORKSPACE_OWNER: { open: () => "not a pass" } }, "open"), null);
});

test("dashboard permits the exact owner endpoint and never a subdomain wildcard", async () => {
  let iteration = 0;
  const old = process.env.NEXT_PUBLIC_AGENCY_HOST;
  const policy = async (host) => {
    process.env.NEXT_PUBLIC_AGENCY_HOST = host;
    const { default: config } = await import("../next.config.mjs?policy=" + iteration++);
    const [area] = await config.headers();
    return area.headers.find((header) => header.key === "Content-Security-Policy").value;
  };
  try {
    const base = await policy("");
    assert.ok(base.includes(practice + "/api/open"));
    assert.ok(!base.includes("agency-") && !base.includes("*.lazynext.com"));
    const withHost = await policy(allowed);
    assert.equal(
      withHost,
      base.replace(practice + "/api/open", practice + "/api/open https://" + allowed + "/api/open"),
    );
    for (const host of blocked) await assert.rejects(policy(host), /Invalid dedicated/);
  } finally {
    if (old === undefined) delete process.env.NEXT_PUBLIC_AGENCY_HOST;
    else process.env.NEXT_PUBLIC_AGENCY_HOST = old;
  }
});

test("only approved public positioning is bundled, independent of the companion project", async () => {
  const { default: config } = await import("../next.config.mjs");
  const offer = JSON.parse(config.env.NEXT_PUBLIC_LAZYNEXT_OFFER);
  assert.deepEqual(Object.keys(offer).sort(), ["mission", "name", "proposal", "work"]);
  assert.match(offer.name, /Signup reviews and handovers/);
  assert.match(offer.proposal, /\$450/);
  assert.match(offer.work, /independent review/);
});
