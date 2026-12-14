#!/usr/bin/env node
// from ci-checks@023fc5b commits/scopes.mjs
// Prints the scope-enum list of a commitlint config on one line, joined by
// commas, for check-commits.mjs --scopes. Prints an empty line when the file
// is missing, or the rule is missing, off or set to "never", so any scope
// passes.
// Usage: node scopes.mjs <commitlint.config.mjs>
// Exit: 0 printed, 2 the config could not be read as a list of scopes.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function scopes(file) {
  if (!fs.existsSync(file)) return [];
  const { default: config } = await import(pathToFileURL(path.resolve(file)));
  const rule = config.rules?.['scope-enum'];
  if (rule === undefined) return [];
  if (!Array.isArray(rule)) throw new Error('scope-enum is not a [level, when, scopes] array.');
  const [level, when, value = []] = rule;
  if (level === 0 || when === 'never') return [];
  if (Array.isArray(value)) return value;
  // delimiters and scopesByType change which scopes pass; check-commits.mjs
  // knows neither, so fail rather than check against the wrong list.
  const other = Object.keys(value).filter((key) => key !== 'scopes');
  if (other.length > 0) throw new Error(`scope-enum sets ${other.join(', ')}, which check-commits.mjs does not support.`);
  if (!Array.isArray(value.scopes)) throw new Error('scope-enum has no list of scopes.');
  return value.scopes;
}

try {
  console.log((await scopes(process.argv[2])).join(','));
} catch (error) {
  console.error(`scopes: ${error.message}`);
  process.exitCode = 2;
}
