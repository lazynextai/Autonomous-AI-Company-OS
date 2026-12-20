// All numbers are illustrative USD and minutes for one equivalent unit of work.
// No persistent storage, remote calls, private records or approval writes.
(() => {
  const byId = id => document.getElementById(id);
  const choices = ['current', 'script', 'monitor', 'ours'];
  const names = ['Current process', 'Maintained script', 'Managed service', 'Lazynext'];
  const money = cents => (cents / 100).toLocaleString('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2,
  });
  const numbers = [...document.querySelectorAll('input[type="number"]')];
  const scopes = [...document.querySelectorAll('select')];
  const status = byId('finding');
  const write = (id, value) => { byId(id).textContent = value; };
  const read = id => Number(byId(id).value);
  function measure() {
    for (const id of [...choices, 'ceiling', 'room', 'alternative']) write('view-' + id, 'Unknown');
    if (!numbers.every(i => i.value !== '' && i.checkValidity())) {
      status.textContent = 'Fill in all amounts with valid numbers. Only use zero for a known zero.';
      return;
    }
    const rate = Math.round(read('agencyRate') * 100);
    const units = read('units');
    const costs = choices.map((key, i) => {
      const time = read(key + '-minutes') + read(key + '-setup') / units;
      const labor = Math.round(time * rate / 60);
      const fee = Math.round(read(key + '-fee') * 100);
      const total = fee + labor;
      write('view-' + key, money(total));
      return { name: names[i], labor, total, fee, state: byId(key + '-scope').value };
    });
    const ours = costs.pop();
    if (ours.state !== 'same') {
      status.textContent = 'Hold the comparison. First check that Lazynext can safely cover this job.';
      return;
    }
    if (costs.some(row => row.state === 'unknown')) {
      status.textContent = 'Check what each alternative includes before comparing prices.';
      return;
    }
    const rivals = costs.filter(row => row.state === 'same');
    if (!rivals.length) {
      status.textContent = 'No comparable option entered. Ask what the agency would do without the service.';
      return;
    }
    const best = Math.min(...rivals.map(row => row.total));
    const limit = best - ours.labor;
    const delta = best - ours.total;
    write('view-alternative', rivals.filter(row => row.total === best).map(row => row.name).join(' and '));
    write('view-ceiling', limit >= 0 ? money(limit) : 'Even free costs more time');
    write('view-room', money(delta));
    if (delta < 0) {
      status.textContent = 'Lazynext costs ' + money(-delta) +
        ' more per package. Ask what documented expense or extra work it removes. Leave unverified benefits at zero.';
    } else if (!delta) {
      status.textContent = 'A tie leaves no savings for the agency. Ask why it would change.';
    } else {
      status.textContent = 'The example saves ' + money(delta) +
        ' per package. Check the result against accepted work, actual collections and later fixes.';
    }
  }
  function restore() {
    for (const i of numbers) i.value = i.defaultValue;
    for (const s of scopes) s.selectedIndex = 0;
    measure();
  }
  byId('sameScope').onclick = () => {
    for (const s of scopes) s.value = 'same';
    measure();
  };
  byId('restore').onclick = restore;
  byId('print').onclick = () => window.print();
  numbers.forEach(i => i.addEventListener('input', measure));
  scopes.forEach(s => s.addEventListener('change', measure));
  measure();
})();
