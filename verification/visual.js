// Executed inside an isolated browser. Return reason codes only. The estimate is
// limited to flat sRGB backgrounds. A person reviews ambiguous paint and layout.
(control, { label = null, expected = null, watch = false }) => {
  const element = label === null ? control : Array.from(control.labels || []).find(l =>
    l.innerText.trim() === label && l.getClientRects().length && getComputedStyle(l).visibility === 'visible');
  const rgba = text => {
    const match = /^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(text);
    if (!match) return null;
    const values = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 1)];
    return values.every((x, i) => Number.isFinite(x) && x >= 0 && x <= (i === 3 ? 1 : 255))
      ? values : null;
  };
  const over = (front, back) => back.map((c, i) => front[i] * front[3] + c * (1 - front[3]));
  const luminance = rgb => rgb.reduce((sum, v, i) => {
    const s = v / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] *
      (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4));
  }, 0);

  function contrast(el) {
    const style = getComputedStyle(el);
    const ink = rgba(style.webkitTextFillColor || style.color);
    const layers = [];
    if (!ink || style.textShadow !== 'none' || parseFloat(style.webkitTextStrokeWidth) > 0)
      return 'contrast_unknown';
    let solid = false;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.opacity === '0' || s.display === 'none' || s.visibility !== 'visible' ||
          s.contentVisibility === 'hidden') return 'hidden_control';
      if (s.opacity !== '1' || s.mixBlendMode !== 'normal' || s.filter !== 'none' ||
          s.backdropFilter !== 'none' || s.maskImage !== 'none' ||
          s.clipPath !== 'none') return 'contrast_unknown';
      if (!solid) {
        if (s.backgroundImage !== 'none' || s.backgroundClip === 'text' || s.boxShadow.includes('inset'))
          return 'contrast_unknown';
        const bg = rgba(s.backgroundColor);
        if (!bg) return 'contrast_unknown';
        layers.push(bg);
        solid = bg[3] === 1;
      }
    }
    if (!solid && !['normal','light','only light'].includes(getComputedStyle(document.documentElement).colorScheme))
      return 'contrast_unknown';
    const background = layers.reverse().reduce((base, layer) => over(layer, base), [255, 255, 255]);
    const a = luminance(background);
    const b = luminance(over(ink, background));
    const ratio = (Math.max(a,b)+0.05) / (Math.min(a,b)+0.05);
    const px = parseFloat(style.fontSize);
    // WCAG 2.2 SC 1.4.3. Use unrounded values, including for 14pt bold.
    const large = px >= 24 || (px >= 14 * 96 / 72 && Number(style.fontWeight) >= 700);
    if (!(px > 0)) return 'hidden_control';
    return ratio < (large ? 3 : 4.5) ? 'low_contrast' : null;
  }

  function inspect() {
    if (!element?.isConnected) return 'hidden_control';
    for (let p=element; p; p=p.parentElement) {
      const style = getComputedStyle(p);
      if (style.opacity === '0' || style.display === 'none' || style.visibility !== 'visible' ||
          style.contentVisibility === 'hidden') return 'hidden_control';
    }
    if (expected !== null && element.innerText.trim().replace(/\s+/g,' ') !== expected.trim().replace(/\s+/g,' '))
      return watch ? 'confirmation_changed' : 'visibility_unknown';
    const rect = element.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return 'visibility_unknown';
    let exposed = false;
    for (const x of [.25, .5, .75]) for (const y of [.25, .5, .75]) {
      const top = document.elementFromPoint(rect.left + x * rect.width, rect.top + y * rect.height);
      if (top && element.contains(top)) exposed = true;
    }
    if (!exposed) return 'visibility_unknown';
    if (element.tagName === 'INPUT') return contrast(element);
    // Check the actual text nodes, including a nested styled span. A name
    // provided solely by an ARIA attribute is not visible lettering.
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let node; (node=walker.nextNode());) {
      if (!node.data.trim()) continue;
      if (++seen > 40) return 'visibility_unknown';
      const issue = contrast(node.parentElement);
      if (issue) return issue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const visible = Array.from(range.getClientRects()).some(r => {
        if (r.width <= 1 || r.height <= 1) return false;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return top && element.contains(top);
      });
      if (!visible) return 'visibility_unknown';
    }
    return seen ? null : 'visibility_unknown';
  }
  if (!watch) return inspect();
  // A failure remains a failure if the page switches back before the final
  // sample. The caller measures elapsed time independently on the host.
  const current = () => {
    if (!element?.isConnected || document.querySelectorAll('[role="status"]').length !== 1 ||
        element.getAttribute('role') !== 'status' ||
        [...document.querySelectorAll('[role="alert"]')].some(a => a.innerText.trim() && a.getClientRects().length))
      return 'confirmation_changed';
    return inspect();
  };
  let failure = current();
  const observer = new MutationObserver(records => {
    if (failure) return;
    for (const r of records) {
      if ((r.type === 'characterData' && element.contains(r.target) && r.oldValue !== r.target.data) ||
          (r.type === 'childList' && (element.contains(r.target) ||
           Array.from(r.removedNodes).some(n => n === element || n.contains(element))))) {
        failure = 'confirmation_changed';
        return;
      }
    }
    failure = current();
  });
  observer.observe(document.documentElement, {subtree:true, childList:true, attributes:true,
    characterData:true, characterDataOldValue:true});
  return finish => {
    if (finish) observer.disconnect();
    failure ||= current();
    return failure;
  };
}
