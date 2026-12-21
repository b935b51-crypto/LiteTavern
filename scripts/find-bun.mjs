import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * 自動尋找本機 Bun 執行檔（優先 PATH，再檢查 ~/.bun/bin/bun(.exe)）
 */
export function resolveBunBinary() {
  const probe = spawnSync('bun', ['--version'], { stdio: 'ignore', shell: false });
  if (probe.status === 0) {
    return 'bun';
  }

  const exeName = process.platform === 'win32' ? 'bun.exe' : 'bun';
  const fallback = join(homedir(), '.bun', 'bin', exeName);
  if (existsSync(fallback)) {
    return fallback;
  }

  throw new Error(
    '找不到 Bun 執行檔。請先安裝 Bun（https://bun.sh）並確認已加入 PATH 或位於 ~/.bun/bin。',
  );
}
