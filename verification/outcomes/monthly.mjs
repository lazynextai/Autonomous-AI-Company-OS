// Costs and receipts in US cents. These are example workload assumptions,
// not sellable packages. No service is provisioned or billed here.
export const services = {
  monitoring: [
    "Authorized monitoring",
    "Observe only the original references within the signed window. Stop on expiry. Review gaps, rejected attempts and late duplicates.",
    30,
    6,
    25,
  ],
  collection: [
    "Evidence collection",
    "Collect independent readings from the agreed local folder. Keep each original, quarantine conflicts and stop at the permission deadline.",
    30,
    4,
    15,
  ],
  reports: [
    "Monthly evidence report",
    "Review the month of readings, gaps, changes and decisions with the owner. Exclude unknown periods from success counts.",
    1,
    70,
    200,
  ],
  release: [
    "Release reviews",
    "Check the approved version and compare all test entries together. A retest uses another review.",
    2,
    85,
    400,
  ],
  agency: [
    "Agency portfolio",
    "Separate each site, team and permission. Reconcile one handover per site.",
    5,
    40,
    300,
  ],
  software: [
    "AI work checks",
    "Compare allowed actions with recorded effects and independent tests. Include rejected attempts and costs.",
    8,
    25,
    120,
  ],
  company: [
    "Company approvals",
    "Check both approvers and the exact version released. Reserve time for disputed records.",
    4,
    70,
    480,
  ],
};
const integer = (n, max = 1000000) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const shape = (obj, keys) =>
  obj &&
  typeof obj === "object" &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length &&
  keys.every((k) => Object.hasOwn(obj, k));
const need = (ok) => {
  if (!ok) throw Error("Check the monthly input.");
};
export function estimate(p) {
  const keys = [
    "service",
    "accounts",
    "units",
    "minutes",
    "rate",
    "perRun",
    "fee",
    "fixed",
    "hours",
    "target",
    "buyerHours",
    "buyerRate",
  ];
  need(shape(p, keys) && typeof p.service === "string" && Object.hasOwn(services, p.service));
  for (const k of keys.slice(1)) need(integer(p[k], 10000000));
  need(
    p.accounts > 0 &&
      p.accounts <= 10000 &&
      p.units > 0 &&
      p.units <= 10000 &&
      p.minutes > 0 &&
      p.minutes <= 10000 &&
      p.rate > 0 &&
      p.rate <= 100000 &&
      p.fee > 0 &&
      p.hours > 0 &&
      p.hours <= 100000 &&
      p.target < 100 &&
      p.buyerHours <= 10000 &&
      p.buyerRate > 0,
  );
  const minutes = p.units * p.minutes;
  const delivery = Math.ceil((minutes * p.rate) / 60) + p.units * p.perRun;
  const capacity = Math.floor((60 * p.hours) / minutes);
  const scheduled = Math.min(capacity, p.accounts);
  const cash = p.fee * scheduled;
  const margin = (p.fee - delivery) / p.fee;
  const net = cash - delivery * scheduled - p.fixed;
  need([net, cash, delivery].every(Number.isSafeInteger));
  const minimum = Math.ceil((delivery * 100) / (100 - p.target));
  const benefit = p.buyerHours * p.buyerRate;
  const breakEven = p.fee > delivery ? Math.ceil(p.fixed / (p.fee - delivery)) : null;
  const advice =
    capacity < p.accounts
      ? "Reduce the number of accounts or the work per account. The available hours are insufficient."
      : margin * 100 + 1e-10 < p.target
        ? "The proposed fee misses the delivery margin target. Check the cost per review."
        : net < 0
          ? "The work cannot cover fixed costs at this volume."
          : benefit <= p.fee
            ? "The buyer keeps no savings on time alone. Verify the alternative with the buyer."
            : "The assumptions fit. Verify costs, willingness to pay, permissions and repeat use before offering a plan.";
  return {
    minutes,
    delivery,
    capacity,
    scheduled,
    cash,
    margin,
    net,
    minimum,
    benefit,
    breakEven,
    advice,
  };
}

