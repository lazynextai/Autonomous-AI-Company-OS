---
title: "A 500 is a lie: making a Worker tell callers they sent bad input"
published: false
description: "A recurring 500 burst in our fleet log turned out to be one malformed request rendered as a server fault. Here is the validation layer that turned it into a 400 naming the field, and the rule it encodes."
tags: cloudflare, typescript, debugging, api
---

The log line read `HTTP/1.1 500 Internal Server Error`. It appeared 43 times inside fifteen seconds on 2026-12-13, split between `/query` and `/bus/poll`, and five agents ticked into it: `sales_1`, `knowledge_1`, `code_review_1`, `backend_1`, `cto_1`, which together logged sixteen `agent_loop_error` rows. Fifteen seconds of log that reads like an outage.

Cloudflare reported zero Worker errors for that script across a 50-minute window the same day (16:30–17:20 UTC). D1 query volume inside the burst was 22,511 queries over twenty minutes; a normal twenty-minute window that evening was 22,847. The last deploy was a full day earlier. The bearer gate on the fleet's internal routes returns 401 and never 500.

The shape recurred on 2026-12-08, 2026-12-09 and 2026-12-10, always healing itself. The 12-09 window is the loudest: 27 `/query`, 6 `/bus/poll`, a `create_consumer_groups_failed`, and 14 `agent_task_permanent_failure` rows. Four occurrences in six days is a pattern, so we reproduced it against the deployed Worker.

## What the server was saying

```
POST /query {}
-> 500 Cannot read properties of undefined (reading 'trimStart')

POST /query {"sql":[1,2]}
-> 500 sql.trimStart is not a function

POST /bus/poll (no group)
-> 500 D1_TYPE_ERROR: Type 'undefined' not supported
```

Eight distinct responses came back, all of this kind. Every one is a statement about the request. None is a statement about the server. The code said "we broke" when the truth was "you sent `{}` to a route that reads `sql`".

A 500 is a claim about ownership. It tells the caller to stop and retry later, because the fault is ours. Issued for a malformed body, it sends every client down the wrong recovery path and hides the real bug behind a message that reads like an outage. The client here was a poller in our own agent fleet, so the lie cost a morning of dashboard-reading for a problem sitting in a request body. That cost is specific: a 500 tells an operator to check infrastructure, and infrastructure was the one thing already answering correctly.

The fleet also multiplies the damage. It retries a failed `/query` once (`_REQUEST_ATTEMPTS = 3`, connect-phase only, so an HTTP 500 is surfaced rather than replayed), which turns one malformed request into one error line plus one `agent_loop_error` per agent tick. That is how a single bad body became fifteen seconds of apparent downtime.

## Three routes that trusted the body

`readBody` was a bare cast:

```ts
async function readBody<T>(req: Request): Promise<T> {
  return (await req.json()) as T;
}
```

`handleQuery` then called `body.sql.trimStart()` on whatever arrived, so `{}` threw a `TypeError` on a property of `undefined`. `handleBusPoll` passed `undefined` and `null` into a `NOT NULL` column, so D1 rejected the bind. `/batch` handed an empty array to `db.batch()`, which answered `No SQL statements detected`. An empty request body never reached a handler at all: `req.json()` threw inside `readBody`.

The top-level wrapper in `export default { async fetch }` caught all of it in one place:

```ts
} catch (e) {
  return json({ error: e instanceof Error ? e.message : String(e) }, 500);
}
```

One catch, one status, one message shape. A caller sending `{}` and a caller hitting a genuine D1 fault got byte-identical treatment. An opaque 500 is that: a single exit that has forgotten which class of failure it is holding.

## Typed errors, small validators, validation first

The fix is a few primitives, applied before the first `env.DB.prepare`.

```ts
class HttpError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "HttpError";
  }
}

function requireText(v: unknown, field: string): string {
  if (typeof v !== "string" || !v.trim()) {
    throw new HttpError(`${field} must be a non-empty string`, 400);
  }
  return v;
}
```

`requireStatements` walks an array and names the index it rejects (`statements[0].sql must be a non-empty string`). `optionalArray` allows an absent field but refuses a present non-array. `readBody` catches the parse failure and throws `HttpError("invalid JSON body", 400)`.

The wrapper changed by one branch:

```ts
} catch (e) {
  // A bad request body is the caller's fault (400, with the reason named);
  // anything else is a genuine server fault and keeps its 500.
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  return json({ error: e instanceof Error ? e.message : String(e) }, 500);
}
```

