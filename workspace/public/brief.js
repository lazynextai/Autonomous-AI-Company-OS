// Shared by the public planner and the owner's preparation page. A reference
// describes one of 256 fixed combinations. It carries no identity or authority.
const needs = {
  R: ["Review a disputed signup repair", ""],
  M: ["Check uptime", "For uptime alone, compare a simple monitoring service first."],
  E: [
    "Confirm real email or sales delivery",
    "This review cannot prove live email delivery or sales follow-up.",
  ],
  K: ["Keep an existing check", "Keep the check you already trust if it answers your question."],
};
const steps = [
  "Prepare a private copy of the email-only form. Mark the exact version and expected confirmation.",
  "Set aside an empty test list. Disconnect real people, messages, payments and follow-up actions. Confirm it can compare each final saved test address with the one typed.",
  "Get written permission for the exact forms, dates and submission limit. Agree who can stop the work and when test records must be erased.",
  "Choose a reviewer who did not do the work. They must inspect what people see and compare it with the test records.",
];

export function readBrief(input) {
  if (typeof input !== "string") return null;
  const normalized = input.trim().toUpperCase();
  const match = /^LN-([RMEK])([123X])-([01]{4})$/.exec(normalized);
  if (!match) return null;
  const [, kind, size, answers] = match;
  const count = size === "X" ? 0 : Number(size);
  const [need, alternative] = needs[kind];
  const missing = steps.filter((_, i) => answers[i] === "0");
  const scope = count
    ? `${count} email-only ${count === 1 ? "form" : "forms"} · up to ${2 * count} test submissions per review and ${4 * count} across two reviews.`
    : "Outside the proposed scope. Choose one changed email-only form and up to two more to recheck.";
  const advice =
    alternative ||
    (!count
      ? scope
      : missing.length
        ? missing[0]
        : "The proposed scope may fit. A person still needs to check written permission and the test setup.");
  const progress = `${4 - missing.length} of 4 marked possible.`;
  const title =
    alternative || !count ? "Different scope needed" : missing.length ? "Still to prepare" : "Possible fit";
  const lines = [
    "LAZYNEXT   /   SIGNUP REVIEW",
    "",
    "Preparation only · Customer access is closed",
    "No test, approval, invitation or charge. Keep private details out of this sheet.",
    "",
    `${title} · ${normalized}`,
    need,
    scope,
    progress,
    advice,
    "",
    "WHAT TO PREPARE",
    ...steps.map((text, i) => (answers[i] === "1" ? "[Possible] " : "[To check] ") + text),
    "",
    "IF A PILOT IS AGREED LATER",
    "Proposed fee of USD 450 for 30 days. Two reviews, including any retest. No renewal.",
    "Use one private preview and one separate test list. Start with the changed form.",
    "Check the keyboard path at 390 and 1280 pixels. Submit once at each size with invented details.",
    "Look at 340, 768 and 1440 pixels without submitting again. Inspect the visible reply.",
    "Keep a separate copy of the original form list. Get separate approval for repeat checks of that list. Agree who can read the records and until when.",
    "Find one matching record with the right test address per submission. Recheck the whole set together before handover. A matching total alone can hide mistakes.",
    "Opening, refreshing or downloading the job can repeat that check without a new submission. Hold handover if permission ends.",
    "Stop on missing, repeated, changed or uncertain evidence. This reading covers only the agreed test list.",
    "Keep the original finding. A fresh review is required after a change.",
    "A separate reviewer must check every form before handover. The agency decides what goes live.",
    "Live mail, sales, ongoing uptime and full accessibility remain outside this review.",
    "",
    "The reference only describes your answers. It cannot open a job or prove permission.",
    "https://lazynext.com/handover",
    "https://lazynext.com/sample",
    "",
  ];
  return { code: normalized, need, count, scope, advice, progress, title, missing, text: lines.join("\n") };
}

export function saveText(text, filename) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
