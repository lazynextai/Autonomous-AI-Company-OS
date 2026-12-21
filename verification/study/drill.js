(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const {id} = JSON.parse(el('round').textContent);
  const tasks = Array.from(document.querySelectorAll('[data-card]'));
  const choices = [];
  let started, record;
  const show = card => {
    card.hidden = false;
    card.querySelector('h2').focus();
  };
  el('begin').onclick = () => {
    if (started !== undefined) return;
    started = performance.now();
    el('intro').hidden = true;
    show(tasks[0]);
  };
  tasks.forEach((card,index) => {
    card.querySelectorAll('[data-answer]').forEach(button => {
      button.onclick = event => {
        if (card.hidden || choices.length !== index || started === undefined || record ||
            event.detail > 1) return;
        choices.push(button.dataset.answer);
        card.hidden = true;
        if (tasks[index+1]) return show(tasks[index+1]);
        record = JSON.stringify({format:'practice-choices/1',id,choices,seconds:Math.ceil((performance.now()-started)/1000)});
        show(el('finish'));
      };
    });
  });
  el('save').onclick = () => {
    if (!record) return;
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([record], {type:'application/json'}));
    a.href = url;
    a.download = 'Practice-choices.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=> URL.revokeObjectURL(url), 30000);
  };
})();
