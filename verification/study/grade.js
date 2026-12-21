(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const {id, answers} = JSON.parse(el('round').textContent);
  const captions = {verified:'Ready for review',blocked:'Needs repair',unknown:'Missing evidence'};
  let revision = 0;
  el('choices').onchange = async () => {
    const sequence = ++revision;
    el('results').hidden = true;
    el('feedback').textContent = '';
    el('title').textContent = '';
    el('numbers').textContent = '';
    el('explain').replaceChildren();
    try {
      const file = el('choices').files[0];
      if (!file || file.size > 1024) throw Error();
      const text = await file.text();
      if (sequence !== revision) return;
      const response = JSON.parse(text);
      // Accept only the exact, compact practice format. Reject unrelated data.
      const {format, id: round, choices, seconds} = response;
      if (format !== 'practice-choices/1' || round !== id ||
          !Array.isArray(choices) || choices.length !== answers.length ||
          !Number.isSafeInteger(seconds) || seconds < 0 ||
          choices.some(c => typeof c !== 'string' || !Object.hasOwn(captions,c)) ||
          JSON.stringify({format,id,choices,seconds}) !== text) throw Error();
      let risky = 0, holds = 0, matches = 0;
      answers.forEach(([truth, reason], index) => {
        const choice = choices[index];
        const same = choice === truth;
        if (same) matches++;
        if (!same && choice === 'verified') risky++;
        if (!same && truth === 'verified') holds++;
        const row = document.createElement('li');
        row.textContent = (same ? 'Matched. ' : 'Chose ' + captions[choice] + '. Expected ' + captions[truth] + '. ') + reason;
        el('explain').append(row);
      });
      el('title').textContent = matches + ' of ' + answers.length + ' choices matched';
      el('numbers').textContent = risky + ' unsafe approvals · ' + holds + ' good repairs held · ' + seconds + ' seconds in practice.';
      el('feedback').textContent = risky ? 'Stop and review every unsafe approval.' : 'Check the explanations below.';
      el('results').hidden = false;
      el('title').focus();
    } catch {
      if (sequence === revision) el('feedback').textContent = 'Use the original choices from this round. No results shown.';
    }
  };
})();