// Two *complete* periods, including losses and refunded work. One service
// per account per period avoids treating two purchases as two customers.
export const rowKeys = [
  "account",
  "service",
  "paid",
  "refund",
  "accepted",
  "delivery",
  "cases",
  "oldMinutes",
  "minutes",
  "oldRepair",
  "repair",
  "problems",
  "oldWrong",
  "wrong",
  "intercepted",
  "oldComplaints",
  "complaints",
  "reopened",
];
export function measure(book, today = new Date().toISOString()) {
  need(typeof today === "string" && /^20\d\d-(0[1-9]|1[0-2])-\d\d/.test(today));
  need(
    shape(book, ["format", "scope", "period", "previous", "current", "overhead", "complete"]) &&
      book.format === "ln-month/1" &&
      ["practice", "observed"].includes(book.scope) &&
      book.complete === true &&
      typeof book.period === "string" &&
      /^20\d\d-(0[1-9]|1[0-2])$/.test(book.period) &&
      book.period < today.slice(0, 7) &&
      integer(book.overhead, 1000000000),
  );
  const validate = (rows) => {
    need(Array.isArray(rows) && rows.length <= 500);
    const ids = new Set(),
      buyers = new Set();
    for (const row of rows) {
      need(
        shape(row, rowKeys) &&
          typeof row.account === "string" &&
          /^A-[1-9][0-9]{0,5}$/.test(row.account) &&
          !ids.has(row.account) &&
          typeof row.service === "string" &&
          Object.hasOwn(services, row.service) &&
          typeof row.accepted === "boolean",
      );
      ids.add(row.account);
      for (const key of rowKeys.slice(2))
        if (key !== "accepted")
          need(integer(row[key], ["paid", "refund", "delivery"].includes(key) ? 1000000000 : 1000000));
      need(
        row.refund <= row.paid &&
          row.repair <= row.minutes &&
          row.oldRepair <= row.oldMinutes &&
          row.problems <= row.cases &&
          row.reopened <= row.cases &&
          Math.max(row.oldWrong, row.wrong) <= row.problems &&
          row.intercepted <= row.oldWrong &&
          row.wrong + row.intercepted <= row.problems &&
          row.oldWrong - row.intercepted <= row.wrong &&
          (!row.accepted || row.cases > 0) &&
          (row.cases
            ? row.minutes > 0 && row.oldMinutes > 0 && row.delivery > 0
            : row.minutes === 0 && row.oldMinutes === 0),
      );
      if (row.accepted && row.paid > row.refund) buyers.add(row.account);
    }
    return buyers;
  };
  const previous = validate(book.previous),
    active = validate(book.current);
  const repeated = [...previous].filter((id) => active.has(id)).length;
  const sum = (k) => book.current.reduce((n, r) => n + r[k], 0);
  const receipts = sum("paid") - sum("refund");
  const serviceCost = sum("delivery");
  const byAccount = book.current.map((r, i) => ({
    position: i + 1,
    service: r.service,
    afterDelivery: r.paid - r.refund - r.delivery,
    repeat: active.has(r.account) && previous.has(r.account),
  }));
  const afterOverhead = receipts - serviceCost - book.overhead;
  const cases = sum("cases");
  const previousWrong = book.previous.reduce((n, r) => n + r.wrong, 0);
  return {
    format: "ln-monthly-review/1",
    scope: book.scope,
    period: book.period,
    cases,
    receipts,
    serviceCost,
    overhead: book.overhead,
    afterOverhead,
    byAccount,
    minutesSaved: cases ? sum("oldMinutes") - sum("minutes") : null,
    repairMinutesSaved: cases ? sum("oldRepair") - sum("repair") : null,
    problems: sum("problems"),
    intercepted: sum("intercepted"),
    newMistakes: sum("wrong") - sum("oldWrong") + sum("intercepted"),
    oldWrong: sum("oldWrong"),
    wrong: sum("wrong"),
    previousWrong,
    reopened: sum("reopened"),
    oldComplaints: sum("oldComplaints"),
    complaints: sum("complaints"),
    complaintDifference: sum("oldComplaints") - sum("complaints"),
    previous: previous.size,
    active: active.size,
    repeated,
    lost: previous.size - repeated,
    retention: previous.size ? repeated / previous.size : null,
    advice:
      sum("wrong") || previousWrong
        ? "Stop and investigate every incorrect approval, including earlier cases."
        : !cases
          ? "There are no comparable cases. No quality result is available."
          : sum("reopened")
            ? "Review the reopened work before relying on the totals."
            : !active.size
              ? "No paid, accepted account was recorded this month."
              : afterOverhead < 0
                ? "Costs exceeded receipts. Recheck unprofitable work and overhead."
                : !repeated
                  ? "There is no evidence of a returning paid account."
                  : "Review renewals and complaints with the independent reviewer. Check the source records before using any result.",
  };
}
export function lastClosedMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}
export function practiceBook() {
  const make = (id) => ({
    account: "A-" + id,
    service: "release",
    paid: 45000,
    refund: 0,
    accepted: true,
    delivery: 13000,
    cases: 4,
    oldMinutes: 210,
    minutes: 150,
    oldRepair: 60,
    repair: 40,
    problems: 2,
    oldWrong: 1,
    wrong: 0,
    intercepted: 1,
    oldComplaints: 1,
    complaints: 0,
    reopened: 0,
  });
  return {
    format: "ln-month/1",
    scope: "practice",
    period: lastClosedMonth(),
    complete: true,
    overhead: 7500,
    previous: [make(1), make(2)],
    current: [
      make(1),
      { ...make(3), service: "software", wrong: 1, reopened: 1, refund: 45000, accepted: false },
    ],
  };
}
