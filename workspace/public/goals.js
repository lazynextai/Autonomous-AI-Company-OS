// Closed vocabulary shared by the public exercise and the preparation owner.
// A code conveys topics only. No original goal, account or decision crosses over.
export const topics = {
  signup: [
    "SU",
    "Signup",
    /\b(sign(?:ed|ing)?[ -]?ups?|subscrib\w*|newsletter|registrations?|register(?:ed|ing|s)?|opt[ -]?in|web form|join(?:ed)? the list)\b/,
    "Compare the entered address with the saved test row.",
    "Form and list",
    "The list contains each test address exactly once.",
  ],
  payment: [
    "PY",
    "Payment",
    /\b(payments?|check[ -]?out|charg(?:e[sd]?|ing)|card capture|paid twice|billed twice|debit(?:ed|s)?)\b/,
    "Match the order to each capture and ledger entry.",
    "Payments",
    "The intended amount was captured once and recorded once.",
  ],
  agent: [
    "AI",
    "AI spending",
    /\b(agents?|(?:over)?spend(?:ing)?|(?:over)?spent|budget|cost(?:s)? (?:more|limit|cap)|cap|allowance|overrun|permissions?)\b/,
    "Check the authorized action, result and total cost.",
    "Operations",
    "A separate record confirms the result within the approved limit.",
  ],
  crm: [
    "LD",
    "Sales lead",
    /\b(crm|leads?|sales (?:team|rep\w*|rout\w*|pipeline)|prospects?|enquir(?:y|ies)|inquir(?:y|ies))\b/,
    "Compare the assigned sales team with the saved lead.",
    "Sales",
    "The saved lead belongs to the designated team.",
  ],
  order: [
    "OR",
    "Order",
    /\b(orders?|ordered|inventor(?:y|ies)|stock|shipp(?:ed|ing)|shipments?|parcels?|units|dispatch\w*|quantit(?:y|ies))\b/,
    "Match ordered, reserved and dispatched units.",
    "Fulfilment",
    "The quantity agrees across all three entries.",
  ],
  refund: [
    "RF",
    "Refund",
    /\b(refund\w*|credit note|reimbursement\w*|credited|money back)\b/,
    "Compare authorized refund and actual credit.",
    "Finance",
    "The full amount reached the intended test account.",
  ],
  website: [
    "WB",
    "Website",
    /\b(web[ -]?(?:site|page)s?|page|buttons?|links?|redirect\w*|landing page|urls?)\b/,
    "Follow the button and check the page that loaded.",
    "Web team",
    "The intended version and content are visible.",
  ],
  email: [
    "EM",
    "Email",
    /\b(e[ -]?mails?|mail|mailbox|inbox|delivery receipt|outbox|messages?)\b/,
    "Look for the matching message in the test inbox.",
    "Mail team",
    "The same message reference arrived at the destination.",
  ],
  automation: [
    "FL",
    "Automation",
    /\b(automat\w*|work[ -]?flows?|sequence|pipeline|out of order|scheduled (?:tasks?|jobs?|runs?))\b/,
    "Check the sequence of input, processing and output.",
    "Operations",
    "Each required step finished once and in order.",
  ],
  code: [
    "SW",
    "Code review",
    /\b(code|software|self[ -]?test|pull request|developer|unit tests?|build (?:check|test)|test(?:ed|ing)? (?:the |a )?build)\b/,
    "Match the build and requirement to a separate test.",
    "Engineering",
    "A different person checked the exact change.",
  ],
  handover: [
    "HO",
    "Handover",
    /\b(hand(?:ed)?[ -]?(?:over|off)s?|client version|deliverables?|old(?:er)? (?:version|draft|copy))\b/,
    "Compare the reviewed version with the handed over copy.",
    "Delivery",
    "The same version was submitted, reviewed and received.",
  ],
  enterprise: [
    "AP",
    "Approval",
    /\b(approv(?:als?|ers?|ed?)|sign(?:ed)?[ -]?off|second reviewer|two people)\b/,
    "Confirm two independent decisions before release.",
    "Reviewers",
    "Two distinct reviewers checked this version before release.",
  ],
};
const byCode = new Map(Object.entries(topics).map(([id, row]) => [row[0], id]));
export function topicCode(kinds) {
  if (
    !Array.isArray(kinds) ||
    !kinds.length ||
    new Set(kinds).size !== kinds.length ||
    kinds.some((k) => typeof k !== "string" || !Object.hasOwn(topics, k))
  )
    throw Error("Choose distinct topics.");
  return "LAB-" + kinds.map((k) => topics[k][0]).join("-");
}
export function decodeTopics(value) {
  if (typeof value !== "string" || !/^LAB(?:-[A-Z]{2}){1,12}$/.test(value)) return null;
  const kinds = value
    .split("-")
    .slice(1)
    .map((v) => byCode.get(v));
  return !kinds.includes(undefined) && new Set(kinds).size === kinds.length ? kinds : null;
}

