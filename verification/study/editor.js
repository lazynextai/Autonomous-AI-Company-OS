// Self-contained, file:// compatible. The JSON export is the only persistence.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const config = JSON.parse(byId('settings').textContent);
  const { empty, fields, sections, keys, candidates, captions } = config;
  const groups = Object.keys(sections);
  const size = 8;
  const editor = byId('editor');
  const form = byId('form');
  let book = structuredClone(empty);
  let view = candidates.length ? 'research' : 'interviews';
  let offset = 0;
  let dirty = false;
  let pending = false;
  let revision = 0;

  const element = (tag, value, css) => {
    const el = document.createElement(tag);
    if (value !== undefined) el.textContent = value;
    if (css) el.className = css;
    return el;
  };
  const button = (value, action) => {
    const el = element('button', value);
    el.type = 'button';
    el.addEventListener('click', action);
    return el;
  };
  const name = text => text.charAt(0).toUpperCase() + text.slice(1).replaceAll('_', ' ').replaceAll('usd', 'USD');
  const key = (section, row) => keys[section].map(k => row[k].toUpperCase()).join(' / ');
  const sameColumns = (obj, expected) => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === expected.length && expected.every(k => Object.hasOwn(obj, k));

  function notify(text, bad = false) {
    byId('message').textContent = text;
    byId('message').classList.toggle('bad', bad);
  }

  function check(cell, spec) {
    if (typeof cell !== 'string' || cell.length > 64) return false;
    if (spec.startsWith('?') && !cell) return true;
    const kind = spec.replace(/^\?/, '');
    if (kind === 'code') {
      return /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(cell)
        && !/^(unknown|null|none|na|test|false|pending|yes|no)$/i.test(cell);
    }
    if (kind === 'date' || kind === 'month') {
      const text = kind === 'month' ? cell + '-01' : cell;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text.startsWith('0000')) return false;
      const d = new Date(text + 'T00:00:00Z');
      return Number.isFinite(+d) && d.toISOString().startsWith(text + 'T');
    }
    if (kind === 'integer' || kind === 'positive') {
      return /^(0|[1-9]\d{0,8})$/.test(cell) && (kind !== 'positive' || +cell > 0);
    }
    if (['number','money','percent'].includes(kind)) {
      return /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(cell) && (kind !== 'percent' || +cell <= 100);
    }
    return kind.split('|').includes(cell);
  }

  function validate(data) {
    if (data?.tables && typeof data.tables === 'object') {
      for (const name of config.optionalTables) if (!Object.hasOwn(data.tables,name)) data.tables[name] = [];
    }
    if (!sameColumns(data, Object.keys(empty)) || data.schema !== empty.schema ||
        (empty.start ? data.start !== empty.start : !validStart(data.start)) || data.purpose !== empty.purpose ||
        !sameColumns(data.tables, groups)) return false;
    for (const section of groups) {
      const rows = data.tables[section];
      const seen = new Set();
      if (!Array.isArray(rows) || rows.length > 10000) return false;
      for (const row of rows) {
        const columns = Object.keys(fields[section]);
        // Old voluntary records carry no reliable organizational attribution.
        if ((section === 'channels' && sameColumns(row, config.legacyChannels)) ||
            (config.legacyFields[section] && sameColumns(row, config.legacyFields[section])) ||
            (config.v3Fields[section] && sameColumns(row, config.v3Fields[section]))) {
          for (const k of columns) if (!Object.hasOwn(row,k)) row[k] = '';
        }
        if (!sameColumns(row, columns) || !columns.every(k => check(row[k], fields[section][k]))) return false;
        const ref = key(section, row);
        if (seen.has(ref)) return false;
        seen.add(ref);
      }
    }
    return true;
  }

  function mark() {
    dirty = true;
    revision++;
    notify('Changes in this session only. Download records to keep a copy.');
  }
  function navigate(next, page = 0) {
    view = next;
    offset = page;
    byId('search').value = '';
    byId('signal').value = '';
    render();
    byId('heading').focus();
  }
  function edit(section, index, initial = {}) {
    if (!book.start) {
      notify('Choose the first day of recruiting before adding a record.', true);
      byId('startDay').focus();
      return;
    }
    const rows = book.tables[section];
    const old = index >= 0 ? rows[index] : initial;
    const controls = new Map();
    const inputs = byId('fields');
    byId('editing').textContent = `${index >= 0 ? 'Edit' : 'Add'} · ${sections[section][0]}`;
    byId('error').textContent = '';
    byId('discard').hidden = index < 0;
    inputs.replaceChildren();
    for (const [k, raw] of Object.entries(fields[section])) {
      const optional = raw.startsWith('?');
      const kind = raw.replace(/^\?/, '');
      const label = element('label', (captions[k] || name(k)) + (optional ? ' (optional)' : ''));
      const el = element(kind.includes('|') ? 'select' : 'input');
      el.name = k;
      el.required = !optional;
      el.autocomplete = 'off';
      if (kind.includes('|')) {
        el.add(new Option(optional ? 'Leave blank' : 'Choose', ''));
        for (const opt of kind.split('|')) el.add(new Option(name(opt), opt));
      } else if (kind === 'date' || kind === 'month') {
        el.type = kind;
        el.placeholder = kind === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM';
      } else if (kind === 'code') {
        el.maxLength = 32;
        el.spellcheck = false;
        el.placeholder = 'Reference code';
      } else {
        const integer = ['integer','positive'].includes(kind);
        el.inputMode = integer ? 'numeric' : 'decimal';
        el.maxLength = integer ? 9 : 12;
        el.placeholder = integer ? 'Whole number' : kind === 'percent' ? '0 to 100' : 'Up to two decimal places';
      }
      el.value = old[k] || '';
      controls.set(k, el);
      label.append(el);
      inputs.append(label);
    }
    pending = false;
    form.oninput = () => { pending = true; };
    form.onsubmit = e => {
      e.preventDefault();
      const row = {};
      for (const [k, el] of controls) {
        const spec = fields[section][k];
        if (!check(el.value, spec)) {
          byId('error').textContent = `Check ${captions[k] || name(k)}. Use real references, a valid date or a nonnegative number in the stated format.`;
          el.focus();
          return;
        }
        row[k] = spec.endsWith('code') ? el.value.toUpperCase() : el.value;
      }
      if (rows.some((r, i) => i !== index && key(section, r) === key(section, row))) {
        byId('error').textContent = 'This record already exists. Edit the existing row or check its reference.';
        return;
      }
      const active = index < 0 ? rows.length : index;
      rows[active] = row;
      if (rows.length > 10000 || new Blob([JSON.stringify(book)]).size > config.limit) {
        if (index < 0) rows.pop();
        else rows[index] = old;
        byId('error').textContent = 'Local size limit reached. Save this study and review the remaining scope.';
        return;
      }
      pending = false;
      editor.close();
      mark();
      navigate(section, active - (active % size));
    };
    byId('discard').onclick = () => {
      if (index < 0 || !confirm('Remove this row? Check linked records separately.')) return;
      rows.splice(index, 1);
      pending = false;
      editor.close();
      mark();
      navigate(section, Math.min(offset, Math.max(0, rows.length - 1) - Math.max(0, rows.length - 1) % size));
    };
    editor.showModal();
    editor.scrollTop = 0;
  }

  function candidateCard(company) {
    const card = element('article');
    const title = element('h3', company.organization);
    const tags = element('p', undefined, 'meta');
    tags.append(element('span', company.agency_code, 'tag'), element('span', name(company.service_signal), 'tag'),
      [company.market_hint, company.platform_mentions].join(' · '));
    const controls = element('div', undefined, 'row');
    const link = element('a', 'Service page ↗');
    link.href = company.public_source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `Service page for ${company.organization} (opens online)`);
    const index = book.tables.interviews.findIndex(r => r.agency.toUpperCase() === company.agency_code);
    controls.append(link, button((index < 0 ? 'Start record · ' : 'Edit record · ') + company.agency_code,
      () => edit('interviews', index, { agency: company.agency_code })));
    card.append(title, tags, element('p', company.public_service_evidence), element('p', company.interview_question, 'prompt'), controls);
    return card;
  }

  function recordCard(row) {
    const card = element('article');
    const ref = key(view, row);
    const title = element('div', undefined, 'row');
    const editButton = button('Edit', () => edit(view, book.tables[view].indexOf(row)));
    editButton.setAttribute('aria-label', 'Edit ' + ref);
    title.append(element('h3', ref), editButton);
    const brief = Object.entries(row).filter(([k, value]) => value && !keys[view].includes(k))
      .map(([k, value]) => `${name(k)} · ${value.replaceAll('_', ' ')}`).join('   /   ');
    card.append(title, element('p', brief || 'No additional observations.'));
    return card;
  }

  // Optional, local prompt for designing a new fictional exercise. Do not
  // repurpose held-out labels, copy a private case or train anything.
  const designs = {
    missing_record: 'Show a success message but leave the test list empty.',
    duplicate_record: 'Make one invented submission arrive twice.',
    wrong_list: 'Save an invented signup to a second isolated list.',
    unclear_confirmation: 'Replace a confirmation with a delayed error.',
    keyboard_access: 'Hide a control from the keyboard on a narrow screen.',
    wrong_form: 'Point a form at the wrong signup action.',
  };
  // Only a fixed topic can reach this exercise. Do not insert case values,
  // permission records, page contents or private identifiers into a practice run.
  function practice(family) {
    const sample = {
      missing_record: ['Success stayed visible', 0, 0],
      duplicate_record: ['Success stayed visible', 2, 0],
      wrong_list: ['Success stayed visible', 0, 1],
      unclear_confirmation: ['Success changed to an error', 1, 0],
      keyboard_access: ['Keyboard skipped the field', 0, 0],
      wrong_form: ['Form pointed at another action', 0, 0],
    };
    const normal = ['Success stayed visible', 1, 0];
    const first = crypto.getRandomValues(new Uint8Array(1))[0] % 2;
    const holder = byId('exercise');
    holder.replaceChildren(element('h4', 'Invented practice only'));
    const question = element('p', 'Which version deserves a closer look from a reviewer? Both screens must work and save exactly one correct record.');
    const explain = element('p');
    explain.setAttribute('role','status');
    holder.append(question);
    for (const i of [0,1]) {
      const version = i === 0 ? 'A' : 'B';
      const box = element('div', undefined, 'panel');
      const fault = i === first;
      box.append(element('h5', 'Version ' + version));
      for (const screen of ['Phone', 'Desktop']) {
        const [signal, right, elsewhere] = fault && screen === 'Phone' ? sample[family] : normal;
        box.append(element('p', screen + ' · ' + signal + ' · ' + right + ' matching · ' + elsewhere + ' elsewhere'));
      }
      box.append(button('Choose ' + version, () => {
        if (!designIdeas().families.includes(family)) return forgetExercise();
        explain.textContent = (fault ? 'Hold this version. ' : 'That matches. ') +
          'Check the phone result on version ' + (first === 0 ? 'A' : 'B') +
          '. This exercise has no effect on the study or on a real release.';
        holder.querySelectorAll('button').forEach(b => { b.disabled = true; });
        explain.tabIndex = -1;
        explain.focus();
      }));
      holder.append(box);
    }
    holder.append(explain);
    question.tabIndex = -1;
    question.focus();
  }

  function designIdeas() {
    if (book.purpose !== 'field') return {message:'Practice records cannot supply a customer pattern.', families:[]};
    const today = new Date().toISOString().slice(0,10);
    const id = value => value.toUpperCase();
    const t = book.tables;
    const sources = new Set(t.interviews.filter(r => r.contact_state === 'interviewed'
      && r.independent_agency === 'yes' && r.date && r.date <= today).map(r => id(r.agency)));
    const blinded = new Set();
    const identifiers = r => ['agency','site','template'].map(k => k + '/' + id(r[k]));
    const tickets = new Map();
    for (const r of t.tickets) {
      if (r.split === 'blind') for (const code of identifiers(r)) blinded.add(code);
      if (r.split === 'development' && r.kind === 'historical' && r.scope_ref && r.criteria_ref
          && !r.exclusion && sources.has(id(r.agency))) tickets.set(id(r.ticket), r);
    }
    const unused = new Set(), repeated = new Set();
    for (const grant of t.design) {
      const code = id(grant.design_permission);
      if (unused.has(code)) repeated.add(code);
      unused.add(code);
    }
    // Reusing a scope, payment or study reference is never separate permission.
    for (const [section, records] of Object.entries(t)) {
      if (section === 'design') continue;
      for (const row of records) for (const [name, value] of Object.entries(row)) {
        if (value && (name.endsWith('_ref') || name === 'replay_approval')) repeated.add(id(value));
      }
    }
    const independent = new Set(), ineligible = new Set(), operators = new Set();
    const evidence = new Set(), reused = new Set(), reviewers = new Set();
    for (const r of [...t.labels, ...t.attempts]) {
      const ref = id(r.evidence_ref);
      if (evidence.has(ref)) reused.add(ref);
      evidence.add(ref);
    }
    for (const run of t.attempts) {
      operators.add(id(run.ticket) + '/' + id(run.operator));
      if (run.incident !== 'none') ineligible.add(id(run.ticket));
    }
    for (const label of t.labels) {
      const code = id(label.ticket);
      const actor = code + '/' + id(label.reviewer);
      if (label.truth !== 'broken' || label.independent !== 'yes' || label.blinded !== 'yes' ||
          reused.has(id(label.evidence_ref)) || reviewers.has(actor) ||
          operators.has(actor)) ineligible.add(code);
      else if (label.role === 'primary') independent.add(code);
      reviewers.add(actor);
    }
    const support = new Map();
    for (const grant of t.design) {
      const code = id(grant.ticket);
      const r = tickets.get(code);
      if (grant.use_status !== 'permitted' || !grant.design_permission || !grant.fault_family ||
          repeated.has(id(grant.design_permission)) || !grant.design_from || !grant.design_until ||
          grant.design_from > today || today >= grant.design_until || grant.confirmed_on !== today ||
          !r || ineligible.has(code) || !independent.has(code) || identifiers(r).some(key => blinded.has(key)) ||
          id(r.scope_ref) !== id(grant.approved_scope) || id(r.release) !== id(grant.approved_release) ||
          id(r.agency) !== id(grant.approved_agency)) continue;
      const family = grant.fault_family;
      if (!support.has(family)) support.set(family, new Set());
      const used = support.get(family);
      const ids = identifiers(r);
      // Conservative independent triples. A repeated site, agency or template
      // cannot contribute a second count, even on another release.
      if (!ids.some(ref => used.has(ref))) ids.forEach(ref => used.add(ref));
    }
    const families = Object.keys(designs).filter(family => support.get(family)?.size >= 9);
    return {families, message: families.length
      ? 'Consider a new invented example. ' + families.map(k=>designs[k]).join(' ')
      : 'No suggestion. There is too little current, independent permissioned evidence.'};
  }
  let clearIdeas;
  function forgetExercise() {
    clearTimeout(clearIdeas);
    byId('ideas').textContent = '';
    byId('practice').replaceChildren();
    byId('exercise').replaceChildren();
  }
  byId('consider').onclick = () => {
    forgetExercise();
    const {families, message} = designIdeas();
    byId('ideas').textContent = message;
    for (const family of families) {
      byId('practice').append(button('Try ' + family.replaceAll('_',' '), () => {
        if (designIdeas().families.includes(family)) practice(family);
        else forgetExercise();
      }));
    }
    const now = new Date();
    const midnight = now.setUTCHours(24, 0, 0, 0);
    clearIdeas = setTimeout(forgetExercise, Math.max(0, midnight - Date.now()));
  };
  document.addEventListener('visibilitychange', forgetExercise);
  window.addEventListener('pagehide', forgetExercise);

  function render() {
    const research = view === 'research';
    byId('priorities').hidden = view !== 'design';
    forgetExercise();
    const nav = byId('nav');
    nav.replaceChildren();
    const tabs = candidates.length ? ['research', ...groups] : groups;
    for (const section of tabs) {
      const tab = button(section === 'research' ? 'Candidate research' : sections[section][0], () => navigate(section));
      const amount = section === 'research' ? candidates.length : book.tables[section].length;
      tab.append(element('span', String(amount)));
      if (section === view) tab.setAttribute('aria-current', 'page');
      nav.append(tab);
    }
    byId('heading').textContent = research ? 'Candidate research' : sections[view][0];
    byId('add').hidden = research;
    byId('intro').textContent = research
      ? 'Public service descriptions only. No qualification, permission or relationship is implied. Opening a service page takes you online.'
      : sections[view][1];
    byId('signal').closest('label').hidden = !research;
    byId('searchCaption').textContent = research ? 'Find a candidate' : 'Find a record';
    byId('search').placeholder = research ? 'Organization, service or code' : 'Reference or status';
    const group = byId('signal').value;
    const query = byId('search').value.toLowerCase().trim();
    const rows = (research ? candidates : book.tables[view]).filter(r =>
      (!research || !group || r.service_signal === group) &&
      (!query || Object.values(r).join(' ').toLowerCase().includes(query)));
    if (offset >= rows.length) offset = 0;
    const records = byId('records');
    records.replaceChildren();
    const last = Math.min(rows.length, offset + size);
    byId('count').textContent = rows.length ? `${offset + 1}–${last} of ${rows.length} ${research ? 'companies' : 'records'}` : '0 records';
    for (const row of rows.slice(offset, last)) records.append(research ? candidateCard(row) : recordCard(row));
    if (!rows.length) {
      records.append(element('p', query || group ? 'No match. Try another filter.' : 'No observations yet. Add a record when you have evidence.', 'empty'));
    }
    byId('paging').hidden = rows.length <= size;
    byId('prev').disabled = offset === 0;
    byId('next').disabled = last >= rows.length;
  }

  for (const service of [...new Set(candidates.map(r => r.service_signal))].sort()) {
    byId('signal').add(new Option(name(service), service));
  }
  byId('search').oninput = byId('signal').onchange = () => { offset = 0; render(); };
  byId('next').onclick = () => { offset += size; render(); byId('heading').focus(); };
  byId('prev').onclick = () => { offset -= size; render(); byId('heading').focus(); };
  byId('add').onclick = () => edit(view, -1);
  const cancel = () => {
    if (pending && !confirm('Discard the unsaved changes in this row?')) return;
    pending = false;
    editor.close();
  };
  byId('dismiss').onclick = cancel;
  editor.oncancel = e => { e.preventDefault(); cancel(); };
  byId('load').onclick = () => {
    byId('source').value = '';
    byId('source').click();
  };
  byId('source').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    const before = revision;
    try {
      if (file.size > config.limit) throw new Error();
      const raw = await file.text();
      const data = JSON.parse(raw);
      // Strings in the controlled schema contain neither whitespace nor punctuation needing escapes.
      // Round trip rejects duplicate keys that JSON.parse would silently collapse.
      if (/\s/.test(JSON.stringify(data)) || raw.replace(/\s/g, '') !== JSON.stringify(data) || !validate(data)) throw new Error();
      if (revision !== before || editor.open) throw new Error();
      if (dirty && !confirm('Replace unsaved records with this file?')) return;
      book = data;
      reflectStart();
      revision++;
      dirty = false;
      navigate(groups.find(g => book.tables[g].length) || 'interviews');
      notify('Opened a local copy. Run the report command to validate linked records.');
    } catch {
      notify('Could not open that file. Check its JSON, size, start date, study type and reference codes. Your records were kept.', true);
    }
  };
  byId('save').onclick = () => {
    if (!book.start) return;
    const link = element('a');
    const url = URL.createObjectURL(new Blob([JSON.stringify(book)], {type:'application/json'}));
    link.href = url;
    link.download = 'lazynext-' + book.purpose + '-' + book.start + '-records.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    dirty = false;
    notify('Download requested. Check that your file was saved before closing.');
  };
  window.addEventListener('beforeunload', e => {
    if (dirty || pending) { e.preventDefault(); e.returnValue = true; }
  });
  const today = new Date();
  const latest = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  function validStart(value) {
    return check(value, 'date') && value <= latest;
  }
  function reflectStart() {
    byId('save').disabled = !book.start;
    if (!byId('startBox')) return;
    byId('startBox').hidden = Boolean(book.start);
    if (book.start) {
      byId('startCaption').textContent = 'Program begins ' + book.start;
      for (const slot of document.querySelectorAll('time[data-day]')) {
        const date = new Date(book.start + 'T00:00:00Z');
        date.setUTCDate(date.getUTCDate() + Number(slot.dataset.day) - 1);
        slot.textContent = date.toISOString().slice(0,10);
      }
    }
  }
  if (byId('startBox')) {
    byId('startDay').max = latest;
    byId('startStudy').onclick = () => {
      if (book.start || !validStart(byId('startDay').value)) {
        notify('Choose the day you started recruiting, up to today.', true);
        byId('startDay').focus();
        return;
      }
      book.start = byId('startDay').value;
      reflectStart();
      dirty = true;
      revision++;
      notify('Date set for this session. Download records to keep this start date.');
      byId('heading').focus();
    };
  }
  reflectStart();
  render();
})();
