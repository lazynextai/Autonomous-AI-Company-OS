import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeKv } from "./helpers/lift.mjs";

function setup(id, lifetime = 3600000, remaining = 5 * 60000) {
  const expires = Date.now() + remaining;
  const key = "conn:" + id;
  const kv = fakeKv({
    [key]: "credential:target",
    [key + ":app"]: "client:app-secret",
    [key + ":oauth"]: JSON.stringify({
      access_token: "credential", refresh_token: "old", obtained_at: expires-lifetime,
      expires_at: expires, cred_suffix: ":target",
    }),
  });
  const get = kv.get.bind(kv);
  kv.get = async (k, t) => t === "json" ? JSON.parse(await get(k)) : get(k);
  const requests = [];
  const mock = async (url, init) => {
    requests.push({url,init});
    return Response.json({access_token:"replacement", refresh_token:"renewed", expires_in:3600});
  };
  const { refreshConnectorTokens } = loadModule("connect_oauth.ts",{fetch:mock},["refreshConnectorTokens"]);
  return { key, kv, requests, refresh: () => refreshConnectorTokens({EPHEMERAL:kv}) };
}

test("renewal retains target and rotated Tumblr grant without refreshing every ten minutes",async()=>{
  const {key, kv, requests, refresh}=setup("tumblr");
  assert.deepEqual((await refresh()).refreshed,["tumblr"]);
  assert.equal(requests.length,1);
  const {url,init}=requests[0];
  assert.equal(url,"https://api.tumblr.com/v2/oauth2/token");
  assert.equal(init.redirect,"manual");
  assert.equal(init.body.get("client_secret"),"app-secret");
  assert.equal(init.body.get("refresh_token"),"old");
  assert.equal(await kv.get(key),"replacement:target");
  assert.equal((await kv.get(key+":oauth","json")).refresh_token,"renewed");
  assert.deepEqual((await refresh()).refreshed,[]);
  assert.equal(requests.length,1);
});

test("a current, disconnected or manually replaced grant cannot renew an unrelated credential",async()=>{
  for (const installed of ["override:target",null,"credential:changed"]) {
    const {key,kv,requests,refresh}=setup("tumblr");
    if(installed)await kv.put(key,installed);
    else await kv.delete(key);
    await refresh();
    assert.equal(requests.length,0);
    assert.equal(await kv.get(key),installed);
  }
  const fresh=setup("tumblr",3600000,3500000);
  await fresh.refresh();
  assert.equal(fresh.requests.length,0);
});

test("Pinterest authenticates its app in one channel and keeps the selected board",async()=>{
  const {key,kv,requests,refresh}=setup("pinterest");
  await refresh();
  const {init}=requests[0];
  assert.match(init.headers.authorization,/^Basic /);
  assert.equal(init.body.has("client_secret"),false);
  assert.equal(init.body.has("client_id"),false);
  assert.equal(await kv.get(key),"replacement:target");
});

test("a rejected grant can neither overwrite a credential nor echo response text",async()=>{
  const {key,kv}=setup("pinterest");
  const {refreshConnectorTokens}=loadModule("connect_oauth.ts",{
    fetch:async()=>Response.json({error:"sensitive"},{status:401}),
  },["refreshConnectorTokens"]);
  const r=await refreshConnectorTokens({EPHEMERAL:kv});
  assert.deepEqual(r,{refreshed:[],failed:["pinterest"]});
  assert.equal(await kv.get(key),"credential:target");
});
