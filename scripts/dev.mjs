import { spawn } from 'node:child_process';
import { resolveBunBinary } from './find-bun.mjs';

const bunBin = resolveBunBinary();
const proxyPort = process.env.LITETAVERN_PROXY_PORT || '3847';

const proxyProc = spawn(bunBin, ['run', 'server/index.ts', '--no-open'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: proxyPort },
});

const viteProc = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], {
  stdio: 'inherit',
  env: { ...process.env, LITETAVERN_PROXY_PORT: proxyPort },
});

function shutdown(signal) {
  proxyProc.kill(signal);
  viteProc.kill(signal);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

proxyProc.on('exit', (code) => {
  if (code && code !== 0) {
    viteProc.kill();
    process.exit(code);
  }
});

viteProc.on('exit', (code) => {
  proxyProc.kill();
  process.exit(code ?? 0);
});
