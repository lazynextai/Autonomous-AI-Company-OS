'use strict';
// These are static, redacted fixture outcomes. The public page never submits a form.
const byId = (id) => document.getElementById(id);
const toggle = byId("decision") && document.querySelector('.switch');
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
    const [prior, after, rate, extra, avoided, added] =
      ['usual','newhours','rate','benefit','avoided','added'].map(id => Math.round(byId(id).valueAsNumber * 100));
    const time = Math.round((prior - after) * rate / 100);
    const budget = time + extra + avoided - added;
    const value = budget - 45000;
    const summary = value === 0 ? 'The fee breaks even.' : value < 0 ?
      show(-value) + ' short of covering the fee.' : show(value) + ' left after the fee.';
    const ceiling = budget < 0
      ? 'Even at no fee, the review would cost ' + show(-budget) + ' more than your alternative.'
      : 'Break-even price for both reviews together is ' + show(budget) + '.';
    const needed = 45000 + added - extra - avoided;
    const required = rate > 0 && needed > 0
      ? ' To cover $450 you would need to save at least ' + (Math.ceil(needed * 100 / rate) / 100).toFixed(2) + ' hours.'
      : '';
    output.textContent = 'Time difference worth ' + show(time) + '. ' + summary + ' ' + ceiling + required;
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
