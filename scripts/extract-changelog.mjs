#!/usr/bin/env node
/**
 * Extracts a specific version's release notes section from CHANGELOG.md.
 * Usage: node scripts/extract-changelog.mjs <version> [changelog-path]
 * Example: node scripts/extract-changelog.mjs 0.5.9
 */
import fs from 'node:fs';
import path from 'node:path';

const rawVer = (process.argv[2] ?? '').trim().replace(/^v/i, '');
const changelogPath = path.resolve(process.argv[3] ?? 'CHANGELOG.md');

if (!rawVer) {
  console.error('Usage: node scripts/extract-changelog.mjs <version> [changelog-path]');
  process.exit(1);
}

if (!fs.existsSync(changelogPath)) {
  console.error(`CHANGELOG not found at: ${changelogPath}`);
  process.exit(1);
}

const content = fs.readFileSync(changelogPath, 'utf8').replace(/\r\n/g, '\n');
const escaped = rawVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const headerRe = new RegExp(`^## \\[${escaped}\\][^\\n]*$`, 'm');
const match = headerRe.exec(content);

if (!match) {
  console.error(`Version [${rawVer}] not found in ${changelogPath}`);
  process.exit(1);
}

const startIdx = match.index;
const rest = content.slice(startIdx + match[0].length);
const nextHeaderIdx = rest.search(/^## \[/m);
const body = (nextHeaderIdx === -1 ? content.slice(startIdx) : content.slice(startIdx, startIdx + match[0].length + nextHeaderIdx)).trim();

process.stdout.write(`${body}\n`);
