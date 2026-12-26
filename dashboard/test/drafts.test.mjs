import test from "node:test";
import assert from "node:assert/strict";
import {
  example,
  empty,
  validEdition,
  validInbox,
  projectFile,
  readProject,
  buildAll,
  changes,
} from "../lib/studio.ts";
import { runDesk, responseRule, sampleInbox, replyFile, week } from "../lib/draft-desk.ts";

const now = 1900000000000,
  day = 86400000,
  inbox = sampleInbox(now);
const base = empty(example);
const ready = runDesk(inbox, example, now);

test("the owner can draft once, by item or in a group, without resending or replacing edits", () => {
  assert.equal(inbox.messages.length, 7);
  assert.ok(validInbox(inbox));
  const first = runDesk(inbox, example, now, 0);
  assert.equal(first.messages.filter((x) => x.reply).length, 1);
  assert.match(first.messages[0].reply, /Field Notes/);
  first.messages[0].reply = "A hand-edited response.";
  const again = runDesk(first, example, now + day);
  assert.equal(again.messages[0].reply, "A hand-edited response.");
  assert.equal(again.messages.filter((x) => x.reply).length, 3);
  assert.equal(
    runDesk(again, example, now + day).messages.every((m, i) => again.messages[i] === m),
    true,
  );
  assert.doesNotMatch(replyFile(again, now + day), /refund|stop sending|how does/i);
  assert.throws(() => replyFile(again, now + 14 * day));
  assert.equal(inbox.messages.filter((x) => x.reply).length, 0);
});
test("money questions, blocked accounts, old mail, preferences and partial keywords stay out", () => {
  for (const patch of [
    ...["Bounced", "Opted out", "Reported spam", "Already answered"].map((status) => ({ status })),
    { received: now - 14 * day },
    { received: now + 1 },
    { channel: "Comment", prompt: "DetailsX" },
    { channel: "Comment", prompt: "No more messages, details" },
    ...[
      "How much does this cost?",
      "What bill is going to my account?",
      "How do I opt out?",
      "What about privacy?",
      "unsubscribe",
      "Details. I want a refund.",
      "Stop",
      "Do NOT send me details",
    ].map((prompt) => ({ prompt })),
  ]) {
    const m = { ...inbox.messages[0], ...patch };
    assert.notEqual(responseRule(m, inbox, now), "Ready to draft");
    assert.equal(runDesk({ ...inbox, messages: [m] }, example, now).messages[0].reply, "");
    assert.throws(() => replyFile({ ...inbox, messages: [{ ...m, reply: "Stale reply." }] }, now));
  }
  assert.equal(responseRule({ ...inbox.messages[1], prompt: "DETAILS?" }, inbox, now), "Ready to draft");
  assert.equal(
    responseRule({ ...inbox.messages[0], received: now - 14 * day + 1 }, inbox, now),
    "Ready to draft",
  );
});
test("a saved project can carry copy and rules, never destinations, automatic operation or privileges", () => {
  const project = { ...base, inbox: ready };
  assert.deepEqual(changes(base, project), ["reply drafts"]);
  const reopened = readProject(projectFile([base, project]));
  assert.deepEqual(reopened[1], project);
  assert.deepEqual(buildAll(reopened[1]), buildAll(base));
  for (const v of [
    null,
    {},
    undefined,
    { ...ready, send: true },
    { ...ready, automatic: true },
    { ...ready, keyword: "" },
    { ...ready, greeting: "team@example.invalid" },
    { ...ready, messages: Array(17).fill(ready.messages[0]) },
    ...[
      { reply: "api_key=fake" },
      { to: "name" },
      { approved: true },
      { status: "Invalid" },
      { received: NaN },
      { prompt: "\t" },
      { channel: "SMS" },
      { trigger: "tomorrow" },
    ].map((patch) => ({ ...ready, messages: [{ ...ready.messages[0], ...patch }] })),
  ]) {
    assert.ok(!validEdition({ ...base, inbox: v }));
  }
  const days = week(example, "My newsletter", "My post");
  assert.equal(new Set(days.map(([day]) => day)).size, 7);
  assert.match(days[0][2], /My post/);
  assert.match(days[4][2], /My newsletter/);
});
