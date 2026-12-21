// A local exercise for trusted functions. Never load code or an endpoint from
// a schedule. Each schedule gets fresh adapter and test-list state.
import { lstatSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { compareOverlap, overlapExample, overlapRecipe, replayOverlap } from "../../marketing/public/order-overlap.js";
import { checkMapping } from "./mapping-check.mjs";
import { newsletter, recordForInbox } from "../src/delivery/subscriber.ts";

function pairs(size) {
  if (![1,2,3].includes(size)) throw Error("Use one to three local forms.");
  const ids = [..."ABCDEF"].slice(0, 2 * size);
  return ids.flatMap((l,i) => ids.slice(i+1).map(r=>l+r));
}

// Capture from the end of the local mapping. An idempotent list refuses to
// overwrite an old record, so an error during a repeat can disappear from
// the final rows. A second check inspects every attempted write as well.
export function connector(create, forms, capture=recordForInbox) {
  pairs(forms);
  if (typeof create !== "function" || typeof capture !== "function") throw Error("Supply a local selector factory and capture function.");
  const factory = () => {
    const map = create(), rows = new Map();
    return {
      begin({ trace, email, destination, release, form, width, repeat }) {
        if (typeof map !== "function" || form > forms) throw Error("Unsupported local form.");
        const finish = map(Object.freeze({email, destination, form, width, repeat}));
        return () => {
          const subscriber = finish();
          const row = capture(Object.freeze({trace,release}),Object.freeze({
            id:subscriber.id,email:subscriber.email,destination:subscriber.destination,
          }));
          if (!rows.has(row.id)) rows.set(row.id,Object.freeze({...row}));
          return row;
        };
      },
      read() { return {complete:true,records:[...rows.values()]}; },
    };
  };
  const control = () => {
    try {
      const map = create();
      const controls = Array.from({length:forms},(_,i)=>{
        const observed = new Map();
        return {
          expectedList:"test-list",
          map(email) {
            const past = observed.get(email);
            if (!past) observed.set(email,observed.size === 0 ? 390 : 1280);
            return map(Object.freeze({email,form:i+1,destination:"test-list",width:observed.get(email),repeat:past?1:0}))();
          },
        };
      });
      return checkMapping(controls,capture).state === "sample matched";
    } catch { return false; }
  };
  return Object.freeze({forms,factory,control});
}

export function compareConnectors(before,after) {
  if (before.forms !== after.forms) throw Error("Compare the same forms.");
  const totals = {pairs:0,orders:0,initial:0,remaining:0,regressions:0,fixed:0,previouslyHidden:0};
  const controlBefore = before.control(), controlAfter = after.control();
  let example=null, regression=null;
  for (const pair of pairs(before.forms)) {
    const result = compareOverlap(pair,before.factory,after.factory);
    totals.pairs++;
    totals.orders += result.total;
    totals.initial += result.beforeHeld;
    totals.remaining += result.afterHeld;
    totals.regressions += result.lost;
    totals.fixed += result.fixed;
    totals.previouslyHidden += result.missed;
    example ??= result.first;
    regression ??= result.regression;
  }
  return {
    controlBefore,controlAfter,...totals,example,regression,
    status:!controlAfter || totals.remaining ? "hold" : "sample matched",
    scope:"Invented pairs. No live service or browser. No permission or release decision.",
  };
}

export const separateFieldsSample = () => input => () => newsletter(input.email,input.destination);
export function sharedFieldSample() {
  let email;
  return input => {
    email=input.email;
    return () => newsletter(email,input.destination);
  };
}

function fromFile(name) {
  const stat=lstatSync(name);
  if (!stat.isFile() || stat.size>256 || !stat.size) throw Error();
  const text=readFileSync(name,"utf8").trim();
  if (text.includes("\\") || text.split(":").length!==4) throw Error();
  const value=JSON.parse(text);
  if (value?.format!=="lazynext-overlap/1" || Object.keys(value).length!==3) throw Error();
  return overlapRecipe(value.pair,value.steps);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const args=process.argv.slice(2);
    if (args.length>1) throw Error();
    if (args.length) {
      const saved=fromFile(args[0]);
      const compare = Object.fromEntries(["shared","double","second","fixed"].map(name=>{
        const trial=replayOverlap(overlapExample(name),saved);
        return [name,{outcome:trial.result,firstProblem:trial.first<0?null:trial.first+1,lastList:trial.ending}];
      }));
      console.log(JSON.stringify({saved,compare},null,2));
    } else {
      const result=compareConnectors(connector(sharedFieldSample,3),connector(separateFieldsSample,3));
      console.log(JSON.stringify(result,null,2));
      if (!result.initial || !result.controlBefore || result.status!=="sample matched") process.exitCode=1;
    }
  } catch {
    console.error("Choose one small, unchanged local overlap order. No form ran outside this device.");
    process.exitCode=2;
  }
}
