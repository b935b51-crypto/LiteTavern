import { DEFAULT_VERTEX_MODELS } from '../../db';
import type {
  BuiltPrompt,
  GoogleSafetyMode,
  GoogleThinkingLevel,
  GoogleThinkingMode,
  ModelOption,
  Preset,
} from '../../types';
import { readSseStream, transportFetch } from '../transport';
import type { FetchModelsResult } from './types';

const GOOGLE_HARM_CATEGORIES = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT',
  'HARM_CATEGORY_CIVIC_INTEGRITY',
] as const;

const LEVEL_TO_GEMINI25_BUDGET: Record<GoogleThinkingLevel, number> = {
  minimal: 512,
  low: 1024,
  medium: 4096,
  high: 8192,
  xhigh: 16384,
};

export interface GoogleEndpointOptions {
  model: string;
  stream?: boolean;
}

export interface VertexEndpointOptions extends GoogleEndpointOptions {
  projectId?: string;
  region?: string;
}

export interface GoogleRuntimeConfig {
  model: string;
  safetyMode: GoogleSafetyMode;
  thinkingMode: GoogleThinkingMode;
  thinkingLevel: GoogleThinkingLevel;
  thinkingBudget: number | null;
  includeThoughts: boolean;
}

export function isGemini25Model(model: string): boolean {
  return /gemini-2\.5/i.test(model);
}

export function isLegacyNonThinkingGoogleModel(model: string): boolean {
  return /gemini-(?:1(?:\.\d+)?|2\.0)(?:[-._ /]|$)/i.test(model.trim());
}

/**
 * 判斷是否屬於使用等級制 thinkingLevel 的現代 Gemini 模型：
 * 涵蓋 gemini-3* / gemini-4* / gemini-5*+ 以及現代元素代號模型
 * （如 gemini-helium、gemini-hydrogen、gemini-lithium、gemini-carbon、gemini-neon、gemini-argon 等）。
 */
export function isGeminiThinkingLevelModel(model: string): boolean {
  const clean = model.trim();
  if (!clean || isGemini25Model(clean) || isLegacyNonThinkingGoogleModel(clean)) {
    return false;
  }
  return (
    /gemini-(?:[3-9]|\d{2,})(?:[-._ /]|$)/i.test(clean) ||
    /gemini-(?:helium|hydrogen|lithium|beryllium|boron|carbon|nitrogen|oxygen|fluorine|neon|sodium|magnesium|aluminum|silicon|phosphorus|sulfur|chlorine|argon|krypton|xenon)(?:[-._ /]|$)/i.test(
      clean,
    )
  );
}

export function isGemini3Or4Model(model: string): boolean {
  return /gemini-[34]/i.test(model) || isGeminiThinkingLevelModel(model);
}

export function isMinimalThinkingUnsupportedModel(model: string): boolean {
  return /gemini-(3\.8-flash|3\.1-pro|4[-.])/i.test(model.trim());
}

export function buildGeminiEndpoint({ model, stream = true }: GoogleEndpointOptions): string {
  const cleanModel = model.trim();
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:${action}`;
}

/**
 * Vertex AI 端點防呆組裝：
 * 1. projectId 非空且 region === 'global' -> https://aiplatform.googleapis.com/v1/projects/{projectId}/locations/global/publishers/google/models/{model}:...
 * 2. projectId 非空且 region 非 'global' -> https://{region}-aiplatform.googleapis.com/v1/projects/{projectId}/locations/{region}/publishers/google/models/{model}:...
 * 3. projectId 留空（Express Mode）-> https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:...
 */
export function buildVertexEndpoint({
  projectId,
  region,
  model,
  stream = true,
}: VertexEndpointOptions): string {
  const cleanProject = (projectId ?? '').trim();
  const cleanRegion = (region ?? '').trim() || 'global';
  const cleanModel = model.trim();
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';

  if (!cleanProject) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(cleanModel)}:${action}`;
  }

  if (cleanRegion === 'global') {
    return `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(cleanProject)}/locations/global/publishers/google/models/${encodeURIComponent(cleanModel)}:${action}`;
  }

  return `https://${encodeURIComponent(cleanRegion)}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(cleanProject)}/locations/${encodeURIComponent(cleanRegion)}/publishers/google/models/${encodeURIComponent(cleanModel)}:${action}`;
}

