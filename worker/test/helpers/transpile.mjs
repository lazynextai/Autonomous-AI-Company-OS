// Use the worker bundler for the small TypeScript excerpts in these tests.
// Avoid relying on a compiler API which is absent from TypeScript 7.
import { transformSync } from "esbuild";

export function transpile(source, format = "esm") {
  return transformSync(source, {
    loader: "ts", target: "es2022", format, treeShaking: false,
  }).code;
}
