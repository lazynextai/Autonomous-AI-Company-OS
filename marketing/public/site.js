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
    byId('result').textContent = retest ? 'Verified' : 'Blocked';
    byId('reason').textContent = retest ? 'Ready for reviewer sign-off.' : 'Check routing before another test.';
  });
  toggle.hidden = false;
}
const planner = byId('planner');
if (planner) {
  const checks = [...planner.querySelectorAll('input')];
  function update() {
    const count = checks.filter(el => el.checked).length;
    const ready = count === checks.length;
    const scope = ready ? 'a supervised pilot' : 'the requirements for a front-end review';
    const draft = `I would like to discuss ${scope} for an email-only form. ${count} of ${checks.length} prerequisites look possible. Please help us confirm the remaining scope and next steps. This message does not authorize access, test submissions or charges.`;
    byId('fit').textContent = `${count} of ${checks.length} ready. ` + (ready
      ? 'Discuss a pilot. Written approval is still required.'
      : 'Start with a discussion only. Delivery stays unknown.');
    byId('draft').value = draft;
    byId('email').href = 'mailto:support@lazynext.com?subject=Supervised%20pilot%20discussion&body=' + encodeURIComponent(draft);
  }
  planner.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  planner.hidden = false;
  update();
}