export function buildVertexModelsListEndpoint({
  projectId,
  region,
}: {
  projectId?: string;
  region?: string;
}): string {
  const cleanProject = (projectId ?? '').trim();
  const cleanRegion = (region ?? '').trim() || 'global';

  if (!cleanProject) {
    return 'https://aiplatform.googleapis.com/v1/publishers/google/models?pageSize=100';
  }
  if (cleanRegion === 'global') {
    return `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(cleanProject)}/locations/global/publishers/google/models?pageSize=100`;
  }
  return `https://${encodeURIComponent(cleanRegion)}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(cleanProject)}/locations/${encodeURIComponent(cleanRegion)}/publishers/google/models?pageSize=100`;
}

/**
 * 嚴格遵守 2026 Google Thinking API 規範：
 * - thinkingLevel 與 thinkingBudget 絕對互斥，絕不同時送出
 * - thinkingMode === 'default' 時完全不送出 thinkingLevel / thinkingBudget（且未開啟 includeThoughts 時完全省略 thinkingConfig）
 * - thinkingMode === 'auto' 時依模型版本自動映射（gemini-2.5* -> thinkingBudget，其餘 -> thinkingLevel）
 */
export function buildGoogleThinkingConfig(
  config: Pick<
    GoogleRuntimeConfig,
    'model' | 'thinkingMode' | 'thinkingLevel' | 'thinkingBudget' | 'includeThoughts'
  >,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};

  if (config.thinkingMode === 'level') {
    out.thinkingLevel = config.thinkingLevel;
  } else if (config.thinkingMode === 'budget') {
    if (typeof config.thinkingBudget === 'number' && Number.isFinite(config.thinkingBudget)) {
      out.thinkingBudget = Math.max(-1, Math.trunc(config.thinkingBudget));
    }
  } else if (config.thinkingMode === 'auto') {
    if (isGemini25Model(config.model)) {
      out.thinkingBudget = LEVEL_TO_GEMINI25_BUDGET[config.thinkingLevel];
    } else {
      out.thinkingLevel = config.thinkingLevel;
    }
  }

  if (config.includeThoughts) {
    out.includeThoughts = true;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildGoogleRequestBody(
  prompt: BuiltPrompt,
  preset: Preset,
  config: GoogleRuntimeConfig,
): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    temperature: preset.temperature,
    topP: preset.topP,
    maxOutputTokens: preset.maxTokens,
  };

  const stops = preset.stopSequences.map((s) => s.trim()).filter(Boolean);
  if (stops.length > 0) {
    generationConfig.stopSequences = stops;
  }

  const thinkingConfig = buildGoogleThinkingConfig(config);
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const body: Record<string, unknown> = {
    contents: prompt.google.contents,
    generationConfig,
  };

  if (prompt.google.systemInstruction.trim()) {
    body.systemInstruction = {
      parts: [{ text: prompt.google.systemInstruction }],
    };
  }

  if (config.safetyMode === 'off' || config.safetyMode === 'block_none') {
    const threshold = config.safetyMode === 'off' ? 'OFF' : 'BLOCK_NONE';
    body.safetySettings = GOOGLE_HARM_CATEGORIES.map((category) => ({
      category,
      threshold,
    }));
  }

  return body;
}

export interface GoogleSafetyRating {
  category?: string;
  probability?: string;
  blocked?: boolean;
}

export interface GoogleResponsePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
    finishReason?: string;
    finishMessage?: string;
    safetyRatings?: GoogleSafetyRating[];
  }>;
  promptFeedback?: {
    blockReason?: string;
    blockReasonMessage?: string;
    safetyRatings?: GoogleSafetyRating[];
  };
  error?: {
    message?: string;
  };
}

const NORMAL_FINISH_REASONS = new Set(['STOP', 'MAX_TOKENS', 'FINISH_REASON_UNSPECIFIED']);

function formatTriggeredSafetyRatings(ratings?: GoogleSafetyRating[]): string {
  if (!Array.isArray(ratings) || ratings.length === 0) return '';
  const items: string[] = [];
  for (const r of ratings) {
    const isTriggered =
      r.blocked === true ||
      (typeof r.probability === 'string' &&
        r.probability !== '' &&
        r.probability !== 'NEGLIGIBLE' &&
        r.probability !== 'HARM_PROBABILITY_UNSPECIFIED');
    if (!isTriggered) continue;
    const cat = (r.category ?? 'UNKNOWN').replace(/^HARM_CATEGORY_/, '');
    const prob = r.probability ? `:${r.probability}` : '';
    const flag = r.blocked ? '(已攔截)' : '';
    items.push(`${cat}${prob}${flag}`);
  }
  return items.length > 0 ? `（分類：${items.join('、')}）` : '';
}

/**
 * 將 Google（Gemini / Vertex AI）輸入或輸出階段的安全攔截與異常中斷資訊格式化為清楚的繁體中文診斷。
 * 正常結束（STOP / MAX_TOKENS）回傳 null。
 */
