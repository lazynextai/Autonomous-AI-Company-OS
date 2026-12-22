import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {render} from "../src/render.mjs";
import {example,scenarios,variations,exampleTime} from "../../verification/outcomes/examples.mjs";
import {checkOutcome} from "../../verification/outcomes/check.mjs";

const load = path => readFileSync(new URL(path,import.meta.url),"utf8");

test("public examples use exactly the tested profiles and need no account, upload or outside actions",()=>{
  for (const [name,target] of [["check","engine"],["examples","examples"]]) {
    const code = load("../../verification/outcomes/"+name+".mjs");
    assert.equal(load("../public/outcome-"+target+".js"),code.replace("./check.mjs","./outcome-engine.js"));
  }
  const page=render("outcomes");
  assert.ok(page.includes("Customer access is closed."));
  assert.doesNotMatch(page,/<form|type="file"|type="email"/);
  assert.doesNotMatch(load("../public/outcomes.js"),/fetch\(|sendBeacon|localStorage|sessionStorage|XMLHttpRequest/);
  for (const kind of Object.keys(scenarios)) {
    for (const version of Object.keys(variations)) {
      const pair=example(kind,version);
      assert.equal(pair.plan.scope,"example");
      const finding=checkOutcome(pair.plan,pair.readings,exampleTime);
      assert.equal(finding.status==="review",version==="clean");
    }
  }
});
