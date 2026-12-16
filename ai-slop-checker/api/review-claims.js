"use strict";
// No network, subprocesses, templates or source snippets in the output.
const {readFileSync,statSync} = require("node:fs");
const {review} = require("../src/claim-review.js");

function localFile(file) {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size>200000) throw new Error("Use a small local file.");
  return readFileSync(file,"utf8");
}
function run(args) {
  const failOnIncrease = args.at(-1)==="--fail-new";
  if (failOnIncrease) args.pop();
  if (![2,3].includes(args.length)) throw new Error("Use two drafts and an optional policy.");
  const rules = args[2] ? JSON.parse(localFile(args[2])) : undefined;
  const result = review(localFile(args[0]), localFile(args[1]), rules);
  console.log(JSON.stringify(result,null,2));
  return failOnIncrease && result.increases ? 1 : 0;
}
if (require.main===module) {
  try { process.exitCode=run(process.argv.slice(2)); }
  catch {
    console.error("Check the drafts and policy. Usage is node api/review-claims.js before.txt after.txt [policy.json] [--fail-new]");
    process.exitCode=2;
  }
}
