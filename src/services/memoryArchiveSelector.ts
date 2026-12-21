import { DEFAULT_GROK_BASE_URL, DEFAULT_OPENAI_BASE_URL } from '../db';
import type {
  AppSettings,
  Character,
  DynamicMemoryState,
  EpisodicArchiveEntry,
  Message,
  ProviderType,
  UserPersona,
} from '../types';
import {
  formatGroupMessageForHistory,
  getGroupCastNamesSummary,
} from './groupChatService';
import { extractBalancedJsonObject } from './memoryService';
import {
  buildLowCostGoogleThinkingConfig,
  type GroupMemoryContext,
  resolveMemoryProviderConfig,
} from './memoryUpdater';
import { getActiveMessageText, replaceMacros } from './promptBuilder';
import {
  buildGeminiEndpoint,
  buildVertexEndpoint,
  formatGoogleBlockDiagnostic,
  type GoogleResponsePayload,
} from './providers/googleShared';
import { requestClaudeText } from './providers/claudeProvider';
import {
  normalizeOpenAICompatibleBaseUrl,
  requestOpenAICompatibleText,
} from './providers/openaiCompatibleShared';
import { isOpenAIReasoningModel } from './providers/openaiProvider';
import { transportFetch } from './transport';

export const SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS = 512;
export const DEFAULT_SEMANTIC_SELECTION_TIMEOUT_MS = 4000;
const MAX_CANDIDATE_PREVIEW_CHARS = 80;
const MAX_RECENT_MESSAGE_CHARS = 800;

export interface SelectSemanticArchiveInput {
  settings: AppSettings;
  character?: Character;
  groupContext?: GroupMemoryContext;
  persona: UserPersona;
  memoryState: DynamicMemoryState | null | undefined;
  messages: Message[];
  /** 可覆寫單一對話是否啟用記憶，未提供時預設採用 settings.memory.enabled */
  memoryEnabled?: boolean;
  /** 可覆寫最多挑選張數，未提供時自動以 maxTriggeredArchives - pinnedCount 計算 */
  maxSelectable?: number;
  signal?: AbortSignal;
}

export interface SelectSemanticArchiveResult {
  selectedIds: string[];
  skipped?: boolean;
  aborted?: boolean;
  fallbackReason?: string;
}

function buildSelectorSystemPrompt(maxSelectable: number): string {
  return [
    '你是精準的「角色扮演記憶檢索助理」。',
    '請閱讀「候選關鍵事實與歸檔清單」、「當前場景」與「最近對話」，依據語意關聯（含代稱、隱喻、對外說詞、人物資訊差與上下文暗示，不限字面關鍵字），挑出本輪回覆最需要參考的卡片 id。',
    '【輸出規範】',
    '1. 僅輸出單一合法 JSON：{"selectedIds": ["id1", "id2"]}，禁止任何前言、解釋或額外欄位。',
    `2. 最多挑選 ${maxSelectable} 張，依關聯度由高到低排列，且只能使用候選清單中實際存在的 id。`,
    '3. 若沒有明顯語意關聯，請回傳 {"selectedIds": []}，切勿勉強挑選。',
  ].join('\n');
}

export function buildSemanticSelectorUserPayload({
  character,
  groupContext,
  persona,
  memoryState,
  candidates,
  messages,
}: {
  character?: Character;
  groupContext?: GroupMemoryContext;
  persona: UserPersona;
  memoryState: DynamicMemoryState;
  candidates: EpisodicArchiveEntry[];
  messages: Message[];
}): string {
  const userName = persona.name.trim() || '旅人';
  const charName = groupContext
    ? getGroupCastNamesSummary(groupContext.config, groupContext.characters, true)
    : character?.name.trim() || '角色';

  const sceneParts: string[] = [];
  if (memoryState.currentScene.location.trim()) {
    sceneParts.push(`地點：${memoryState.currentScene.location.trim()}`);
  }
  if (memoryState.currentScene.situation.trim()) {
    sceneParts.push(`情境：${memoryState.currentScene.situation.trim()}`);
  }
  const sceneLine = sceneParts.length > 0 ? sceneParts.join('｜') : '（未指定）';

  const recentTranscript = [...messages]
    .sort((a, b) => a.order - b.order)
    .slice(-2)
    .map((m) => {
      if (groupContext) {
        let formatted = formatGroupMessageForHistory(
          m,
          getActiveMessageText(m),
          groupContext.characters,
          userName,
          charName,
        );
        if (formatted.length > MAX_RECENT_MESSAGE_CHARS) {
          formatted = formatted.slice(-MAX_RECENT_MESSAGE_CHARS);
        }
        return m.role === 'user' ? `${userName}: ${formatted}` : formatted;
      }
      const speaker = m.role === 'user' ? userName : charName;
      let text = replaceMacros(getActiveMessageText(m), charName, userName).trim();
      if (text.length > MAX_RECENT_MESSAGE_CHARS) {
        text = text.slice(-MAX_RECENT_MESSAGE_CHARS);
      }
      return `${speaker}: ${text}`;
    })
    .filter(Boolean)
    .join('\n\n');

  const compactCandidates = candidates.map((entry) => ({
    id: entry.id,
    title: entry.title.trim(),
    keywords: entry.keywords,
    preview: entry.summary.trim().slice(0, MAX_CANDIDATE_PREVIEW_CHARS),
  }));

  return [
    `當前場景：${sceneLine}`,
    '',
    '【最近對話】',
    recentTranscript || '（無）',
    '',
    '【候選卡片清單】',
    JSON.stringify(compactCandidates, null, 2),
  ].join('\n');
}

