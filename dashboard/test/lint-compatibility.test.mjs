import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const lint = new ESLint({ cwd: fileURLToPath(new URL("../", import.meta.url)) });

test("the dashboard linter still detects mistakes through the Next.js configuration", async () => {
  // Exercise the real React, import and accessibility checks. Their upstream
  // peer ranges predate Next's ESLint 10 compatibility layer.
  const [result] = await lint.lintText(
    `import { useState } from "react";
     import Image from "next/image";
     const unused: string = "example";
     function Example({ show }: { show: boolean }) {
       if (show) useState(1);
       return <><script src="/example.js"></script>
         {[1, 2].map(i => <span>{i}</span>)}
         <Image src="/example.png" width={16} height={16} />
       </>;
     }
     export default { Example };`,
    { filePath: "app/lint-example.tsx" },
  );
  assert.equal(result.fatalErrorCount, 0);
  const problems = new Map(result.messages.map(({ ruleId, severity }) => [ruleId, severity]));
  for (const [id, level] of [
    ["react/jsx-key", 2],
    ["jsx-a11y/alt-text", 1],
    ["import/no-anonymous-default-export", 1],
    ["@next/next/no-sync-scripts", 2],
    ["react-hooks/rules-of-hooks", 2],
    ["@typescript-eslint/no-unused-vars", 1],
  ]) {
    assert.ok(problems.get(id) >= level, `Missing check: ${id}`);
  }
});

test("a valid, accessible component passes the same checks", async () => {
  const [result] = await lint.lintText(
    `import Image from "next/image";
     export default function Status({ label }: { label: string }) {
       return <Image src="/example.png" alt={label} width={16} height={16} />;
     }`,
    { filePath: "app/lint-example.tsx" },
  );
  assert.deepEqual(result.messages, []);
});
