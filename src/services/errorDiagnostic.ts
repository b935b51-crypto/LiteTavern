import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { MessageRole, ProviderType } from '../types';
import { isAndroidNative } from './transport';

export type DiagnosticScope = 'chat' | 'memory';

export interface DiagnosticMessageItem {
  order?: number;
  role: MessageRole;
  content: string;
}

export interface ErrorDiagnosticReport {
  scope: DiagnosticScope;
  timestamp: number;
  provider: ProviderType;
  model: string;
  errorMessage: string;
  params: Record<string, unknown>;
  systemPrompt: string;
  dynamicContext?: string;
  messages: DiagnosticMessageItem[];
  postHistoryInstructions?: string;
  rawResponseExcerpt?: string;
}

export const MAX_RAW_RESPONSE_EXCERPT = 2400;
const RAW_EXCERPT_EDGE_CHARS = 1200;
const MIDDLE_OMIT_MARKER_PATTERN = /\n\.\.\.（中略，共 \d+ 字元）\.\.\.\n/;

const PROVIDER_LABELS: Record<ProviderType, string> = {
  gemini: 'Gemini API',
  vertex: 'Vertex AI',
  openai: 'OpenAI',
  claude: 'Claude (Anthropic)',
  grok: 'Grok (xAI)',
  local: '本地 LLM (OpenAI 相容)',
};

const FORBIDDEN_SECRET_KEY_PATTERN =
  /apiKey|projectId|baseUrl|authorization|secret|password|credential|x-goog-api-key|x-api-key|avatar/i;

const DATA_IMAGE_BASE64_PATTERN = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi;

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 強制剝離圖片 Base64、金鑰、Authorization Header 與傳入的機密字面值，
 * 確保診斷報告精簡且絕不外洩任何機密資訊。
 */
