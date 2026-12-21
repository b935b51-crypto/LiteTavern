import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const ANDROID_DIR = join(ROOT, 'android');
const OUT_DIR = join(ROOT, 'dist-bin');

const DEFAULT_JAVA_HOME = 'D:\\GeminiData\\jdk-21';
const DEFAULT_ANDROID_SDK = 'D:\\GeminiData\\android-sdk';
const DEFAULT_GRADLE_HOME = 'D:\\GeminiData\\gradle-home';

function resolveJavaHome() {
  const candidates = [process.env.JAVA_HOME, DEFAULT_JAVA_HOME].filter(Boolean);
  const javaExe = process.platform === 'win32' ? 'java.exe' : 'java';
  for (const dir of candidates) {
    if (existsSync(join(dir, 'bin', javaExe))) {
      return dir;
    }
  }
  throw new Error(
    `找不到 JDK 21（已檢查 JAVA_HOME 與 ${DEFAULT_JAVA_HOME}）。請先安裝 Portable JDK 21 至 ${DEFAULT_JAVA_HOME}。`,
  );
}

function resolveAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    DEFAULT_ANDROID_SDK,
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(dir)) {
      return dir;
    }
  }
  throw new Error(
    `找不到 Android SDK（已檢查 ANDROID_HOME 與 ${DEFAULT_ANDROID_SDK}）。請先安裝 Android SDK 至 ${DEFAULT_ANDROID_SDK}。`,
  );
}

const javaHome = resolveJavaHome();
const androidSdk = resolveAndroidSdk();
const gradleUserHome = process.env.GRADLE_USER_HOME || DEFAULT_GRADLE_HOME;

mkdirSync(gradleUserHome, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

// 確保 android/local.properties 指向正確的 SDK 路徑（使用正斜線避免跳脫問題）
const localPropsPath = join(ANDROID_DIR, 'local.properties');
if (!existsSync(localPropsPath)) {
  writeFileSync(localPropsPath, `sdk.dir=${androidSdk.replace(/\\/g, '/')}\n`, 'utf-8');
}

const pathSep = process.platform === 'win32' ? ';' : ':';
const childEnv = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: androidSdk,
  ANDROID_SDK_ROOT: androidSdk,
  GRADLE_USER_HOME: gradleUserHome,
  PATH: `${join(javaHome, 'bin')}${pathSep}${join(androidSdk, 'platform-tools')}${pathSep}${process.env.PATH ?? ''}`,
};

console.log('[build:apk] 使用環境配置：');
console.log(`  JAVA_HOME        = ${javaHome}`);
console.log(`  ANDROID_HOME     = ${androidSdk}`);
console.log(`  GRADLE_USER_HOME = ${gradleUserHome}`);

console.log('\n[build:apk] 1/4 建置前端靜態資源 (vite build)...');
execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'], {
  stdio: 'inherit',
  cwd: ROOT,
  env: childEnv,
});

console.log('\n[build:apk] 2/4 同步 Capacitor Android 專案 (cap sync android)...');
execFileSync(
  process.execPath,
  [join(ROOT, 'node_modules/@capacitor/cli/bin/capacitor'), 'sync', 'android'],
  {
    stdio: 'inherit',
    cwd: ROOT,
    env: childEnv,
  },
);

console.log('\n[build:apk] 3/4 執行 Gradle 編譯 Debug APK (assembleDebug)...');
const isWin = process.platform === 'win32';
const gradlewCmd = isWin ? 'cmd.exe' : './gradlew';
const gradlewArgs = isWin ? ['/c', 'gradlew.bat', 'assembleDebug'] : ['assembleDebug'];

const gradleResult = spawnSync(gradlewCmd, gradlewArgs, {
  stdio: 'inherit',
  cwd: ANDROID_DIR,
  env: childEnv,
});

if (gradleResult.status !== 0) {
  process.exit(gradleResult.status ?? 1);
}

const sourceApk = join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
if (!existsSync(sourceApk)) {
  throw new Error(`Gradle 編譯完成但找不到輸出檔案：${sourceApk}`);
}

const targetApk = join(OUT_DIR, 'LiteTavern-debug.apk');
console.log(`\n[build:apk] 4/4 複製 APK -> ${relative(ROOT, targetApk)} ...`);
copyFileSync(sourceApk, targetApk);

const sizeMb = (statSync(targetApk).size / (1024 * 1024)).toFixed(2);
console.log(`[build:apk] 打包完成！輸出路徑：${targetApk}（${sizeMb} MB）`);