export function parseSemanticSelectedIds(
  rawText: string,
  validCandidateIds: Set<string>,
  maxSelectable: number,
): string[] {
  let cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const candidate = extractBalancedJsonObject(cleaned);
    if (!candidate) {
      throw new Error('語意挑卡模型未回傳合法 JSON');
    }
    parsed = JSON.parse(candidate);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('語意挑卡 JSON 格式無效');
  }

  const rawIds = (parsed as Record<string, unknown>).selectedIds;
  if (!Array.isArray(rawIds)) {
    throw new Error('語意挑卡 JSON 缺少 selectedIds 陣列');
  }

  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of rawIds) {
    if (result.length >= maxSelectable) break;
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id) || !validCandidateIds.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function buildSemanticGoogleRequestBody(
  model: string,
  systemPrompt: string,
  userPayload: string,
): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    temperature: 0,
    maxOutputTokens: SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS,
  };
  const thinkingConfig = buildLowCostGoogleThinkingConfig(model);
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  return {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPayload }],
      },
    ],
    generationConfig,
  };
}

export function buildSemanticLocalRequestBody(
  model: string,
  systemPrompt: string,
  userPayload: string,
): Record<string, unknown> {
  return {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
    temperature: 0,
    max_tokens: SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS,
    stream: false,
  };
}

async function requestSelectorText({
  settings,
  provider,
  model,
  systemPrompt,
  userPayload,
  signal,
}: {
  settings: AppSettings;
  provider: ProviderType;
  model: string;
  systemPrompt: string;
  userPayload: string;
  signal: AbortSignal;
}): Promise<string> {
  if (provider === 'gemini' || provider === 'vertex') {
    const apiKey =
      provider === 'gemini' ? settings.gemini.apiKey.trim() : settings.vertex.apiKey.trim();
    if (!apiKey) {
      throw new Error('未填寫 API Key');
    }
    const url =
      provider === 'gemini'
        ? buildGeminiEndpoint({ model, stream: false })
        : buildVertexEndpoint({
            projectId: settings.vertex.projectId,
            region: settings.vertex.region,
            model,
            stream: false,
          });

    const res = await transportFetch({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: buildSemanticGoogleRequestBody(model, systemPrompt, userPayload),
      signal,
      stream: false,
    });

    const data = (await res.json()) as GoogleResponsePayload;
    if (data.error?.message) {
      throw new Error(data.error.message);
    }
    const blockDiag = formatGoogleBlockDiagnostic(data);
    if (blockDiag) {
      throw new Error(blockDiag);
    }
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const text = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    if (!text.trim()) {
      throw new Error('語意挑卡模型回傳空白內容');
    }
    return text;
  }

  if (provider === 'openai') {
    const apiKey = settings.openai.apiKey.trim();
    if (!apiKey) {
      throw new Error('未填寫 OpenAI API Key');
    }
    const baseUrl = normalizeOpenAICompatibleBaseUrl(settings.openai.baseUrl, DEFAULT_OPENAI_BASE_URL);
    const isReasoning = isOpenAIReasoningModel(model);
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPayload },
      ],
      max_completion_tokens: SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS,
      stream: false,
    };
    if (!isReasoning) {
      body.temperature = 0;
    } else if (/^(o3|o4|gpt-5|gpt-6)/i.test(model.trim())) {
      body.reasoning_effort = 'low';
    }
    return requestOpenAICompatibleText({
      baseUrl,
      apiKey,
      body,
      signal,
      emptyErrorMessage: 'OpenAI 語意挑卡模型回傳空白內容',
    });
  }

  if (provider === 'grok') {
    const apiKey = settings.grok.apiKey.trim();
    if (!apiKey) {
      throw new Error('未填寫 Grok API Key');
    }
    const baseUrl = normalizeOpenAICompatibleBaseUrl(settings.grok.baseUrl, DEFAULT_GROK_BASE_URL);
    return requestOpenAICompatibleText({
      baseUrl,
      apiKey,
      body: {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPayload },
        ],
        temperature: 0,
        max_tokens: SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS,
        stream: false,
      },
      signal,
      emptyErrorMessage: 'Grok 語意挑卡模型回傳空白內容',
    });
  }

  if (provider === 'claude') {
    return requestClaudeText({
      apiKey: settings.claude.apiKey,
      baseUrl: settings.claude.baseUrl,
      model,
      systemPrompt,
      userPayload,
      maxTokens: SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS,
      temperature: 0,
      signal,
      emptyErrorMessage: 'Claude 語意挑卡模型回傳空白內容',
    });
  }

  const baseUrl = normalizeOpenAICompatibleBaseUrl(settings.local.baseUrl);
  if (!baseUrl) {
    throw new Error('未填寫本地 LLM Base URL');
  }
  return requestOpenAICompatibleText({
    baseUrl,
    apiKey: settings.local.apiKey,
    body: buildSemanticLocalRequestBody(model, systemPrompt, userPayload),
    signal,
    emptyErrorMessage: '本地語意挑卡模型回傳空白內容',
  });
}

