/** Local private owner walkthrough. No external calls, saved identity, or credential reads. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { starter } from "./pilot-runtime.mjs";

export async function walkthrough() {
  const local = await starter();
  try {
    const request = async (path, data) => {
      const response = await local.request("owner", "setup" + path, data);
      assert.equal(response.status, 200);
      return response.json();
    };
    const before = await request("");
    assert.equal(before.confirmed_at, null);
    assert.equal(before.profile, null);
    const confirm = {
      instance: before.configuration.instance,
      configuration_hash: before.configuration_hash,
    };
    const selection = await request("/confirm", confirm);
    assert.ok(selection.confirmed_at);
    const profiles = [];
    const names = ["lean-startup", "agency-accessibility", "lean-startup"];
    for (const name of names) {
      const { version } = before.available.find((p) => p.name === name);
      const chosen = await request("/profile", { ...confirm, name, version });
      const checked = await request("");
      assert.deepEqual(chosen.profile, checked.profile);
      assert.equal(checked.profile.name, name);
      assert.equal(checked.profile.version, version);
      assert.equal(checked.effective.external_writes, false);
      profiles.push(name + "@" + version);
    }
    return {
      scope: "Synthetic, private owner review with disposable D1 and KV",
      company: before.configuration.name,
      profiles,
      roles: selection.effective,
      provider_limit_established: false,
      customer_access: false,
    };
  } finally {
    await local.close();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await walkthrough(), null, 2));
}