export function formatGoogleBlockDiagnostic(payload: GoogleResponsePayload): string | null {
  const promptBlock = payload.promptFeedback?.blockReason?.trim();
  if (promptBlock) {
    const ratingsPart = formatTriggeredSafetyRatings(payload.promptFeedback?.safetyRatings);
    const msgPart = payload.promptFeedback?.blockReasonMessage?.trim()
      ? `（訊息：${payload.promptFeedback.blockReasonMessage.trim()}）`
      : '';
    return `輸入階段遭 Google 攔截 [${promptBlock}]${ratingsPart}${msgPart} — 代表「系統提示詞、角色卡、動態記憶或近期對話歷史」中包含觸發詞，請檢查或微調近期歷史訊息與記憶內容。`;
  }

  const candidate = payload.candidates?.[0];
  const finishReason = candidate?.finishReason?.trim();
  if (finishReason && !NORMAL_FINISH_REASONS.has(finishReason)) {
    const ratingsPart = formatTriggeredSafetyRatings(candidate?.safetyRatings);
    const msgPart = candidate?.finishMessage?.trim()
      ? `（訊息：${candidate.finishMessage.trim()}）`
      : '';
    return `輸出階段遭 Google 攔截 [${finishReason}]${ratingsPart}${msgPart} — 代表 AI 正在生成的回覆內容踩線，可嘗試重骰（Swipe）、提高溫度或引導劇情方向。`;
  }

  return null;
}

/**
 * 將 Google SSE 回傳的思考片段（part.thought === true）、正文與安全過濾診斷嚴格分離。
 */
export function extractGoogleDelta(rawJson: string): {
  text: string;
  thought: string;
  blockDiagnostic?: string;
  errorMessage?: string;
} {
  let parsed: GoogleResponsePayload;
  try {
    parsed = JSON.parse(rawJson) as GoogleResponsePayload;
  } catch {
    return { text: '', thought: '' };
  }

  if (parsed.error?.message) {
    return { text: '', thought: '', errorMessage: parsed.error.message };
  }

  const blockDiagnostic = formatGoogleBlockDiagnostic(parsed) ?? undefined;
  const parts = parsed.candidates?.[0]?.content?.parts ?? [];
  let text = '';
  let thought = '';
  for (const part of parts) {
    if (typeof part.text !== 'string' || !part.text) continue;
    if (part.thought === true) {
      thought += part.text;
    } else {
      text += part.text;
    }
  }
  return { text, thought, blockDiagnostic };
}

