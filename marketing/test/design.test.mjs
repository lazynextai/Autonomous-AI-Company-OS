import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { currentThemes } from "../../design/current.mjs";

const asset = name => readFileSync(new URL("../../design/" + name, import.meta.url));
test("the handoff palette follows all five live themes", () => {
  const themes = currentThemes();
  assert.deepEqual(JSON.parse(asset("tokens.json")), themes);
  for (const [surfaces, names] of [
    [themes.website, ["ink", "paper", "blue", "panel", "cyan"]],
    [themes.workspace, ["ground", "primary", "green", "amber", "red"]],
    [themes.dashboard, ["bg", "text", "accent", "accentSoft", "accentBg"]],
  ]) {
    for (const colors of Object.values(surfaces)) {
      for (const key of names) assert.match(colors[key].value, /^#[a-f0-9]{3,8}$/);
    }
  }
  assert.equal(themes.dashboard.dark.accent.value, "#0468f8");
  assert.notEqual(themes.website.light.paper.value, themes.website.dark.paper.value);
});
test("the four public reference images use the tested desktop and phone layouts", () => {
  for (const [name, width] of [["signup-review",1440],["owner-entry",1280],["request",390],["later-reading",null]]) {
    const image = asset("screens/" + name + ".png");
    assert.equal(image.readUInt32BE(), 0x89504e47);
    if (width) assert.equal(image.readUInt32BE(16), width);
    else assert.ok(image.readUInt32BE(16) <= 390);
  }
});