export function sanitizeDiagnosticText(
  text: string,
  secrets: ReadonlyArray<string | undefined | null> = [],
): string {
  if (!text) return '';

  let cleaned = text.replace(DATA_IMAGE_BASE64_PATTERN, '[已省略圖片 Base64]');

  // 遮罩常見金鑰、標頭與設定鍵值
  cleaned = cleaned
    .replace(/((?:x-goog-api-key|x-api-key)\s*[:=]\s*)([^\s"',;}\]]+)/gi, '$1[已遮罩]')
    .replace(/(authorization\s*[:=]\s*bearer\s+)([^\s"',;}\]]+)/gi, '$1[已遮罩]')
    .replace(/(\bBearer\s+)[A-Za-z0-9._~+/-]{12,}/g, '$1[已遮罩]')
    .replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,})/g, '[已遮罩 API Key]')
    .replace(/("(?:apiKey|projectId|baseUrl|authorization)"\s*:\s*")([^"]*)(")/gi, '$1[已遮罩]$3')
    .replace(/(\b(?:apiKey|projectId|baseUrl)\s*[:=]\s*)([^\s"',;}\]]+)/gi, '$1[已遮罩]');

  // 精準替換已知的本機機密字面值（如完整 apiKey / projectId / baseUrl）
  for (const raw of secrets) {
    const token = raw?.trim();
    if (!token || token.length < 4) continue;
    cleaned = cleaned.replace(new RegExp(escapeRegExp(token), 'g'), '[已遮罩]');
  }

  return cleaned;
}

function sanitizeParamsDeep(
  value: unknown,
  secrets: ReadonlyArray<string | undefined | null>,
): unknown {
  if (typeof value === 'string') {
    return sanitizeDiagnosticText(value, secrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeParamsDeep(item, secrets));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_SECRET_KEY_PATTERN.test(k) || v === undefined) {
        continue;
      }
      out[k] = sanitizeParamsDeep(v, secrets);
    }
    return out;
  }
  return value;
}

function truncateExcerpt(text: string, maxLen = MAX_RAW_RESPONSE_EXCERPT): string {
  if (text.length <= maxLen) return text;
  if (MIDDLE_OMIT_MARKER_PATTERN.test(text) && text.length <= maxLen + 64) {
    return text;
  }
  const headLen = Math.min(RAW_EXCERPT_EDGE_CHARS, Math.floor(maxLen / 2));
  const tailLen = Math.min(RAW_EXCERPT_EDGE_CHARS, maxLen - headLen);
  const omitted = Math.max(0, text.length - headLen - tailLen);
  return `${text.slice(0, headLen)}\n...（中略，共 ${omitted} 字元）...\n${text.slice(text.length - tailLen)}`;
}

export function sanitizeErrorDiagnosticReport(
  report: ErrorDiagnosticReport,
  secrets: ReadonlyArray<string | undefined | null> = [],
): ErrorDiagnosticReport {
  const safeParams = sanitizeParamsDeep(report.params ?? {}, secrets) as Record<string, unknown>;
  const safeDynamic = report.dynamicContext
    ? sanitizeDiagnosticText(report.dynamicContext, secrets).trim()
    : '';
  const safePhi = report.postHistoryInstructions
    ? sanitizeDiagnosticText(report.postHistoryInstructions, secrets).trim()
    : '';
  const safeRaw = report.rawResponseExcerpt
    ? truncateExcerpt(sanitizeDiagnosticText(report.rawResponseExcerpt, secrets).trim())
    : '';

  return {
    scope: report.scope,
    timestamp: report.timestamp,
    provider: report.provider,
    model: sanitizeDiagnosticText(report.model, secrets).trim() || '（未設定）',
    errorMessage: sanitizeDiagnosticText(report.errorMessage, secrets).trim() || '未知錯誤',
    params: safeParams,
    systemPrompt: sanitizeDiagnosticText(report.systemPrompt, secrets).trim(),
    dynamicContext: safeDynamic || undefined,
    messages: (report.messages ?? []).map((m) => ({
      order: m.order,
      role: m.role,
      content: sanitizeDiagnosticText(m.content, secrets),
    })),
    postHistoryInstructions: safePhi || undefined,
    rawResponseExcerpt: safeRaw || undefined,
  };
}

function formatLocalTimestamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatParamValue(val: unknown): string {
  if (val === null || val === undefined) return '（未設定）';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  return JSON.stringify(val);
}

/**
 * 輸出人類好讀、無跳脫字元雜訊、嚴格脫敏的繁體中文 Markdown 錯誤診斷報告。
 */
export function formatErrorDiagnosticMarkdown(
  report: ErrorDiagnosticReport,
  secrets: ReadonlyArray<string | undefined | null> = [],
): string {
  const safe = sanitizeErrorDiagnosticReport(report, secrets);
  const scopeLabel = safe.scope === 'chat' ? '主對話生成' : '背景動態記憶更新';

  const lines: string[] = [
    '# LiteTavern 錯誤診斷報告',
    '',
    '## 基本資訊',
    `- **發生時間**：${formatLocalTimestamp(safe.timestamp)}`,
    `- **觸發來源**：${scopeLabel}（\`${safe.scope}\`）`,
    `- **AI 引擎**：${PROVIDER_LABELS[safe.provider]}（\`${safe.provider}\`）`,
    `- **模型 ID**：\`${safe.model}\``,
  ];

  const paramEntries = Object.entries(safe.params);
  if (paramEntries.length > 0) {
    lines.push('- **生成參數（非機密）**：');
    for (const [k, v] of paramEntries) {
      lines.push(`  - \`${k}\`：${formatParamValue(v)}`);
    }
  }

  lines.push('', '## 錯誤與攔截訊息', safe.errorMessage);

  lines.push('', '## 系統提示詞', safe.systemPrompt || '（無）');

  if (safe.dynamicContext) {
    lines.push('', '## 動態脈絡 / 前次記憶狀態');
    if (safe.scope === 'memory' && safe.dynamicContext.startsWith('{')) {
      lines.push('```json', safe.dynamicContext, '```');
    } else {
      lines.push(safe.dynamicContext);
    }
  }

  lines.push('', `## 本次實際送出的對話片段（共 ${safe.messages.length} 則）`);
  if (safe.messages.length === 0) {
    lines.push('（本次請求未附帶對話訊息）');
  } else {
    safe.messages.forEach((m, idx) => {
      const orderTag = typeof m.order === 'number' ? `#${m.order}` : `#${idx}`;
      lines.push('', `### ${orderTag} [${m.role}]`, m.content || '（空白訊息）');
    });
  }

  if (safe.postHistoryInstructions) {
    lines.push('', '## Post-History Instructions', safe.postHistoryInstructions);
  }

  if (safe.rawResponseExcerpt) {
    lines.push('', '## 原始回應節錄', '```text', safe.rawResponseExcerpt, '```');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function makeDiagnosticFilename(scope: DiagnosticScope, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `LiteTavern-diag-${scope}-${stamp}.md`;
}

export async function copyDiagnosticToClipboard(markdown: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(markdown);
      return true;
    } catch {
      // 降級改用暫存 textarea 複製
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = markdown;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      const ok = document.execCommand('copy');
      return ok;
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }

  return false;
}

/**
 * 跨平台匯出診斷 .md 檔案：
 * - Android 原生：透過 Capacitor Filesystem + Share 分享，失敗時降級複製到剪貼簿
 * - 桌機瀏覽器：觸發 UTF-8 Markdown Blob 下載
 */
export async function exportDiagnosticMarkdownFile(
  report: ErrorDiagnosticReport,
  filename = makeDiagnosticFilename(report.scope),
): Promise<string> {
  const markdown = formatErrorDiagnosticMarkdown(report);

  if (isAndroidNative()) {
    try {
      const written = await Filesystem.writeFile({
        path: filename,
        data: markdown,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: '匯出 LiteTavern 錯誤診斷報告',
        text: 'LiteTavern 精簡錯誤診斷報告（不含 API 金鑰與圖片資料）',
        url: written.uri,
        dialogTitle: '儲存或分享錯誤診斷報告',
      });
      return `已透過系統分享匯出 ${filename}`;
    } catch {
      await copyDiagnosticToClipboard(markdown);
      return '無法直接開啟系統分享，已將診斷報告複製至剪貼簿。';
    }
  }

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return `已下載診斷報告 ${filename}`;
}
