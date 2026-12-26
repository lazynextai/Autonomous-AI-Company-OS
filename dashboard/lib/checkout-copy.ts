// This module has no provider bindings. Only symbolic test actions can enter.
// Keep checkout attempts, provider events and the shop ledger separate so a
// success page alone cannot unlock an example subscription.
export type TestOffer = "Team" | "Scale" | "Review";
export const offers = {
  Team: { cents: 4900, monthly: true },
  Scale: { cents: 19900, monthly: true },
  Review: { cents: 45000, monthly: false },
} as const;

export const actions = {
  paid: "Pay with test success",
  declined: "Decline for low funds",
  invalid: "Reject an invalid card",
  cancel: "Leave checkout",
  delayed: "Delay the receipt",
  deliver: "Deliver the late receipt",
  wrong: "Change the amount by one cent",
  wrongOrder: "Swap the order number",
  replay: "Repeat the same receipt",
  duplicate: "Record a second charge",
  half: "Refund half",
  refund: "Refund balance",
  renew: "Renew for one month",
  missed: "Decline a renewal",
  retry: "Retry the renewal",
  stop: "Cancel immediately",
  endLater: "Cancel at the end of the month",
  resume: "Keep renewing",
  finalDay: "Reach the end of the month",
  conflict: "Change a repeated receipt",
  excess: "Refund one cent too much",
} as const;
export type Action = keyof typeof actions;
type Kind = "charge" | "refund";
type Entry = { id: number; order: number; cycle: number; kind: Kind; cents: number };
type Stage =
  | "open"
  | "pending"
  | "active"
  | "ending"
  | "declined"
  | "cancelled"
  | "overdue"
  | "refunded"
  | "hold";
export type Copy = {
  plan: TestOffer;
  start: number;
  end: number;
  stage: Stage;
  attempts: number;
  provider: Entry[];
  posted: Entry[];
  log: string[];
  cycle: number;
};
export const fmt = (cents: number) => "$" + (cents / 100).toFixed(2);
export const stateText: Record<Stage, string> = {
  open: "Ready for a test",
  pending: "Waiting for the shop receipt",
  active: "Buyer access granted in this copy",
  declined: "Payment declined",
  cancelled: "Cancelled in this copy",
  overdue: "Renewal needs attention",
  ending: "Access through the paid month. Renewal off",
  refunded: "Fully refunded",
  hold: "Review required",
};
export function startCopy(plan: TestOffer, now: number): Copy {
  if (
    !Object.hasOwn(offers, plan) ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    now > 8640000000000000 - 3600000
  )
    throw Error("Choose a test offer.");
  return {
    plan,
    start: now,
    end: now + 3600000,
    stage: "open",
    attempts: 0,
    provider: [],
    posted: [],
    log: ["Started a private " + plan + " order. No money will move."],
    cycle: 1,
  };
}

export const net = (items: Entry[], cycle?: number) =>
  items.reduce(
    (amount, line) =>
      cycle === undefined || cycle === line.cycle
        ? amount + (line.kind === "charge" ? line.cents : -line.cents)
        : amount,
    0,
  );

const same = (a: Entry, b: Entry) =>
  a.order === b.order && a.cycle === b.cycle && a.kind === b.kind && a.cents === b.cents && a.id === b.id;

// Notifications can repeat. A reused identifier with changed details has
// no trustworthy total. Two different charge IDs still count as two charges.
export function providerBalance(c: Copy) {
  const seen = new Map<number, Entry>();
  for (const event of c.provider) {
    const prior = seen.get(event.id);
    if (prior && !same(prior, event)) return "Unclear";
    seen.set(event.id, event);
  }
  return fmt(net([...seen.values()]));
}
export const hasAccess = (c: Copy) => c.stage === "active" || c.stage === "ending";

