import assert from "node:assert/strict";
import { test } from "node:test";
import * as OTPAuth from "otpauth";
import { ownerAuthenticator } from "../lib/owner-authenticator.ts";

test("an enrolled owner needs a valid six-digit code from the existing authenticator", async () => {
  const secret = new OTPAuth.Secret({ size: 20 });
  const device = new OTPAuth.TOTP({ secret });
  const calls = [];
  const check = await ownerAuthenticator(async (path, { key }) => {
    calls.push([path, key]);
    return Response.json({ value: key === "flag:two_factor" ? "true" : secret.base32 });
  });
  assert.deepEqual(calls, [["/kv/get", "flag:two_factor"], ["/kv/get", "2fa:secret"]]);
  assert.equal(typeof check, "function");
  assert.equal(check(device.generate()), true);
  for (const invalid of [null, 123456, {}, "", "12345", "      ", "12 3456", "0000000"]) {
    assert.equal(check(invalid), false);
  }
});

test("unavailable, disabled or incomplete checks cannot authorize the owner", async () => {
  for (const failedKey of ["flag:two_factor", "2fa:secret"]) {
    for (const missing of [
      () => { throw new Error("offline"); },
      () => new Response("not JSON"),
      () => Response.json({ value: "true" }, { status: 503 }),
      () => Response.json({ error: "unavailable" }),
      () => Response.json({ value: null }),
      () => Response.json({ value: "false" }),
      () => Response.json({ value: "malformed!" }),
      () => Response.json({ value: "" }),
      () => Response.json({ value: 1 }),
    ]) {
      const check = await ownerAuthenticator(async (_, { key }) => {
        if (key === failedKey) return missing();
        return Response.json({ value: key === "flag:two_factor" ? "true" : new OTPAuth.Secret({ size: 20 }).base32 });
      });
      assert.equal(check, null);
    }
  }
});
