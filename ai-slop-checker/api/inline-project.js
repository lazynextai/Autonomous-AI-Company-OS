"use strict";

// The cloud entry only accepts content supplied in the request. Labels are
// validated before scoring, never passed to a filesystem, shell or network.
const { classify, SKIP_DIRS } = require("../src/project-scanner-browser.js");
const { scanProjectFiles } = require("../src/project-scanner.js");
const MAX_FILES = 25;
const FILE_BYTES = 32 * 1024;
const TOTAL_BYTES = 128 * 1024;
const encoder = new TextEncoder();

const filesSchema = {
  type: "array", minItems: 1, maxItems: MAX_FILES,
  description: "Supply text directly. Limit each file to 32 KiB and all files together to 128 KiB. Exclude secrets.",
  items: {
    type: "object", additionalProperties: false, required: ["name", "text"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200, description: "Relative file label such as pages/index.html" },
      text: { type: "string", minLength: 1, maxLength: FILE_BYTES },
    },
  },
};

class ProjectInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function inlineProject(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["files", "topFiles", "profile"].includes(key))) {
    throw new ProjectInputError("Use files with optional topFiles and profile. Directory paths need the local filesystem.");
  }
  const { files, topFiles = 10, profile } = input;
  if (!Array.isArray(files) || !files.length) throw new ProjectInputError("Provide at least one file with name and text");
  if (files.length > MAX_FILES) throw new ProjectInputError("Limit the project to 25 files", 413);
  if (!Number.isInteger(topFiles) || topFiles < 1 || topFiles > MAX_FILES)
    throw new ProjectInputError("topFiles must be an integer from 1 to 25");
  if (profile !== undefined && !["default", "strict", "lenient"].includes(profile))
    throw new ProjectInputError("Unknown severity profile");
  const names = new Set();
  let bytes = 0;
  const items = files.map((row, i) => {
    const fail = reason => { throw new ProjectInputError(`File ${i+1} ${reason}`); };
    if (!row || typeof row !== "object" || Array.isArray(row) ||
        Object.keys(row).some(key => key !== "name" && key !== "text")) fail("must contain only name and text");
    const { name, text } = row;
    if (typeof name !== "string" || name.length > 200 || /[\\:\u0000-\u001f\u007f]/.test(name))
      fail("needs a relative label using forward slashes");
    const parts = name.split("/");
    if (parts.some(part => !part || part !== part.trim() || part.startsWith(".") || SKIP_DIRS.has(part)))
      fail("uses an invalid or excluded label");
    const kind = classify(parts.at(-1));
    if (!kind) fail("has an unsupported file type");
    if (names.has(name)) fail("duplicates a label");
    names.add(name);
    if (typeof text !== "string" || !text.length || text.includes("\0")) fail("needs nonempty text");
    const size = encoder.encode(text).byteLength;
    bytes += size;
    if (size > FILE_BYTES || bytes > TOTAL_BYTES)
      throw new ProjectInputError("Use up to 32 KiB per file and 128 KiB in total", 413);
    return { name, kind, text };
  });
  const result = scanProjectFiles(items, { topFiles, profile });
  if (result.files.some(entry => !entry.report)) throw new ProjectInputError("A file could not be scored");
  if (encoder.encode(JSON.stringify(result)).byteLength > 1_000_000)
    throw new ProjectInputError("Too many findings for one report. Submit fewer files.", 413);
  return result;
}

function inlineJudge(input) {
  const { mode, ...project } = input;
  if (mode !== undefined && (typeof mode !== "string" || mode.length > 64))
    throw new ProjectInputError("Provide a short review mode");
  if (Object.keys(project).some(key => key !== "files"))
    throw new ProjectInputError("Use files with an optional review mode");
  const { judgeScannedProject } = require("../src/judge.js");
  return judgeScannedProject(inlineProject(project), mode);
}

function projectFailure(error) {
  return error instanceof ProjectInputError
    ? { status: error.status, error: error.message }
    : { status: 500, error: "Unable to score this project" };
}

module.exports = { inlineProject, inlineJudge, projectFailure, filesSchema };
