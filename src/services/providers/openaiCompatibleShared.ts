import type { ModelOption } from '../../types';
import { readSseStream, transportFetch } from '../transport';
import type { FetchModelsResult } from './types';

export function normalizeOpenAICompatibleBaseUrl(baseUrl: string, fallback = ''): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed || fallback.trim().replace(/\/+$/, '');
}

export function buildBearerHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

/**
 * 串流安全的 `<think>...</think>` 分離器：
 * - 自動辨識正文開頭（允許前導空白）的 `<think>...</think>` 思考區塊，即使標籤被切成多個 SSE chunk 也能穩定解析
 * - 將思考內容與正式回覆分離輸出，並去除 `</think>` 後多餘的開頭換行
 */
export class ThinkTagStreamSplitter {
  private state: 'start' | 'in_think' | 'after_think_ws' | 'body' = 'start';
  private buffer = '';

  push(delta: string): { text: string; thought: string } {
    if (!delta) return { text: '', thought: '' };
    let text = '';
    let thought = '';
    this.buffer += delta;

    while (this.buffer.length > 0) {
      if (this.state === 'start') {
        const trimmedStart = this.buffer.trimStart();
        if (!trimmedStart) {
          break;
        }
        const openTag = '<think>';
        if (trimmedStart.startsWith(openTag)) {
          this.buffer = trimmedStart.slice(openTag.length);
          this.state = 'in_think';
          continue;
        }
        if (openTag.startsWith(trimmedStart)) {
          break;
        }
        text += this.buffer;
        this.buffer = '';
        this.state = 'body';
      } else if (this.state === 'in_think') {
        const closeTag = '</think>';
        const closeIdx = this.buffer.indexOf(closeTag);
        if (closeIdx >= 0) {
          thought += this.buffer.slice(0, closeIdx);
          this.buffer = this.buffer.slice(closeIdx + closeTag.length);
          this.state = 'after_think_ws';
          continue;
        }
        const safeEmitLen = Math.max(0, this.buffer.length - (closeTag.length - 1));
        if (safeEmitLen > 0) {
          thought += this.buffer.slice(0, safeEmitLen);
          this.buffer = this.buffer.slice(safeEmitLen);
        }
        break;
      } else if (this.state === 'after_think_ws') {
        const trimmed = this.buffer.replace(/^[\r\n\s]+/, '');
        if (!trimmed) {
          this.buffer = '';
          break;
        }
        this.buffer = trimmed;
        this.state = 'body';
      } else {
        text += this.buffer;
        this.buffer = '';
      }
    }

    return { text, thought };
  }

  flush(): { text: string; thought: string } {
    if (!this.buffer) return { text: '', thought: '' };
    const leftover = this.buffer;
    this.buffer = '';
    if (this.state === 'in_think') {
      return { text: '', thought: leftover };
    }
    if (this.state === 'after_think_ws') {
      return { text: leftover.replace(/^[\r\n\s]+/, ''), thought: '' };
    }
    return { text: leftover, thought: '' };
  }
}

interface OpenAIStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

export function extractOpenAICompatibleStreamDelta(
  rawData: string,
  splitter: ThinkTagStreamSplitter,
): { text: string; thought: string; errorMessage?: string } {
  let parsed: OpenAIStreamChunk;
  try {
    parsed = JSON.parse(rawData) as OpenAIStreamChunk;
  } catch {
    return { text: '', thought: '' };
  }
  if (parsed.error?.message) {
    return { text: '', thought: '', errorMessage: parsed.error.message };
  }

  const delta = parsed.choices?.[0]?.delta;
  if (!delta) return { text: '', thought: '' };

  let thought = '';
  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
    thought += delta.reasoning_content;
  }
  if (typeof delta.reasoning === 'string' && delta.reasoning) {
    thought += delta.reasoning;
  }

  let text = '';
  if (typeof delta.content === 'string' && delta.content.length > 0) {
    const split = splitter.push(delta.content);
    thought += split.thought;
    text += split.text;
  }

  return { text, thought };
}

