import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const SOLUTION_TEXT: string = `// Keep the first record per id, then sort survivors by id.
const fs = require('node:fs');
const records = JSON.parse(fs.readFileSync(0, 'utf8'));
const firstById = new Map();
for (const record of records) {
  // First record wins: set only when the id is absent, so later duplicates are dropped even when their other fields differ.
  if (!firstById.has(record.id)) {
    firstById.set(record.id, record);
  }
}
// Compare ids as numbers, never strings, so negative and large safe-integer ids order numerically.
const cleaned = [...firstById.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
process.stdout.write(JSON.stringify(cleaned));
`;

function fail(message: string): never {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

function sha256Hex(bytes: Buffer): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function main(): void {
  const charCount: number = [...SOLUTION_TEXT].length;
  if (charCount < 1 || charCount > 1000) {
    fail(`solution text must be 1-1000 characters, got ${charCount}`);
  }
  if (SOLUTION_TEXT.trim().length === 0) {
    fail("solution text must not be only whitespace");
  }
  if (SOLUTION_TEXT.includes("\0")) {
    fail("solution text must not contain NUL");
  }

  const envDir: string | undefined = process.env.MAKEFUN_OUTPUT_DIR;
  const outputDir: string =
    envDir !== undefined && envDir !== "" ? envDir : "/output";
  const resolvedDir: string = path.resolve(outputDir);
  if (resolvedDir === path.parse(resolvedDir).root) {
    fail(`refusing to use filesystem root as output dir: ${resolvedDir}`);
  }

  fs.mkdirSync(resolvedDir, { recursive: true });

  // Clear only the contents of the output dir, never the dir itself.
  for (const name of fs.readdirSync(resolvedDir)) {
    const target: string = path.join(resolvedDir, name);
    const stat: fs.Stats = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      fs.unlinkSync(target);
    } else {
      fs.rmSync(target, { recursive: true, force: true });
    }
  }

  const entryPath: string = path.join(resolvedDir, "entry.txt");

  // Guard: never write through a symlink. The clear above removes any
  // pre-existing entry, so anything still at this path is unexpected;
  // refuse rather than follow a link outside the output dir.
  try {
    const entryStat: fs.Stats = fs.lstatSync(entryPath);
    if (entryStat.isSymbolicLink()) {
      fail(`refusing to write through symlink at ${entryPath}`);
    }
    fail(`entry path unexpectedly exists after clearing: ${entryPath}`);
  } catch (err: unknown) {
    const code: string | undefined = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw err;
    }
  }

  const expectedBytes: Buffer = Buffer.from(SOLUTION_TEXT, "utf8");
  fs.writeFileSync(entryPath, expectedBytes);

  const writtenBytes: Buffer = fs.readFileSync(entryPath);
  const expectedHash: string = sha256Hex(expectedBytes);
  const writtenHash: string = sha256Hex(writtenBytes);
  if (writtenHash !== expectedHash || !writtenBytes.equals(expectedBytes)) {
    fail(
      `written entry.txt does not match embedded text (expected sha256 ${expectedHash}, got ${writtenHash})`,
    );
  }

  // Re-read as strict UTF-8: invalid bytes, a changed character
  // count, or any text difference mean the file on disk is not the
  // judged text, even if the byte hash above somehow agreed.
  let rereadText: string;
  try {
    rereadText = new TextDecoder("utf-8", { fatal: true }).decode(
      writtenBytes,
    );
  } catch {
    fail("written entry.txt is not valid UTF-8");
  }
  if ([...rereadText].length !== charCount) {
    fail(
      `written entry.txt character count changed (expected ${charCount}, got ${[...rereadText].length})`,
    );
  }
  if (rereadText !== SOLUTION_TEXT) {
    fail("written entry.txt text differs from embedded text");
  }

  process.stdout.write(
    `wrote ${entryPath} sha256=${writtenHash} characters=${charCount}\n`,
  );
}

main();
