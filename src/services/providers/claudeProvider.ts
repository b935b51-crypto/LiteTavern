import { DEFAULT_CLAUDE_BASE_URL } from '../../db';
import type { AppSettings, BuiltPrompt, ClaudeSettings, ModelOption, Preset } from '../../types';
import { readSseStream, transportFetch } from '../transport';
import type { AIProvider, FetchModelsResult, GenerateStreamOptions, TestConnectionResult } from './types';

export const ANTHROPIC_VERSION = '2023-06-01';

export const CLAUDE_REFUSAL_DIAGNOSTIC =
  '輸出階段遭 Claude 攔截 [refusal] — 模型因安全政策拒絕生成本回合回覆，請檢查近期對話、系統提示詞或調整劇情方向後重試。';

/**
 * 自動正規化 Anthropic Base URL：移除結尾斜線與多餘的 `/v1`，避免拼成 `/v1/v1/messages`。
 */
export function normalizeClaudeBaseUrl(baseUrl?: string): string {
  const cleaned = (baseUrl?.trim() || DEFAULT_CLAUDE_BASE_URL)
    .replace(/\/+$/, '')
    .replace(/\/v1$/i, '');
  return cleaned || DEFAULT_CLAUDE_BASE_URL;
}

export function buildClaudeHeaders(apiKey: string): Record<string, string> {
  return {
    'x-api-key': apiKey.trim(),
    'anthropic-version': ANTHROPIC_VERSION,
    'content-type': 'application/json',
  };
}

/**
 * 2026 Claude 採樣參數防呆：
 * Claude 4.7+ / Claude 5+ / Mythos / Fable 系列不允許傳送 temperature 與 top_p。
 */
export function isClaudeSamplingRestrictedModel(model: string): boolean {
  const clean = model.trim();
  if (!clean) return false;
  return (
    /(?:^|[-._ /])4[.-][7-9](?:[-._ /]|$)/i.test(clean) ||
    /(?:claude|opus|sonnet|haiku|fable|mythos)[-_ ](?:[5-9]|1\d)(?:[-._ /]|$)/i.test(clean) ||
    /(?:mythos|fable)/i.test(clean)
  );
}

export interface ClaudeMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * 將 4 區塊 BuiltPrompt 轉為 Anthropic Messages API 結構：
 * - 區域 1 靜態前綴放進 system 陣列並加 cache_control: { type: 'ephemeral' } 啟用原生 Prompt Caching
 * - 區域 2 動態脈絡與區域 4 PHI 妥善併入 messages（不汙染區域 1 快取）
 * - 嚴格交替 user / assistant，首則為 assistant 時自動前置簡短 user 觸發語
 */
