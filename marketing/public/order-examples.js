// Small, deliberate faults that can be inspected offline. None of these
// examples executes an actual form, mail service or remote request.
export const samples = Object.freeze({
  list: 'Retry tries another list',
  address: 'Retry borrows the last address',
  double: 'Double tap makes a duplicate',
  shifted: 'Retry gives a signup a new number',
  missing: 'Phone signup goes missing',
  shared: 'Desktop signup borrows a number',
  version: 'Old version handles the retry',
  incomplete: 'The list stops answering',
  reversed: 'Desktop before phone drops a signup',
  late: 'Later form changes an earlier address',
  crossing: 'Two forms share a last address',
  delay: 'A slow retry repeats an earlier record',
});

export function example(kind) {
  if (kind !== 'fixed' && !Object.hasOwn(samples,kind)) throw Error('Choose a built-in example.');
  return () => {
    const saved = new Map(), history = [];
    let partial = false;
    return {
      submit(input) {
        const { letter, form, width, trace, email, release, destination } = input;
        const row = { id:'item-' + letter, trace, mappedEmail:email, release, destination };
        const last = history.at(-1), at = history.findIndex(old => old.trace === trace), distance = history.length - at;
        const retry = at >= 0;
        history.push(input);
        partial = false;

        // A repeated number with conflicting content is refused. The
        // earlier row can still look perfect in the final list.
        if (retry) {
          if (kind === 'list' && distance > 1) return { ...row, destination:'other-list' };
          if (kind === 'address' && last.trace !== trace) return { ...row, mappedEmail:last.email };
          if (kind === 'version' && width === 1280 && distance === 1)
            return { ...row, release:'practice-old' };
          if (kind === 'shifted' && width === 390 && distance === 1) row.id += '-again';
          if ((kind === 'double' && distance === 1) || (kind === 'delay' && distance >= 4))
            saved.set(letter + '-extra', { ...row, id:row.id + '-copy' });
        }
        if (kind === 'shared' && last?.width === 390 && width === 1280)
          row.id = 'item-' + last.letter;
        if (kind === 'incomplete' && retry && width === 1280 && distance > 1)
          partial = true;
        if ((kind === 'missing' && width === 390) ||
            (kind === 'reversed' && last?.width === 1280 && width === 390)) return row;
        if (kind === 'crossing' && last && last.form !== form && last.width === width)
          row.mappedEmail = last.email;
        if (kind === 'late' && last && form > last.form)
          saved.get(last.letter).mappedEmail = email;
        saved.set(letter, { ...row });
        return row;
      },
      read() { return { complete:!partial, records:[...saved.values()] }; },
    };
  };
}