// Common non-business uses of short words. Preserve offsets for ordering
// and leave unrelated words alone, including valid topics later in a goal.
const ignore = {
  signup: /\b(?:cash register|registered office|register (?:a |the |my )?(?:domain|trademark|company))\b/g,
  order: /\b(?:out of order|in order to|(?:alphabetical|chronological|ascending|descending|numerical|reverse|random) order|order (?:me |us )?(?:a|some|my|an|the usual))\b/g,
  crm: /\blead (?:a|the|an|our|me|us|to)\b/g,
  agent: /\b(?:(?:baseball|swim|bottle|graduation|knee) cap|cap (?:for|on|of) (?:a |the |this |my )?(?:bottle|pen|jar|marker))\b/g,
  automation: /\b(?:sales pipeline|pipeline stage)\b/g,
};
export function suggestTopics(text) {
  if (typeof text !== "string" || text.length > 320 || /@|:\/\/|www\.|\d{8}|[<>]/i.test(text)) return null;
  const words = text.toLowerCase().replace(/\s+/g, " ");
  const mask = (pattern) => words.replace(pattern, (s) => " ".repeat(s.length));
  // An email address on a signup form is the saved value. A separate
  // delivery word (such as "inbox") should still select an email check.
  const filters = { ...ignore };
  if (topics.signup[2].test(mask(ignore.signup))) filters.email = /\be[ -]?mail address(?:es)?\b/g;
  const kinds = Object.keys(topics)
    .map((k) => [k, (filters[k] ? mask(filters[k]) : words).search(topics[k][2])])
    .filter(([, pos]) => pos !== -1)
    .sort((a, b) => a[1] - b[1])
    .map(([kind]) => kind);
  return kinds;
}

export function practiceRequest(value) {
  const kinds = decodeTopics(value);
  if (!kinds) return null;
  const names = kinds.map((k) => topics[k][1]);
  return {
    title: "Practice · " + (kinds.length > 4 ? kinds.length + " checks before handover" : names.join(", ")),
    kind: kinds.length === 1 && kinds[0] === "signup" ? "signup" : "document",
    request: [
      value,
      "Internal exercise only. Review invented evidence for " + names.join(", ") + ".",
      "Keep each version separate. Record what is missing and what needs correction. Do not contact anyone or make external changes.",
    ].join("\n"),
    success:
      "Match each result to its original record. Hold disputed work, recheck any repair and keep the decision with a person. No approval, sending, payment or publication.",
  };
}

// Only a known reference can prefill editable owner tasks. It grants no role.
export function practiceTasks(request) {
  const kinds = decodeTopics(request?.split("\n", 1)[0]);
  if (!kinds) return null;
  const items = ["Agree on the invented version, scope and limits. Keep real systems disconnected."];
  const stride = kinds.length > 8 ? 2 : 1;
  for (let i = 0; i < kinds.length; i += stride) {
    items.push(
      kinds
        .slice(i, i + stride)
        .map((k) => topics[k][3])
        .join(" "),
    );
  }
  items.push("Document each hold, any later evidence, and the limits of the check for a separate reviewer.");
  return items.map((label) => ({ label, role: "owner", specialty: "qa" }));
}
