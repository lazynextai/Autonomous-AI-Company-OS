'use strict';
// These are static, redacted fixture outcomes. The public page never submits a form.
const byId = (id) => document.getElementById(id);
const toggle = document.querySelector('.switch');
if (toggle) {
  const buttons = [...toggle.querySelectorAll('button')];
  for (const button of buttons) button.addEventListener('click', () => {
    const retest = button.dataset.build === '102';
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    byId('decision').classList.toggle('verified', retest);
    byId('label').textContent = retest ? 'Work email → Subscribe' : 'Email → Subscribe';
    byId('mark').textContent = retest ? '✓' : '!';
    byId('counts').textContent = retest ? '2 of 2 records received' : '0 of 2 records received';
    byId('result').textContent = retest ? 'Ready for review' : 'Blocked';
    byId('reason').textContent = retest ? 'Check the visible form and reply.' : 'Check routing before another test.';
  });
  toggle.hidden = false;
}
const planner = byId('planner');
if (planner) {
  const checks = [...planner.querySelectorAll('input[type="checkbox"]')];
  const alternatives = {
    monitor: 'For routine uptime, compare a simple monitoring tool first.',
    mail: 'A test record cannot prove live email delivery or assignment to a sales team.',
    enough: 'Keep the check you already trust. Consider an outside review only if it leaves a costly question open.',
  };
  function update() {
    const count = checks.filter(el => el.checked).length;
    const alternative = alternatives[byId('need').value];
    const ready = count === checks.length && !alternative;
    const scope = ready ? 'a supervised pilot' : 'the requirements for a front-end review';
    const draft = alternative
      ? 'I have a question about the limits of the signup review. This message does not authorize access, test submissions or charges.'
      : `I would like to discuss ${scope} for an email-only form. ${count} of ${checks.length} prerequisites look possible. Please help us confirm the remaining scope and next steps. This message does not authorize access, test submissions or charges.`;
    byId('fit').textContent = `${count} of ${checks.length} ready. ` + (alternative || (ready
      ? 'Discuss a pilot. Written approval is still required.'
      : 'Start with a discussion only. Delivery stays unknown.'));
    byId('draft').value = draft;
    byId('email').href = 'mailto:support@lazynext.com?subject=Supervised%20pilot%20discussion&body=' + encodeURIComponent(draft);
  }
  planner.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  planner.hidden = false;
  update();
}
const estimate = byId('estimate');
if (estimate) {
  const inputs = [...estimate.querySelectorAll('input')];
  const format = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'});
  const show = cents => format.format(cents / 100);
  function calculate() {
    const output = byId('savings');
    if (inputs.some(input => !input.validity.valid || !Number.isFinite(input.valueAsNumber))) {
      output.textContent = 'Use a number of zero or more in each box, with up to two decimal places.';
      return;
    }
    const [prior, after, rate, extra] = inputs.map(input => Math.round(input.valueAsNumber * 100));
    const time = Math.round((prior - after) * rate / 100);
    const value = time + extra - 45000;
    const summary = value === 0 ? 'The fee breaks even.' : value < 0 ?
      show(-value) + ' short of covering the fee.' : show(value) + ' left after the fee.';
    output.textContent = 'Time difference worth ' + show(time) + '. ' + summary;
  }
  byId('reset-values').addEventListener('click', () => {
    inputs.forEach(el => { el.value = el.defaultValue; });
    calculate();
  });
  estimate.addEventListener('input', calculate);
  window.addEventListener('pageshow', calculate);
  estimate.hidden = false;
  calculate();
}