// Compare every period separately. Equal totals can hide an extra charge and
// a compensating refund. A repeated delivery of the very same event is safe.
export function reconcile(copy: Copy) {
  const expected = offers[copy.plan].cents;
  const oneEvent = new Map<number, Entry>();
  const owed = new Map<number, number>();
  for (const line of copy.provider) {
    if (line.order !== 1 || line.cycle < 1 || line.cycle > copy.cycle)
      return "A receipt belongs to another order or billing period.";
    const previous = oneEvent.get(line.id);
    if (previous) {
      if (!same(previous, line)) return "One receipt number has conflicting details.";
      continue;
    }
    oneEvent.set(line.id, line);
    const left = owed.get(line.cycle);
    if (line.kind === "charge") {
      if (left !== undefined) return "Two charges for the same period. Check both before retrying.";
      if (line.cents !== expected) return "The provider amount differs from the order.";
      owed.set(line.cycle, line.cents);
    } else {
      if (left === undefined || line.cents < 1 || line.cents > left)
        return "Refund exceeds the available amount.";
      owed.set(line.cycle, left - line.cents);
    }
  }
  const ledger = new Set<number>();
  for (const line of copy.posted) {
    const ref = oneEvent.get(line.id);
    if (!ref || !same(ref, line) || ledger.has(line.id))
      return "The shop ledger disagrees with the receipts.";
    ledger.add(line.id);
  }
  if (ledger.size !== oneEvent.size) return "A receipt is missing from the shop ledger.";
  for (let period = 1; period <= copy.cycle; period++) {
    if (!owed.has(period)) return "A billing period has no matching charge.";
  }
  return "";
}

export function options(c: Copy): Action[] {
  if (c.log.length >= 100) return [];
  if (c.stage === "open" || c.stage === "declined")
    return ["paid", "declined", "invalid", "cancel", "delayed", "wrong", "wrongOrder"];
  if (c.stage === "pending") return ["deliver"];
  if (c.stage === "overdue") return ["retry", "stop"];
  if (!hasAccess(c)) return [];
  const result: Action[] = ["refund", "replay", "duplicate", "conflict", "excess"];
  if (net(c.posted, c.cycle) === offers[c.plan].cents) result.unshift("half");
  if (c.stage === "ending") result.unshift("resume", "finalDay");
  else if (offers[c.plan].monthly) result.push("renew", "missed", "endLater", "stop");
  return result;
}

export function expired(c: Copy, now: number) {
  return !Number.isSafeInteger(now) || now < c.start || now >= c.end;
}

export function applyAction(copy: Copy, action: Action, now: number): Copy {
  if (expired(copy, now)) throw Error("Test ended. Start a new copy.");
  if (!options(copy).includes(action)) throw Error("That action is unavailable in this copy.");
  const c: Copy = { ...copy, posted: [...copy.posted], provider: [...copy.provider], log: [...copy.log] };
  const price = offers[c.plan].cents;
  const finish = (stage: Stage, note: string) => {
    c.stage = stage;
    c.log.push(note);
    return c;
  };
  if (action === "endLater")
    return finish("ending", "The buyer can finish the paid month. There is no next charge.");
  if (action === "resume") return finish("active", "Renewal restored before the deadline. No extra charge.");
  if (action === "finalDay")
    return finish("cancelled", "The paid month ended. Access ended with no renewal charge.");
  if (action === "stop") return finish("cancelled", "Test access ended immediately. Earlier charges remain.");
  if (action === "cancel") return finish("cancelled", "Buyer left. No charge.");
  if (action === "invalid") return finish("declined", "Invalid test card. Nothing reached the provider.");
  if (action === "declined" || action === "missed") {
    c.attempts++;
    return action === "declined"
      ? finish("declined", "Low funds. No charge or access.")
      : finish("overdue", "Renewal failed. Access paused. No new charge.");
  }
  if (action === "deliver") {
    const line = c.provider.at(-1)!;
    c.posted.push({ ...line });
  } else if (action === "replay" || action === "conflict") {
    const last = c.provider.at(-1)!;
    c.provider.push({ ...last, cents: last.cents + Number(action === "conflict") });
  } else {
    const refund = action === "half" || action === "refund" || action === "excess";
    if (action === "renew" || action === "retry") c.cycle++;
    if (!refund && action !== "duplicate") c.attempts++;
    const amount = action === "half" ? price / 2 : refund ? net(c.posted, c.cycle) : price;
    const entry: Entry = {
      id: c.provider.length + 1,
      order: action === "wrongOrder" ? 2 : 1,
      cycle: c.cycle,
      kind: refund ? "refund" : "charge",
      cents: action === "wrong" || action === "excess" ? amount + 1 : amount,
    };
    c.provider.push(entry);
    if (action === "delayed")
      return finish(
        "pending",
        "Checkout shows success. The shop is missing the receipt. Wait before retrying.",
      );
    // The shop only records the first matching charge in each period.
    if (entry.order === 1 && entry.cents === amount && action !== "duplicate") c.posted.push({ ...entry });
  }
  const problem = reconcile(c);
  if (problem) return finish("hold", problem + " Buyer access is on hold.");
  if (net(c.posted, c.cycle) === 0)
    return finish("refunded", "The current period is fully refunded. Access ended. No further renewals.");
  return finish(
    c.stage === "ending" ? "ending" : "active",
    action === "replay"
      ? "The same receipt arrived again. No second entry or extra access."
      : actions[action] + ". The order, provider and ledger match.",
  );
}

