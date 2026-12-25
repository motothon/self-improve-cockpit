#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { RunLogError, USAGE, runLogCommand } from '../src/run-log.js';

try {
  const result = runLogCommand(process.argv.slice(2), {
    cwd: process.cwd(),
    readStdin: () => readFileSync(0, 'utf8'),
  });
  for (const line of result.lines) process.stdout.write(`${line}\n`);
} catch (err) {
  if (err instanceof RunLogError) {
    process.stderr.write(`error: ${err.message}\n`);
    if (err.exitCode === 2) process.stderr.write(`\n${USAGE}\n`);
    process.exitCode = err.exitCode;
  } else {
    process.stderr.write(`error: 予期しないエラー: ${err?.message ?? err}\n`);
    process.exitCode = 1;
  }
}