export async function streamGoogleGenerate({
  url,
  apiKey,
  body,
  signal,
  onChunk,
  onThoughtChunk,
}: {
  url: string;
  apiKey: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  onChunk: (deltaText: string) => void;
  onThoughtChunk?: (deltaThought: string) => void;
}): Promise<string> {
  if (!apiKey.trim()) {
    throw new Error('請先於設定中填寫 API Key');
  }

  const response = await transportFetch({
    url,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey.trim(),
    },
    body,
    signal,
    stream: true,
  });

  let fullText = '';
  let blockDiagnostic: string | undefined;

  await readSseStream(
    response,
    (data) => {
      const extracted = extractGoogleDelta(data);
      if (extracted.errorMessage) {
        throw new Error(extracted.errorMessage);
      }
      if (extracted.blockDiagnostic) {
        blockDiagnostic = extracted.blockDiagnostic;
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

  // 無論是零輸出被攔截，或已輸出部分正文後中途因非 STOP/MAX_TOKENS 中斷，皆拋出完整診斷
  if (blockDiagnostic) {
    throw new Error(blockDiagnostic);
  }

  return fullText;
}

export async function testGoogleConnection({
  url,
  apiKey,
  signal,
}: {
  url: string;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; message: string }> {
  if (!apiKey.trim()) {
    return { ok: false, message: '請先填寫 API Key。' };
  }
  try {
    const response = await transportFetch({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: {
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      },
      signal,
      stream: false,
    });
    const data = (await response.json().catch(() => ({}))) as GoogleResponsePayload;
    const reply = data.candidates?.[0]?.content?.parts
      ?.filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('')
      .trim();
    return {
      ok: true,
      message: reply ? `連線成功（回應：${reply.slice(0, 40)}）` : '連線成功！',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '連線測試失敗',
    };
  }
}

interface RawGeminiModelsPage {
  models?: Array<{
    name?: string;
    displayName?: string;
    supportedGenerationMethods?: string[];
  }>;
  nextPageToken?: string;
}

export function parseGeminiModelsPage(payload: RawGeminiModelsPage): {
  models: ModelOption[];
  nextPageToken?: string;
} {
  const models: ModelOption[] = [];
  for (const item of payload.models ?? []) {
    if (
      !Array.isArray(item.supportedGenerationMethods) ||
      !item.supportedGenerationMethods.includes('generateContent')
    ) {
      continue;
    }
    const rawName = (item.name ?? '').trim();
    const id = rawName.replace(/^models\//, '');
    if (!id) continue;
    models.push({
      id,
      displayName: item.displayName?.trim() || id,
    });
  }
  return {
    models,
    nextPageToken: payload.nextPageToken?.trim() || undefined,
  };
}

export async function fetchGeminiModels(
  apiKey: string,
  signal?: AbortSignal,
  fetcher: (url: string, headers: Record<string, string>, signal?: AbortSignal) => Promise<unknown> = async (
    url,
    headers,
    sig,
  ) => {
    const res = await transportFetch({ url, method: 'GET', headers, signal: sig, stream: false });
    return res.json();
  },
): Promise<FetchModelsResult> {
  if (!apiKey.trim()) {
    return { ok: false, models: [], message: '請先填寫 Gemini API Key。' };
  }

  const collected = new Map<string, ModelOption>();
  let pageToken: string | undefined;

  try {
    for (let page = 0; page < 20; page += 1) {
      const qs = new URLSearchParams({ pageSize: '100' });
      if (pageToken) qs.set('pageToken', pageToken);
      const url = `https://generativelanguage.googleapis.com/v1beta/models?${qs.toString()}`;
      const payload = (await fetcher(
        url,
        { 'x-goog-api-key': apiKey.trim() },
        signal,
      )) as RawGeminiModelsPage;

      const parsed = parseGeminiModelsPage(payload);
      for (const m of parsed.models) {
        collected.set(m.id, m);
      }

      if (!parsed.nextPageToken || parsed.nextPageToken === pageToken) {
        break;
      }
      pageToken = parsed.nextPageToken;
    }

    const list = Array.from(collected.values());
    return {
      ok: true,
      models: list,
      message: `已取得 ${list.length} 個支援對話生成的 Gemini 模型。`,
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      message: err instanceof Error ? err.message : '抓取 Gemini 模型清單失敗',
    };
  }
}

interface RawVertexModelsResponse {
  publisherModels?: Array<{ name?: string; displayName?: string }>;
  models?: Array<{ name?: string; displayName?: string }>;
}

export function getDefaultVertexModelOptions(customModels: string[] = []): ModelOption[] {
  const seen = new Set<string>();
  const out: ModelOption[] = [];
  for (const id of [...customModels, ...DEFAULT_VERTEX_MODELS]) {
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push({ id: clean, displayName: clean });
  }
  return out;
}

export async function fetchVertexModels(
  {
    apiKey,
    projectId,
    region,
    customModels = [],
  }: {
    apiKey: string;
    projectId?: string;
    region?: string;
    customModels?: string[];
  },
  signal?: AbortSignal,
): Promise<FetchModelsResult> {
  const fallbackModels = getDefaultVertexModelOptions(customModels);
  if (!apiKey.trim()) {
    return {
      ok: false,
      fallbackUsed: true,
      models: fallbackModels,
      message: '尚未填寫 Vertex API Key，已提供常用預設清單，亦可直接手動輸入任意 Model ID。',
    };
  }

  try {
    const url = buildVertexModelsListEndpoint({ projectId, region });
    const res = await transportFetch({
      url,
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey.trim() },
      signal,
      stream: false,
    });
    const payload = (await res.json()) as RawVertexModelsResponse;
    const rawItems = payload.publisherModels ?? payload.models ?? [];
    const seen = new Set<string>();
    const models: ModelOption[] = [];

    for (const item of rawItems) {
      const rawName = (item.name ?? '').trim();
      const id = rawName.replace(/^.*\/models\//, '').replace(/^models\//, '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push({ id, displayName: item.displayName?.trim() || id });
    }

    if (models.length === 0) {
      return {
        ok: false,
        fallbackUsed: true,
        models: fallbackModels,
        message: '此 Vertex API Key 未回傳可用模型清單，已提供常用預設清單，亦可直接手動輸入任意 Model ID。',
      };
    }

    return {
      ok: true,
      models,
      message: `已取得 ${models.length} 個 Vertex AI 模型。`,
    };
  } catch {
    return {
      ok: false,
      fallbackUsed: true,
      models: fallbackModels,
      message: '此 Vertex API Key 不支援自動列出模型，已提供常用預設清單，亦可直接手動輸入任意 Model ID。',
    };
  }
}
