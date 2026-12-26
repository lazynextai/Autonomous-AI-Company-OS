// This file runs inside the practice page, with the checkout engine in a
// private lexical scope and no provider access. No field accepts card data.
let activeOrder = null,
  expiryTimer,
  report = "";
function cleanShop(message = "") {
  clearTimeout(expiryTimer);
  activeOrder = null;
  report = "";
  for (const id of [
    "shop-kind",
    "shop-status",
    "shop-last",
    "shop-provider",
    "shop-ledger",
    "shop-count",
    "shop-choices",
    "shop-history",
    "shop-list",
  ])
    el(id).replaceChildren();
  el("shop-order").hidden = el("shop-report").hidden = true;
  el("shop-steps").open = el("shop-report").open = false;
  el("shop-open").hidden = false;
  text("shop-note", message);
}
function checkShop() {
  if (!activeOrder) return false;
  if (!expired(activeOrder, Date.now())) return true;
  cleanShop("The test order expired. Both records were cleared.");
  return false;
}
function paintShop() {
  if (!checkShop()) return;
  const c = activeOrder;
  el("shop-order").hidden = false;
  el("shop-open").hidden = true;
  text("shop-kind", fmt(offers[c.plan].cents) + (offers[c.plan].monthly ? " monthly" : " once"));
  text("shop-status", stateText[c.stage]);
  text("shop-last", c.log.at(-1));
  text("shop-provider", providerBalance(c));
  text("shop-ledger", fmt(net(c.posted)));
  text("shop-count", c.provider.length + " sent · " + c.posted.length + " saved");
  el("shop-history").replaceChildren(...c.log.map((msg) => make("li", msg)));
  const display = {
    paid: "Test success",
    declined: "Decline the payment",
    invalid: "Try an invalid card",
    delayed: "Delay the receipt",
    wrong: "Add one cent in error",
    wrongOrder: "Try the wrong order",
  };
  const keys = options(c).sort((a, b) => Number(b === "delayed") - Number(a === "delayed"));
  const choices = keys.map((key) => {
    const node = make("button", display[key] || actions[key]);
    node.type = "button";
    node.dataset.action = key;
    if (key === "delayed" || key === "deliver") node.className = "lab-primary";
    node.onclick = () => {
      if (c !== activeOrder || !checkShop()) return;
      try {
        activeOrder = applyAction(c, key, Date.now());
        paintShop();
      } catch {
        cleanShop("Order unavailable. Start another example.");
      }
    };
    return node;
  });
  el("shop-choices").replaceChildren(...choices);
  if (!choices.length) text("shop-note", "End of this example. Save the record or clear it to try again.");
  el("shop-status").focus({ preventScroll: true });
}
function shopStart(plan) {
  cleanShop();
  activeOrder = startCopy(plan, Date.now());
  expiryTimer = setTimeout(checkShop, 3600005);
  paintShop();
}
el("shop-month").onclick = () => shopStart("Team");
el("shop-once").onclick = () => shopStart("Review");
el("shop-file").onclick = () => {
  if (checkShop()) download("Example-order.txt", reportCopy(activeOrder), "text/plain;charset=utf-8");
};
el("shop-clear").onclick = () => {
  cleanShop("Order cleared.");
  el("shop-month").focus();
};
el("shop-tests").onclick = () => {
  if (activeOrder) return;
  const items = ["Team", "Review"].flatMap((plan) =>
    runSuite(plan).map((row) => ({ ...row, kind: offers[plan].monthly ? "Monthly" : "Once" })),
  );
  const titles = items.map(
    (item) => (item.passed ? "Matched" : "Check again") + " · " + item.kind + " · " + item.label,
  );
  report = items.map((item, i) => titles[i] + "\n" + item.details).join("\n\n");
  text(
    "shop-note",
    items.filter((x) => x.passed).length +
      " of " +
      items.length +
      " local test cases matched. No payment took place.",
  );
  el("shop-list").replaceChildren(...titles.map((s) => make("li", s)));
  el("shop-report").hidden = false;
};
el("shop-download").onclick = () => {
  if (report) download("Example-shop-checks.txt", report, "text/plain;charset=utf-8");
};
window.addEventListener("pagehide", () => cleanShop());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkShop();
});
el("test-shop").hidden = el("shop-skip").hidden = false;