/**
 * 方案 B：可選 AI 語意智慧挑卡。
 * - 零卡片 / 未啟用 / 排除 pinned 後無候選或無剩餘名額時立即短路（零網路呼叫）
 * - 連動外部 AbortSignal 與內部逾時計時器（預設 4000ms）
 * - 任何錯誤、逾時或安全攔截皆安全捕捉並回傳 { selectedIds: [], fallbackReason }，絕不阻斷主對話
 */
export async function selectSemanticArchiveIds(
  input: SelectSemanticArchiveInput,
): Promise<SelectSemanticArchiveResult> {
  const memoryEnabled = input.memoryEnabled ?? input.settings.memory.enabled;
  if (!memoryEnabled || !input.settings.memory.semanticArchiveSelectionEnabled) {
    return { selectedIds: [], skipped: true };
  }

  const archive = input.memoryState?.archive ?? [];
  if (archive.length === 0) {
    return { selectedIds: [], skipped: true };
  }

  const maxTotal = Math.max(0, Math.floor(input.settings.memory.maxTriggeredArchives ?? 5));
  const pinnedCount = archive.filter((e) => e.pinned).length;
  const candidates = archive.filter((e) => !e.pinned);
  const remainingSlots =
    input.maxSelectable !== undefined
      ? Math.max(0, Math.floor(input.maxSelectable))
      : Math.max(0, maxTotal - pinnedCount);

  if (candidates.length === 0 || remainingSlots <= 0) {
    return { selectedIds: [], skipped: true };
  }

  if (input.signal?.aborted) {
    return { selectedIds: [], aborted: true, fallbackReason: '已取消語意檢索' };
  }

  const { provider, model } = resolveMemoryProviderConfig(input.settings);
  if (!model) {
    return { selectedIds: [], fallbackReason: '未設定記憶檢索模型' };
  }

  const timeoutMs =
    typeof input.settings.memory.semanticSelectionTimeoutMs === 'number' &&
    Number.isFinite(input.settings.memory.semanticSelectionTimeoutMs) &&
    input.settings.memory.semanticSelectionTimeoutMs > 0
      ? Math.floor(input.settings.memory.semanticSelectionTimeoutMs)
      : DEFAULT_SEMANTIC_SELECTION_TIMEOUT_MS;

  const internalController = new AbortController();
  let timedOut = false;
  let externalAborted = false;

  const abortPromise = new Promise<never>((_, reject) => {
    internalController.signal.addEventListener(
      'abort',
      () => {
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });

  const onExternalAbort = () => {
    externalAborted = true;
    internalController.abort();
  };
  input.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    internalController.abort();
  }, timeoutMs);

  try {
    const systemPrompt = buildSelectorSystemPrompt(remainingSlots);
    const userPayload = buildSemanticSelectorUserPayload({
      character: input.character,
      groupContext: input.groupContext,
      persona: input.persona,
      memoryState: input.memoryState!,
      candidates,
      messages: input.messages,
    });

    const rawText = await Promise.race([
      requestSelectorText({
        settings: input.settings,
        provider,
        model,
        systemPrompt,
        userPayload,
        signal: internalController.signal,
      }),
      abortPromise,
    ]);

    const validIds = new Set(candidates.map((c) => c.id));
    const selectedIds = parseSemanticSelectedIds(rawText, validIds, remainingSlots);
    return { selectedIds };
  } catch (err) {
    if (externalAborted || input.signal?.aborted) {
      return { selectedIds: [], aborted: true, fallbackReason: '已取消語意檢索' };
    }
    if (timedOut) {
      return { selectedIds: [], fallbackReason: `逾時（>${timeoutMs}ms）` };
    }
    const reason = err instanceof Error ? err.message : '語意挑卡失敗';
    return { selectedIds: [], fallbackReason: reason };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onExternalAbort);
  }
}