export async function streamOpenAICompatibleChat({
  baseUrl,
  apiKey,
  body,
  signal,
  onChunk,
  onThoughtChunk,
}: {
  baseUrl: string;
  apiKey?: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  onChunk: (deltaText: string) => void;
  onThoughtChunk?: (deltaThought: string) => void;
}): Promise<string> {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl);
  const response = await transportFetch({
    url: `${normalized}/chat/completions`,
    method: 'POST',
    headers: buildBearerHeaders(apiKey),
    body,
    signal,
    stream: true,
  });

  const splitter = new ThinkTagStreamSplitter();
  let fullText = '';

  await readSseStream(
    response,
    (rawData) => {
      const extracted = extractOpenAICompatibleStreamDelta(rawData, splitter);
      if (extracted.errorMessage) {
        throw new Error(extracted.errorMessage);
      }
      if (extracted.thought) {
        onThoughtChunk?.(extracted.thought);
      }
      if (extracted.text) {
        fullText += extracted.text;
        onChunk(extracted.text);
      }
    },
    signal,
  );

  const tail = splitter.flush();
  if (tail.thought) {
    onThoughtChunk?.(tail.thought);
  }
  if (tail.text) {
    fullText += tail.text;
    onChunk(tail.text);
  }

  return fullText;
}

export interface NonStreamTextResult {
  text: string;
  finishReason?: string;
  truncated: boolean;
}

export async function requestOpenAICompatibleTextWithMeta({
  baseUrl,
  apiKey,
  body,
  signal,
  emptyErrorMessage = '模型回傳空白內容',
}: {
  baseUrl: string;
  apiKey?: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  emptyErrorMessage?: string;
}): Promise<NonStreamTextResult> {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl);
  const res = await transportFetch({
    url: `${normalized}/chat/completions`,
    method: 'POST',
    headers: buildBearerHeaders(apiKey),
    body,
    signal,
    stream: false,
  });

  const data = (await res.json()) as {
    choices?: Array<{
      message?: { content?: string | null };
      finish_reason?: string | null;
    }>;
    error?: { message?: string };
  };
  if (data.error?.message) {
    throw new Error(data.error.message);
  }
  const choice = data.choices?.[0];
  const text = choice?.message?.content ?? '';
  const finishReason = choice?.finish_reason?.trim() || undefined;
  const truncated = finishReason === 'length';
  if (!text.trim()) {
    if (truncated) {
      return { text: '', finishReason, truncated: true };
    }
    throw new Error(emptyErrorMessage);
  }
  return { text, finishReason, truncated };
}

export async function requestOpenAICompatibleText(params: {
  baseUrl: string;
  apiKey?: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  emptyErrorMessage?: string;
}): Promise<string> {
  const res = await requestOpenAICompatibleTextWithMeta(params);
  if (!res.text.trim()) {
    throw new Error(params.emptyErrorMessage ?? '模型回傳空白內容');
  }
  return res.text;
}

export async function fetchOpenAICompatibleModels({
  baseUrl,
  apiKey,
  signal,
  providerLabel,
  requireApiKey = false,
  filterModelId,
}: {
  baseUrl: string;
  apiKey?: string;
  signal?: AbortSignal;
  providerLabel: string;
  requireApiKey?: boolean;
  filterModelId?: (id: string) => boolean;
}): Promise<FetchModelsResult> {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl);
  if (!normalized) {
    return { ok: false, models: [], message: `請先填寫 ${providerLabel} Base URL。` };
  }
  if (requireApiKey && !apiKey?.trim()) {
    return { ok: false, models: [], message: `請先填寫 ${providerLabel} API Key。` };
  }
  try {
    const response = await transportFetch({
      url: `${normalized}/models`,
      method: 'GET',
      headers: buildBearerHeaders(apiKey),
      signal,
      stream: false,
    });
    const data = (await response.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
      models?: Array<{ id?: string; name?: string; displayName?: string }>;
      error?: { message?: string };
    };
    if (data.error?.message) {
      return { ok: false, models: [], message: data.error.message };
    }

    const seen = new Set<string>();
    const models: ModelOption[] = [];

    const pushModel = (rawId?: string, displayName?: string) => {
      const id = rawId?.trim();
      if (!id || seen.has(id)) return;
      if (filterModelId && !filterModelId(id)) return;
      seen.add(id);
      models.push({ id, displayName: displayName?.trim() || id });
    };

    if (Array.isArray(data.data)) {
      for (const m of data.data) {
        pushModel(m.id, m.display_name);
      }
    } else if (Array.isArray(data.models)) {
      for (const m of data.models) {
        pushModel(m.id ?? m.name, m.displayName);
      }
    }

    return {
      ok: true,
      models,
      message:
        models.length > 0
          ? `已取得 ${models.length} 個 ${providerLabel} 可用模型。`
          : `已連上 ${providerLabel}，但模型清單為空，請手動輸入 Model ID。`,
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      message: err instanceof Error ? err.message : `無法連線至 ${providerLabel}`,
    };
  }
}
