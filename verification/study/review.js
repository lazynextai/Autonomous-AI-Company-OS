(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const { cards, columns } = JSON.parse(el('packet').textContent);
  const browsers = {pass:'Check passed', fail:'Check failed', unknown:'Unclear', not_used:'Not checked'};
  const lists = {exact:'Exact match', missing:'Missing record', duplicate:'Duplicate record',
    misrouted:'Wrong destination', unknown:'Unclear', not_used:'Not checked'};
  const options = ['', 'advance', 'hold', 'unresolved'];
  const valid = value => /^[a-z][a-z0-9_-]{0,31}$/i.test(value) &&
    !/^(unknown|null|none|na|test|false|pending|yes|no)$/i.test(value);
  const format = 'independent-review-draft/1';
  const code = el('reference'), choice = el('judgement');
  let pos = 0, revised = 0, inputJob = 0, dirty = false;
  let notes = cards.map(() => ({ judgement:'', reference:'' }));

  function inspect() {
    const seen = new Map();
    for (const {reference} of notes) {
      const key = reference.toUpperCase();
      if (key) seen.set(key, (seen.get(key) || 0) + 1);
    }
    const issues = notes.map(({judgement, reference}) => {
      if (reference && !valid(reference)) return 'Use a short anonymous code that identifies a review note.';
      if (reference && seen.get(reference.toUpperCase()) > 1) return 'This reference is already in use. Choose a different one.';
      if (!judgement) return 'Choose a decision, even if you cannot tell yet.';
      if (!reference) return 'Add your review reference.';
      return '';
    });
    const done = issues.filter(x => !x).length;
    el('progress').max = cards.length;
    el('progress').value = done;
    el('count').textContent = done + ' of ' + cards.length + ' complete';
    el('finish').disabled = done !== cards.length;
    el('gap').disabled = done === cards.length;
    const problem = issues[pos];
    code.setAttribute('aria-invalid', String(!!code.value &&
      (!valid(code.value) || seen.get(code.value.toUpperCase()) > 1)));
    el('notice').textContent = problem || (done === cards.length ?
      'All cards have a choice. Check them before saving the finished sheet.' : 'Recorded on this page. Save a draft before leaving.');
    return issues.findIndex(Boolean);
  }

  function display(index, focus = true) {
    if (index < 0 || index >= cards.length) return;
    pos = index;
    const row = cards[index];
    el('position').textContent = 'Card ' + (index + 1) + ' of ' + cards.length;
    el('card').textContent = row.card;
    el('browser').textContent = browsers[row.browser];
    el('destination').textContent = lists[row.destination];
    code.value = notes[pos].reference;
    choice.value = notes[pos].judgement;
    el('back').disabled = pos === 0;
    el('next').disabled = pos === cards.length - 1;
    inspect();
    if (focus) el('position').focus();
  }

  function change() {
    revised++;
    dirty = true;
    notes[pos] = {judgement:choice.value, reference:code.value};
    el('saved').textContent = '';
    inspect();
  }
  choice.onchange = code.oninput = change;
  el('back').onclick = () => display(pos - 1);
  el('next').onclick = () => display(pos + 1);
  el('gap').onclick = () => display(inspect());

  function save(name, type, text) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], {type}));
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    el('saved').textContent = 'Look for ' + name + ' in your downloads. Keep it in a private folder.';
    dirty = false;
  }
  el('save').onclick = () => {
    const invalid = notes.findIndex(n => n.reference && !valid(n.reference));
    if (invalid !== -1) {
      display(invalid);
      el('saved').textContent = 'Correct invalid references before saving a draft.';
      return;
    }
    save('Review-draft.json','application/json',JSON.stringify({format, cards, notes, pos}));
  };
  el('finish').onclick = () => {
    if (inspect() !== -1 || notes.some(row => !options.includes(row.judgement))) return;
    // Every cell is a controlled value or an anonymous code beginning with a letter.
    const rows = cards.map((card, i) => {
      const data = {...card, ...notes[i]};
      return columns.map(k => data[k]).join(',');
    });
    save('Reviewed.csv','text/csv;charset=utf-8',[columns.join(','), ...rows, ''].join('\r\n'));
  };
  el('draft').onchange = async event => {
    const file = event.target.files[0], job = ++inputJob;
    event.target.value = '';
    if (!file) return;
    const status = el('read');
    const refuse = () => { status.textContent = 'Open this review in a fresh window to protect the current choices.'; };
    if (revised) return refuse();
    try {
      if (file.size > 8000000) throw Error();
      const data = JSON.parse(await file.text());
      if (job !== inputJob) return;
      if (revised) return refuse();
      if (Object.keys(data).sort().join(',') !== 'cards,format,notes,pos' ||
          data.format !== format || JSON.stringify(data.cards) !== JSON.stringify(cards) ||
          !Number.isInteger(data.pos) || !cards[data.pos] || !Array.isArray(data.notes) ||
          data.notes.length !== cards.length || data.notes.some(n => !n ||
            Object.keys(n).sort().join(',') !== 'judgement,reference' ||
            !options.includes(n.judgement) || typeof n.reference !== 'string' ||
            (n.reference && !valid(n.reference)))) throw Error();
      notes = data.notes;
      revised++;
      display(data.pos);
      status.textContent = 'Draft restored.';
    } catch {
      if (job === inputJob) status.textContent = 'Choose an unchanged draft from this set of cards.';
    }
  };
  addEventListener('beforeunload', event => {
    if (dirty) { event.preventDefault(); event.returnValue = true; }
  });
  el('review').hidden = el('tools').hidden = false;
  display(0, false);
})();
