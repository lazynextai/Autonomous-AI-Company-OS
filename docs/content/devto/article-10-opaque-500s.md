---
title: "A 500 is a lie: making a Worker tell callers they sent bad input"
published: false
description: "A recurring 500 burst in our fleet log turned out to be one malformed request rendered as a server fault. Here is the validation layer that made it a 400 naming the field, and the rule it encodes."
tags: cloudflare, typescript, debugging, api
---

The log line read `HTTP/1.1 500 Internal Server Error`. It appeared 43 times inside fifteen seconds on 2026-12-13, split between `/query` and `/bus/poll`, and the agents that ticked during that window wrote sixteen `agent_loop_error` rows across five of them. Fifteen seconds of logs that read like an outage.

Cloudflare said otherwise. Analytics reported zero Worker errors for that script across a sampled hour of the same day (16:30–17:20 UTC). D1 query volume inside the burst window was 22,511 queries over twenty minutes; a normal twenty-minute window the same evening was 22,847. The last deploy was a full day earlier. The bearer gate on the fleet's internal routes returns 401 and never 500.

The bursts also repeated. The same shape showed up on 2026-12-08, 2026-12-09 and 2026-12-10, always healing itself. Four occurrences in six days is a pattern, so we reproduced it against the deployed Worker, three times per request shape.

## What the server was saying

Three tries per request shape produced eight distinct responses; five cover the pattern:

```
POST /query {}
-> 500 Cannot read properties of undefined (reading 'trimStart')

POST /query {"sql":null}
-> 500 Cannot read properties of null (reading 'trimStart')

POST /query {"sql":[1,2]}
-> 500 sql.trimStart is not a function

POST /query (empty body)
-> 500 Unexpected end of JSON input

POST /bus/poll (no group)
-> 500 D1_TYPE_ERROR: Type 'undefined' not supported
```

Every one of those is a statement about the request. None of them is a statement about the server. The response code said "we broke" when the truth was "you sent `{}` to a route that reads `sql`".

A 500 is a claim about ownership. It tells the caller to stop and try again later, because the fault is on our side. Issued for a malformed body, it sends every client down the wrong recovery path and hides the real bug behind a message that reads like an outage. Here the client was a poller in our own agent fleet, so the lie cost a morning of dashboard-reading for a problem that was sitting in a request body.

## Three lines of root cause

The handler code trusted the shape of every body.

```ts
// worker/src/index.ts, before
async function readBody<T>(req: Request): Promise<T> {
  return (await req.json()) as T;   // malformed JSON throws, untyped result
}
```

`handleQuery` then called `body.sql.trimStart()` on whatever arrived, so `{}` threw a `TypeError` on a property of `undefined`. `handleBusPoll` passed `undefined` and `null` straight into a `NOT NULL` column, so D1 rejected the bind with `D1_TYPE_ERROR`. `/batch` handed an empty array to `db.batch()`, which answered `No SQL statements detected`.

Then the top-level wrapper in `export default { async fetch }` caught all of it in one place and rendered every throw the same way:

```ts
} catch (e) {
  return json({ error: e instanceof Error ? e.message : String(e) }, 500);
}
```

One catch block, one status, one message shape. A caller sending `{}` and a caller hitting a genuine D1 fault got byte-identical treatment. That is what an opaque 500 is: a single exit that has forgotten which class of failure it is holding.

## Typed errors, small validators, validation first

The fix is a small set of primitives, applied before the first `env.DB.prepare`.

```ts
/** 400 for a bad request body, mapped to a status by the fetch wrapper. */
class HttpError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "HttpError";
  }
}

/** A non-empty string field, or a 400 naming the offending field. */
function requireText(v: unknown, field: string): string {
  if (typeof v !== "string" || !v.trim()) {
    throw new HttpError(`${field} must be a non-empty string`, 400);
  }
  return v;
}
```

`requireStatements` walks an array and names the index it rejects (`statements[0].sql must be a non-empty string`). `optionalArray` allows an absent field but refuses a present non-array. `readBody` now catches the parse failure and throws `HttpError("invalid JSON body", 400)` instead of letting `req.json()` surface as an opaque 500.

The wrapper changed by one branch:

```ts
} catch (e) {
  // A bad request body is the caller's fault (400, with the reason named);
  // anything else is a genuine server fault and keeps its 500.
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  return json({ error: e instanceof Error ? e.message : String(e) }, 500);
}
```

Nothing else moved. A SQL syntax error on a well-formed string still answers 500, because the caller has no way to fix it. The distinction is not "did it throw", it is "who can fix it".

Verified against the deployed Worker, three attempts each:

| Request | Before | After |
| --- | --- | --- |
| `/query {}` | 500 `Cannot read properties of undefined (reading 'trimStart')` | 400 `sql must be a non-empty string` |
| `/query {"sql":null}` | 500 `Cannot read properties of null (reading 'trimStart')` | 400 `sql must be a non-empty string` |
| `/query {"sql":[1,2]}` | 500 `sql.trimStart is not a function` | 400 `sql must be a non-empty string` |
| `/query` empty body | 500 `Unexpected end of JSON input` | 400 `invalid JSON body` |
| `/batch {"statements":[]}` | 500 `D1_ERROR: No SQL statements detected.` | 400 `statements must not be empty` |
| `/bus/poll` without `group` | 500 `D1_TYPE_ERROR: Type 'undefined' not supported` | 400 `group must be a non-empty string` |

Thirty-three new tests assert each rejection and that D1 was never touched; the worker suite ran 503 of 503. Well-formed calls came back byte-identical after the deploy: `/query SELECT 1` still returns `{"results":[{"ok":1}]}`, a real `/bus/poll` still returns `{"messages":[]}`.

There is a wrinkle worth copying. Five routes (`/websearch`, `/scrape`, `/render`, `/pdf`, `/browse`) read `req.json()` inside their own handlers, and a `Request` body can only be consumed once. The guard reads `req.clone()` and validates the copy, so the handler still gets an unread body. Without it, the fix would have swapped one 500 for a `Body has already been read` 500.

## The rule

The shape of the request belongs to the caller, so a bad shape answers 400 and names the field. The correctness of the work belongs to the server, so a failure after validation keeps its 500.

Two details make that rule hold up in practice. Validate before the first side effect, not after it, so a rejected request never writes a row, sends mail, or bills a provider. And name the field in the message, because a 400 that says "invalid request" forces the caller to guess, which is how the original bug survived four days of logs.

## The same lesson, in a place with no status code

A customer conversation ran for weeks with no ticket behind it. The inbound path had a skip classifier with four rules (a malformed `From:`, a mailer-daemon or no-reply sender, `Auto-Submitted` other than `no`, `Precedence: bulk`). When a message matched one, the handler returned early and wrote nothing: no bus row, no log line, no record that anything had been seen and set aside.

The table that should have held the conversation had two rows, both self-tests, newest one dated 2026-10-07. The skip rules did not cause that absence (the mail never reached the inbound parser at all, a routing question that is still open), but they are the reason the absence had no explanation. A silent skip and a working filter look identical from the outside, and the difference is the whole bug.

The fix names the reason instead of returning a boolean. `classifyInbound` now carries `malformed-from`, `auto-sender`, `auto-submitted` or `precedence`, and every skip publishes one `bus_messages` row on `support.inbound.skipped` with `{reason, from, subject, at}` plus a structured log line. The set of skipped mail did not change. Only the visibility did, and both writes are best-effort, so a bus outage cannot fail the webhook.

A silently dropped thing is a thing you cannot debug. That applies to a skip, to a `continue` inside a loop, and to the `catch {}` that swallows an error because the happy path never looks at it.

## The bug in the fix

The same day, a paid search provider was answering every call with `400` and a body of `{"message":"Not enough credits","statusCode":400}`. Our fleet made 296 calls to it in two days, each one a guaranteed-dead round trip sitting first in a cascade of free providers that were answering fine.

The guard we added pauses that provider for an hour when the account runs dry:

```python
if r.status_code == 402 or "not enough credits" in r.text.lower():
    _serper_dry_until = time.monotonic() + _SERPER_DRY_SECONDS
```

A 402 is the status a client library would predict for a billing problem, and the first version of this guard was written against that prediction. The provider answers 400. The branch that fires in production is the body check, and a guard keyed only on the predicted code would have stayed silent while the calls kept costing a round trip each. Match the response you observed, not the one the status code implies.

Unrelated failures do not trip the guard: a 500 or a timeout could be transient, and pausing a healthy paid provider for an hour would cost more than the problem it fixes. After the change the fleet made five calls in five hours where the same window before the restart carried 127 in four.

## What this buys you

The bursts are now diagnosable instead of opaque. If the same log signature returns, it will read as a 400 storm, and a 400 storm means a client is sending the wrong shape. That is a bug in the client, and it is findable in one grep. The alternative, which is what we had, is a page-worthy alert for a problem that lives in fifteen lines of a poller.

This is how we build Lazynext: the platform at [lazynext.com](https://lazynext.com), and the accessibility checker we run on it at [checker.lazynext.com](https://checker.lazynext.com).