export function reportCopy(c: Copy) {
  return [
    "Lazynext  /  PRIVATE TEST  /  Example order 1",
    "Local exercise only. No external checkout, payment, message or right of access.",
    c.plan + " • " + fmt(offers[c.plan].cents) + " USD" + (offers[c.plan].monthly ? " monthly" : " once"),
    new Date(c.start).toISOString(),
    stateText[c.stage],
    "Provider balance after matching repeated events " + providerBalance(c),
    "Test balance " + fmt(net(c.posted)) + "   /   Attempts " + c.attempts,
    "",
    ...c.log.map((s, i) => i + 1 + ". " + s),
    ...[
      ["Provider events", c.provider],
      ["Shop ledger", c.posted],
    ].flatMap(([k, rows]) => [
      "",
      String(k),
      ...(rows as Entry[]).map(
        (e) =>
          "Order " +
          e.order +
          " • period " +
          e.cycle +
          " • event " +
          e.id +
          " • " +
          e.kind +
          " " +
          fmt(e.cents),
      ),
    ]),
    "",
  ].join("\n");
}

const trials: [string, Action[], Stage, number, number][] = [
  ["Exact receipt", ["paid"], "active", 1, 1],
  ["Low funds", ["declined"], "declined", 0, 0],
  ["Invalid card", ["invalid"], "declined", 0, 0],
  ["Buyer leaves", ["cancel"], "cancelled", 0, 0],
  ["Retry after decline", ["declined", "paid"], "active", 1, 1],
  ["No shop receipt", ["delayed"], "pending", 0, 0],
  ["Late delivery", ["delayed", "deliver"], "active", 1, 1],
  ["Repeated notification", ["paid", "replay"], "active", 1, 1],
  ["Second charge", ["paid", "duplicate"], "hold", 1, 1],
  ["Different order", ["wrongOrder"], "hold", 0, 0],
  ["One cent extra", ["wrong"], "hold", 0, 0],
  ["Partial refund", ["paid", "half"], "active", 2, 0.5],
  ["Refund after partial", ["paid", "half", "refund"], "refunded", 3, 0],
  ["Conflicting receipt number", ["paid", "replay", "conflict"], "hold", 1, 1],
  ["Refund over balance", ["paid", "half", "excess"], "hold", 2, 0.5],
  ["Refund delivered twice", ["paid", "half", "replay"], "active", 2, 0.5],
];
const subscriptionTrials: typeof trials = [
  ["Renewal", ["paid", "renew"], "active", 2, 2],
  ["Missed renewal", ["paid", "missed"], "overdue", 1, 1],
  ["Recovery", ["paid", "missed", "retry"], "active", 2, 2],
  ["Cancel", ["paid", "stop"], "cancelled", 1, 1],
  ["End of term scheduled", ["paid", "endLater", "replay"], "ending", 1, 1],
  ["Paid month ends", ["paid", "endLater", "finalDay"], "cancelled", 1, 1],
  ["Change of mind", ["paid", "endLater", "resume", "renew"], "active", 2, 2],
  ["Refund after stopping renewal", ["paid", "endLater", "refund"], "refunded", 2, 0],
  ["Refund latest period", ["paid", "renew", "refund"], "refunded", 3, 1],
];

export function runSuite(plan: TestOffer) {
  return [...trials, ...(offers[plan].monthly ? subscriptionTrials : [])].map(
    ([label, steps, stage, rows, units]) => {
      const c = steps.reduce((s, action, i) => applyAction(s, action, i + 1), startCopy(plan, 0));
      return {
        label,
        passed:
          c.stage === stage &&
          c.posted.length === rows &&
          net(c.posted) === offers[plan].cents * units &&
          (!hasAccess(c) || providerBalance(c) === fmt(net(c.posted))),
        result: stateText[c.stage],
        details: reportCopy(c),
      };
    },
  );
}
