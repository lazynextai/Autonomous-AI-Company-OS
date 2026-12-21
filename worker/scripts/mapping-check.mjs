// Exercise two trusted, local, synchronous functions. This is not a runtime
// for untrusted code. Never pass an application handler or a network client.
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { newsletter, recordForInbox } from "../src/delivery/subscriber.ts";

const name = s => typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(s);
const tag = () => randomUUID().replaceAll("-", "");
const address = trace => trace + "@lazynext.invalid";
const same = (data, expected) => data && typeof data === "object" &&
  Object.keys(data).length === Object.keys(expected).length &&
  Object.entries(expected).every(([k,v]) => Object.hasOwn(data,k) && data[k] === v);

/**
 * Map one invented signup through each real field selector, repeat it in
 * reverse order, then deliberately alter the final subscriber. The capture
 * must follow the alteration. Echoing the input would hide this failure.
 * No submitted value, trace, customer name or exception text leaves here.
 */
export function checkMapping(forms, capture = recordForInbox) {
  if (!Array.isArray(forms) || ![1,2,3].includes(forms.length) ||
      !forms.every(f => f && typeof f.map === "function" && name(f.expectedList)) ||
      new Set(forms.map(f => f.expectedList)).size !== 1 || typeof capture !== "function")
    throw Error("Use one to three local mappings with the same isolated test list.");
  const findings = new Set();
  const identities = new Set();
  const attempts = [];
  let challenges = 0, calls = 0;
  const version = "sample-" + tag().slice(0,10);
  for (let form=0;form<forms.length;form++)
    for (let sample=0;sample<2;sample++) attempts.push({form, sample, trace:tag()});
  for (const [pass,sequence] of [attempts,[...attempts].reverse()].entries()) {
    for (const item of sequence) {
      const problem = issue => findings.add("Form " + (item.form + 1) + " · " + issue);
      try {
        const {map, expectedList} = forms[item.form];
        const email = address(item.trace);
        calls++;
        const end = map(email);
        if (!end || !name(end.id)) {
          problem("Missing or unsupported record number");
          continue;
        }
        const final = Object.freeze({id:end.id, email:end.email, destination:end.destination});
        if (final.email !== email) problem("Saved address differs from input");
        if (final.destination !== expectedList) problem("Wrong test list");
        if (!pass) {
          if (identities.has(final.id)) problem("One record reused across attempts");
          identities.add(final.id);
          item.id = final.id;
        } else if (final.id !== item.id) problem("Retry created another record");
        if (final.email !== email || final.destination !== expectedList) continue;
        const attempt = Object.freeze({trace:item.trace, release:version});
        const compare = (row) => same(capture(attempt,Object.freeze(row)),
          {...attempt, id:row.id, mappedEmail:row.email, destination:row.destination});
        if (!compare(final)) problem("Capture differs from final record");
        if (pass) continue;
        for (const [field, value] of [
          ["email",address(tag())], ["destination","other-" + tag()], ["id","new-" + tag()],
        ]) {
          challenges++;
          if (!compare({...final,[field]:value})) problem("Capture hid a changed " + field);
        }
      } catch {
        problem("Could not check the local mapping");
      }
    }
  }
  const ok = !findings.size && challenges === attempts.length * 3 && identities.size === attempts.length;
  return {state:ok ? "sample matched" : "hold", forms:forms.length, signups:attempts.length,
    localCalls:calls, deliberateChanges:challenges, findings:[...findings],
    limit:"Invented values only. No browser, service, delivery or permission was checked."};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const list = "rehearsal";
  const fixture = [{expectedList:list, map:email=>newsletter(email,list)}];
  const reference = checkMapping(fixture);
  const echo = checkMapping(fixture,(attempt,subscriber)=>({
    ...recordForInbox(attempt,subscriber),mappedEmail:address(attempt.trace),
  }));
  console.log(JSON.stringify({reference, inputEchoExample:echo},null,2));
  if (reference.state !== "sample matched" || !echo.findings.includes("Form 1 · Capture hid a changed email"))
    process.exitCode = 1;
}
