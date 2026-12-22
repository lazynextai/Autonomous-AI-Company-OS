const meaning = {
  cents: "Expected amount in US cents",
  units: "Quantity",
  limit: "Maximum US cents allowed",
  action: "Allowed action number",
  outcome: "Expected result number",
  test: "Requirement number",
  page: "Expected page number",
  button: "Button number",
  lead: "Lead number",
  job: "Workflow number",
  address: "Test address number",
  message: "Test message number",
};
const prefix = { address: "ADDRESS", action: "ACTION", outcome: "RESULT", message: "MAIL", job: "FLOW" };
function numeric(id, max = 999999, min = 1) {
  const input = el(id),
    value = input.value.trim();
  if (!/^(0|[1-9]\d{0,11})$/.test(value) || Number(value) > max || Number(value) < min) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
    throw Error("Check the highlighted number. Use whole numbers from " + min + " to " + max + ".");
  }
  input.removeAttribute("aria-invalid");
  return Number(value);
}
