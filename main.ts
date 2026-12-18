import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

// The judged entry text, embedded byte-identically to solution-v2.js.
const ENTRY_TEXT = `// Reads a JSON array of records from stdin, keeps the first record
// for each id, and writes the survivors sorted by numeric id.
const fs = require('node:fs');
const records = JSON.parse(fs.readFileSync(0, 'utf8'));
const firstById = new Map();
for (const record of records) {
  // First record wins: index a record only when its id is new, so
  // later duplicates are dropped even if their other fields differ.
  // Records are stored untouched, preserving every field as read.
  if (!firstById.has(record.id)) {
    firstById.set(record.id, record);
  }
}
// Sort with an explicit numeric comparison (never string order, and
// no subtraction), so negative and large safe-integer ids order
// correctly by value.
const survivors = [...firstById.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
// Write exactly the resulting JSON array: no newline, no logging.
process.stdout.write(JSON.stringify(survivors));
`;

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function validateEntryText(text: string): number {
  const codePointCount = [...text].length;
  if (codePointCount < 1 || codePointCount > 1000) {
    fail(`entry text must be 1-1000 characters, got ${codePointCount}`);
  }
  if (text.trim().length === 0) {
    fail('entry text must not be only whitespace');
  }
  if (text.includes('\u0000')) {
    fail('entry text must not contain NUL characters');
  }
  return codePointCount;
}

// Remove every entry inside `dir` without deleting `dir` itself and
// without ever following symlinks: links are unlinked, real
// subdirectories are emptied recursively and then removed.
function clearDirectoryContents(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    const childPath = path.join(dir, name);
    const stat = fs.lstatSync(childPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      fs.unlinkSync(childPath);
    } else {
      clearDirectoryContents(childPath);
      fs.rmdirSync(childPath);
    }
  }
}

function ensureOutputDirectory(outputDir: string): void {
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
    return;
  }
  const stat = fs.lstatSync(outputDir);
  if (stat.isSymbolicLink()) {
    fail(`output directory is a symlink, refusing to use it: ${outputDir}`);
  }
  if (!stat.isDirectory()) {
    fail(`output path exists but is not a directory: ${outputDir}`);
  }
}

function main(): void {
  const codePointCount = validateEntryText(ENTRY_TEXT);
  const entryBytes = Buffer.from(ENTRY_TEXT, 'utf8');
  const expectedHash = sha256Hex(entryBytes);

  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  ensureOutputDirectory(outputDir);
  clearDirectoryContents(outputDir);

  const entryPath = path.join(outputDir, 'entry.txt');

  // Pre-write symlink refusal: clearing should have emptied the output
  // directory, so anything still sitting at the entry path now is
  // unexpected. Refuse to write rather than follow a symlink (or
  // clobber a directory) that could redirect the entry outside the
  // output directory.
  let leftover: fs.Stats | null = null;
  try {
    leftover = fs.lstatSync(entryPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      fail(`cannot inspect entry path before writing: ${entryPath} (${code ?? 'unknown error'})`);
    }
  }
  if (leftover !== null) {
    if (leftover.isSymbolicLink()) {
      fail(`refusing to write entry.txt: a symlink still occupies the entry path: ${entryPath}`);
    }
    fail(`refusing to write entry.txt: an unexpected entry still occupies the entry path: ${entryPath}`);
  }

  fs.writeFileSync(entryPath, entryBytes);

  const writtenBytes = fs.readFileSync(entryPath);
  const writtenHash = sha256Hex(writtenBytes);
  if (writtenHash !== expectedHash || !writtenBytes.equals(entryBytes)) {
    fail(
      `written entry.txt is not byte-identical to the embedded text ` +
        `(expected sha256 ${expectedHash}, got ${writtenHash})`,
    );
  }

  // Post-write strict UTF-8 re-read: decode the bytes just written
  // with a fatal decoder so invalid UTF-8 can never pass silently,
  // then compare the full text and its code-point count against the
  // embedded entry.
  let rereadText: string;
  try {
    rereadText = new TextDecoder('utf-8', { fatal: true }).decode(writtenBytes);
  } catch {
    fail('written entry.txt is not valid UTF-8');
  }
  if (rereadText !== ENTRY_TEXT) {
    fail('re-read entry.txt text differs from the embedded entry text');
  }
  const rereadCount = [...rereadText].length;
  if (rereadCount !== codePointCount) {
    fail(
      `re-read entry.txt has ${rereadCount} characters, expected ${codePointCount}`,
    );
  }

  console.log(`entry.txt sha256=${writtenHash} characters=${codePointCount}`);
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`error: ${message}`);
  process.exit(1);
}