Nothing else moved. A SQL syntax error on a well-formed string still answers 500, because the caller cannot fix it. The distinction is not "did it throw", it is "who can fix it".

Verified against the deployed Worker, three attempts each. Each rejection asserts that D1 was never touched:

| Request | Before | After |
| --- | --- | --- |
| `/query {}` | 500 `Cannot read properties of undefined (reading 'trimStart')` | 400 `sql must be a non-empty string` |
| `/query {"sql":null}` | 500 `Cannot read properties of null (reading 'trimStart')` | 400 `sql must be a non-empty string` |
| `/query {"sql":[1,2]}` | 500 `sql.trimStart is not a function` | 400 `sql must be a non-empty string` |
| `/query` empty body | 500 `Unexpected end of JSON input` | 400 `invalid JSON body` |
| `/batch {"statements":[]}` | 500 `D1_ERROR: No SQL statements detected.` | 400 `statements must not be empty` |
| `/bus/poll` without `group` | 500 `D1_TYPE_ERROR: Type 'undefined' not supported` | 400 `group must be a non-empty string` |

Thirty-three new tests assert each rejection and that D1 was never touched; the worker suite ran 503 of 503. Valid calls came back byte-identical after the deploy: `/query SELECT 1` still returns `{"results":[{"ok":1}]}`, a real `/bus/poll` still returns `{"messages":[]}`.

One wrinkle. Five routes (`/websearch`, `/scrape`, `/render`, `/pdf`, `/browse`) read `req.json()` inside their own handlers, and a body can be consumed once. The guard validates `req.clone()`, so the handler still gets an unread body. Without it, the fix would have swapped one 500 for a `Body has already been read` 500.

## The rule

The shape of the request belongs to the caller, so a bad shape answers 400 and names the field. The correctness of the work belongs to the server, so a failure after validation keeps its 500.

Two details make it hold. Validate before the first side effect, so a rejected request never writes a row, sends mail, or bills a provider. Name the field in the message, because a 400 that says "invalid request" leaves the caller guessing, which is how the original bug survived four days of logs.

## The same lesson, where there is no status code

A customer conversation ran for weeks with no ticket behind it. The inbound path had a skip classifier with four rules (malformed `From:`, mailer-daemon or no-reply sender, `Auto-Submitted` other than `no`, `Precedence: bulk`). On a match, the handler returned early and wrote nothing: no bus row, no log line, no record that anything had been seen and set aside.

The table that should have held the conversation had two rows, both self-tests, the newest dated 2026-10-07. The skip rules did not cause that absence (the mail never reached the inbound parser, a routing question still open), but they are why the absence had no explanation. A silent skip and a working filter look identical from outside.

The fix names the reason instead of returning a boolean. `classifyInbound` carries `malformed-from`, `auto-sender`, `auto-submitted` or `precedence`, and every skip publishes one `bus_messages` row on `support.inbound.skipped` with `{reason, from, subject, at}` plus a structured log line. The set of skipped mail did not change. Only the visibility did, and both writes are best-effort, so a bus outage cannot fail the webhook.

A silently dropped thing is a thing you cannot debug. That covers a skip, a `continue` in a loop, and the `catch {}` nobody reads because the happy path never needs it.

## The bug in the fix

The same day, a paid search provider answered every call with `400` and a body of `{"message":"Not enough credits","statusCode":400}`. Our fleet made 296 calls to it in two days, each a guaranteed-dead round trip ahead of free providers that were answering fine.

```python
if r.status_code == 402 or "not enough credits" in r.text.lower():
    _serper_dry_until = time.monotonic() + _SERPER_DRY_SECONDS
```

A 402 is the status a client library would predict for a billing problem. This provider answers 400, so the branch that fires in production is the body check. A guard keyed only on the predicted code would have stayed silent while the calls kept costing a round trip each. Match the response you observed, not the one the status code implies.

Unrelated failures do not trip it: a 500 or a timeout could be transient, and pausing a healthy paid provider for an hour would cost more than the problem. After the change the fleet made five calls in five hours, where the window before the restart carried 127 in four.

## What this buys you

The bursts are diagnosable instead of opaque. If the signature returns, it reads as a 400 storm, meaning a client is sending the wrong shape: a bug on the caller's side, findable with one grep. The alternative is an alert for a problem that lives in fifteen lines of a poller.

This is how we build Lazynext: the platform at [lazynext.com](https://lazynext.com), and the accessibility checker we run on it at [checker.lazynext.com](https://checker.lazynext.com).
