// JSON.parse otherwise silently replaces repeated fields. Only literal,
// unescaped schema names and small integers are needed for these exchanges.
export const sizeLimit = 4 * 1024 * 1024;
export function parseFile(text) {
  if (
    typeof text !== "string" ||
    !text.length ||
    text.length > sizeLimit ||
    new TextEncoder().encode(text).length > sizeLimit
  )
    throw Error("Use a file of 4 MiB or less.");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Error("Unreadable JSON.");
  }
  const stack = [];
  for (const match of text.matchAll(
    /"(?:[^"\\]|\\.)*"\s*:?|[{}[\]]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
  )) {
    const token = match[0];
    if (token === "{") stack.push(new Set());
    else if (token === "[") stack.push(null);
    else if (token === "}" || token === "]") stack.pop();
    else if (token.endsWith(":")) {
      const key = token.slice(1, token.lastIndexOf('"'));
      if (!/^[A-Za-z][A-Za-z0-9]{0,30}$/.test(key) || !stack.at(-1) || stack.at(-1).has(key))
        throw Error("Use each field exactly once.");
      stack.at(-1).add(key);
    } else if (
      token[0] !== '"' &&
      (!/^(0|[1-9]\d*)$/.test(token) || !Number.isSafeInteger(Number(token)))
    )
      throw Error("Use whole numbers only.");
    if (stack.length > 10) throw Error("Unexpected nesting.");
  }
  return parsed;
}