export function buildClaudeMessagesFromPrompt(prompt: BuiltPrompt): {
  system?: Array<{
    type: 'text';
    text: string;
    cache_control: { type: 'ephemeral' };
  }>;
  messages: ClaudeMessage[];
} {
  const staticPrefix = prompt.sections.staticPrefix.trim();
  const system = staticPrefix
    ? [
        {
          type: 'text' as const,
          text: staticPrefix,
          cache_control: { type: 'ephemeral' as const },
        },
      ]
    : undefined;

  const messages: ClaudeMessage[] = [];
  const pushTurn = (role: 'user' | 'assistant', text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const last = messages[messages.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n\n${clean}`;
    } else {
      messages.push({ role, content: clean });
    }
  };

  if (prompt.sections.dynamicContext.trim()) {
    pushTurn(
      'user',
      `<dynamic_context>\n${prompt.sections.dynamicContext.trim()}\n</dynamic_context>`,
    );
  }

  for (const item of prompt.sections.history) {
    pushTurn(item.role, item.content);
  }

  // Anthropic Messages API 規定第一則訊息必須為 user
  if (messages.length > 0 && messages[0].role === 'assistant') {
    messages.unshift({ role: 'user', content: '[開始對話]' });
  }

  const phi = prompt.sections.postHistoryInstructions.trim();
  if (phi) {
    pushTurn('user', `<post_history_instructions>\n${phi}\n</post_history_instructions>`);
  }

  if (messages.length === 0) {
    messages.push({ role: 'user', content: '請繼續對話。' });
  }

  return { system, messages };
}

export function buildClaudeRequestBody(
  prompt: BuiltPrompt,
  preset: Preset,
  cfg: Pick<ClaudeSettings, 'model' | 'thinkingMode' | 'thinkingBudget'>,
  options?: { stream?: boolean },
): Record<string, unknown> {
  const model = cfg.model.trim();
  const { system, messages } = buildClaudeMessagesFromPrompt(prompt);
  const stops = preset.stopSequences.map((s) => s.trim()).filter(Boolean);

  let maxTokens = Math.max(64, Math.floor(preset.maxTokens || 4096));
  const thinkingEnabled = cfg.thinkingMode === 'adaptive' || cfg.thinkingMode === 'budget';

  let thinking: Record<string, unknown> | undefined;
  if (cfg.thinkingMode === 'adaptive') {
    thinking = { type: 'adaptive' };
  } else if (cfg.thinkingMode === 'budget') {
    const budgetTokens = Math.max(1024, Math.floor(cfg.thinkingBudget || 4096));
    thinking = { type: 'enabled', budget_tokens: budgetTokens };
    // Anthropic 規定 max_tokens 必須嚴格大於 thinking.budget_tokens
    if (maxTokens <= budgetTokens) {
      maxTokens = budgetTokens + 2048;
    }
  }

  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    messages,
    stream: options?.stream ?? true,
  };

  if (system) {
    body.system = system;
  }

  if (thinking) {
    body.thinking = thinking;
  }

  // Claude 4.7+/5+ 或啟用思考模式時完全省略 temperature 與 top_p；其餘舊版模型僅送 temperature
  if (!thinkingEnabled && !isClaudeSamplingRestrictedModel(model)) {
    body.temperature = Math.min(1, Math.max(0, preset.temperature));
  }

  if (stops.length > 0) {
    body.stop_sequences = stops;
  }

  return body;
}

interface ClaudeStreamPayload {
  type?: string;
  delta?: {
    type?: string;
    text?: string;
    thinking?: string;
    stop_reason?: string | null;
  };
  error?: {
    type?: string;
    message?: string;
  };
  message?: string;
}

export function extractClaudeStreamEvent(rawData: string): {
  text: string;
  thought: string;
  stopReason?: string;
  errorMessage?: string;
} {
  let parsed: ClaudeStreamPayload;
  try {
    parsed = JSON.parse(rawData) as ClaudeStreamPayload;
  } catch {
    return { text: '', thought: '' };
  }

  if (parsed.type === 'error' || parsed.error) {
    const errMsg = parsed.error?.message || parsed.message || 'Claude API 回傳串流錯誤';
    return { text: '', thought: '', errorMessage: errMsg };
  }

  if (parsed.type === 'content_block_delta' && parsed.delta) {
    if (parsed.delta.type === 'text_delta' && typeof parsed.delta.text === 'string') {
      return { text: parsed.delta.text, thought: '' };
    }
    if (parsed.delta.type === 'thinking_delta' && typeof parsed.delta.thinking === 'string') {
      return { text: '', thought: parsed.delta.thinking };
    }
  }

  if (parsed.type === 'message_delta' && typeof parsed.delta?.stop_reason === 'string') {
    return { text: '', thought: '', stopReason: parsed.delta.stop_reason };
  }

  return { text: '', thought: '' };
}

export interface ClaudeNonStreamTextResult {
  text: string;
  stopReason?: string;
  truncated: boolean;
}

export async function requestClaudeTextWithMeta({
  apiKey,
  baseUrl,
  model,
  systemPrompt,
  userPayload,
  maxTokens,
  temperature,
  signal,
  emptyErrorMessage = 'Claude 模型回傳空白內容',
}: {
  apiKey: string;
  baseUrl?: string;
  model: string;
  systemPrompt: string;
  userPayload: string;
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  emptyErrorMessage?: string;
}): Promise<ClaudeNonStreamTextResult> {
  if (!apiKey.trim()) {
    throw new Error('請先於設定中填寫 Claude (Anthropic) API Key');
  }
  const base = normalizeClaudeBaseUrl(baseUrl);
  const body: Record<string, unknown> = {
    model: model.trim(),
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPayload }],
    stream: false,
  };
  if (typeof temperature === 'number' && !isClaudeSamplingRestrictedModel(model)) {
    body.temperature = Math.min(1, Math.max(0, temperature));
  }

  const res = await transportFetch({
    url: `${base}/v1/messages`,
    method: 'POST',
    headers: buildClaudeHeaders(apiKey),
    body,
    signal,
    stream: false,
  });

  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
    stop_reason?: string | null;
    error?: { message?: string };
  };
  if (data.error?.message) {
    throw new Error(data.error.message);
  }
  const stopReason = data.stop_reason?.trim() || undefined;
  if (stopReason === 'refusal') {
    throw new Error(CLAUDE_REFUSAL_DIAGNOSTIC);
  }
  const truncated = stopReason === 'max_tokens';
  const text = (data.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
  if (!text.trim()) {
    if (truncated) {
      return { text: '', stopReason, truncated: true };
    }
    throw new Error(emptyErrorMessage);
  }
  return { text, stopReason, truncated };
}

export async function requestClaudeText(params: {
  apiKey: string;
  baseUrl?: string;
  model: string;
  systemPrompt: string;
  userPayload: string;
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  emptyErrorMessage?: string;
}): Promise<string> {
  const res = await requestClaudeTextWithMeta(params);
  if (!res.text.trim()) {
    throw new Error(params.emptyErrorMessage ?? 'Claude 模型回傳空白內容');
  }
  return res.text;
}

export async function fetchClaudeModels(
  apiKey: string,
  baseUrl = DEFAULT_CLAUDE_BASE_URL,
  signal?: AbortSignal,
): Promise<FetchModelsResult> {
  if (!apiKey.trim()) {
    return { ok: false, models: [], message: '請先填寫 Claude (Anthropic) API Key。' };
  }
  const base = normalizeClaudeBaseUrl(baseUrl);
  try {
    const response = await transportFetch({
      url: `${base}/v1/models`,
      method: 'GET',
      headers: buildClaudeHeaders(apiKey),
      signal,
      stream: false,
    });
    const data = (await response.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
      error?: { message?: string };
    };
    if (data.error?.message) {
      return { ok: false, models: [], message: data.error.message };
    }

    const seen = new Set<string>();
    const models: ModelOption[] = [];
    for (const m of data.data ?? []) {
      const id = m.id?.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push({ id, displayName: m.display_name?.trim() || id });
    }

    return {
      ok: true,
      models,
      message:
        models.length > 0
          ? `已取得 ${models.length} 個 Claude 可用模型。`
          : '已連上 Anthropic API，但模型清單為空，請手動輸入 Model ID。',
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      message: err instanceof Error ? err.message : '無法連線至 Anthropic API',
    };
  }
}

export const claudeProvider: AIProvider = {
  id: 'claude',

  async generateStream({
    settings,
    preset,
    prompt,
    signal,
    onChunk,
    onThoughtChunk,
  }: GenerateStreamOptions) {
    const cfg = settings.claude;
    if (!cfg.apiKey.trim()) {
      throw new Error('請先於設定中填寫 Claude (Anthropic) API Key');
    }
    if (!cfg.model.trim()) {
      throw new Error('請先選擇或輸入 Claude Model ID');
    }

    const base = normalizeClaudeBaseUrl(cfg.baseUrl);
    const body = buildClaudeRequestBody(prompt, preset, cfg, { stream: true });

    const response = await transportFetch({
      url: `${base}/v1/messages`,
      method: 'POST',
      headers: buildClaudeHeaders(cfg.apiKey),
      body,
      signal,
      stream: true,
    });

    let fullText = '';
    let refusalDetected = false;

    await readSseStream(
      response,
      (rawData) => {
        const extracted = extractClaudeStreamEvent(rawData);
        if (extracted.errorMessage) {
          throw new Error(extracted.errorMessage);
        }
        if (extracted.thought && cfg.includeThoughts) {
          onThoughtChunk?.(extracted.thought);
        }
        if (extracted.text) {
          fullText += extracted.text;
          onChunk(extracted.text);
        }
        if (extracted.stopReason === 'refusal') {
          refusalDetected = true;
        }
      },
      signal,
    );

    if (refusalDetected) {
      throw new Error(CLAUDE_REFUSAL_DIAGNOSTIC);
    }

    return fullText;
  },

  async testConnection(settings: AppSettings, signal?: AbortSignal): Promise<TestConnectionResult> {
    const res = await fetchClaudeModels(settings.claude.apiKey, settings.claude.baseUrl, signal);
    return { ok: res.ok, message: res.message };
  },
};
