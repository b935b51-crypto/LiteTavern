import { spawn } from 'node:child_process';
import { resolveBunBinary } from './find-bun.mjs';

const bunBin = resolveBunBinary();
const args = process.argv.slice(2);

const child = spawn(bunBin, ['run', ...args], {
  stdio: 'inherit',
  env: process.env,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
