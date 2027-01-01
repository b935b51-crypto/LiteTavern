import { DEFAULT_GROK_BASE_URL, DEFAULT_OPENAI_BASE_URL } from '../db';
import type {
  AppSettings,
  Character,
  DynamicMemoryState,
  GroupChatConfig,
  Message,
  ProviderType,
  UserPersona,
} from '../types';
import {
  type DiagnosticMessageItem,
  type ErrorDiagnosticReport,
  sanitizeErrorDiagnosticReport,
} from './errorDiagnostic';
import {
  formatGroupMessageForHistory,
  getGroupCastNamesSummary,
  GROUP_MEMBER_ROLE_LABELS,
  GROUP_PRESET_MODE_LABELS,
  resolveGroupMembers,
} from './groupChatService';
import {
  cloneMemoryState,
  createEmptyMemoryState,
  extractAndParseMemoryUpdate,
  mergeWithLockedEntries,
  resolveEffectivePrompt,
} from './memoryService';
import { getActiveMessageText, replaceMacros } from './promptBuilder';
import {
  buildGeminiEndpoint,
  buildVertexEndpoint,
  formatGoogleBlockDiagnostic,
  type GoogleResponsePayload,
  isGeminiThinkingLevelModel,
  isLegacyNonThinkingGoogleModel,
} from './providers/googleShared';
import { requestClaudeTextWithMeta } from './providers/claudeProvider';
import {
  normalizeOpenAICompatibleBaseUrl,
  requestOpenAICompatibleTextWithMeta,
} from './providers/openaiCompatibleShared';
import { isOpenAIReasoningModel } from './providers/openaiProvider';
import { isAndroidNative, TransportError, transportFetch } from './transport';

export interface GroupMemoryContext {
  config: GroupChatConfig;
  characters: Character[];
}

export interface RunMemoryUpdateInput {
  settings: AppSettings;
  character?: Character;
  groupContext?: GroupMemoryContext;
  persona: UserPersona;
  previousState: DynamicMemoryState | null;
  incrementalMessages: Message[];
  signal?: AbortSignal;
}

export const MEMORY_MAX_TOKENS_TRUNCATED_ERROR =
  '記憶模型輸出達到 Token 上限被截斷 [MAX_TOKENS]，導致 JSON 不完整。建議於「記憶提示詞管理」恢復最新版預設提示詞以啟用增量更新（archiveUpserts），或切換思考開銷較低的記憶模型。';

export const DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT = `你是專業的「角色扮演動態狀態與長期記憶管理員」。
你的唯一任務是閱讀「既有動態記憶 JSON」與「最新一段對話增量」，輸出更新後的合法 JSON（嚴格符合下方結構，所有內容使用台灣繁體中文）。

【絕對輸出規範】
1. 僅輸出單一合法 JSON 物件，禁止任何前言、後記或解釋文字。
2. 結構必須嚴格包含以下 6 個頂層鍵：
{
  "currentScene": { "time": "", "location": "", "situation": "" },
  "characters": [
    {
      "name": "角色名稱",
      "relationshipToUser": "對使用者的當前關係階段與態度",
      "personalityEvolution": "性格與心境演變現況",
      "currentEmotionalState": "當下即時情緒",
      "knownFactsAboutUser": "對使用者的核心認知（極簡一句話）"
    }
  ],
  "activeArcs": [
    { "id": "短ID", "title": "進行中的目標/未解衝突/約定/伏筆", "status": "最新進度（以極簡一句話保留核心理由或條件）" }
  ],
  "resolvedMilestones": [
    { "id": "短ID", "summary": "極簡最終結果（禁止感性過程與台詞）", "impact": "對關係/性格/世界現況的持久影響（1句話）" }
  ],
  "archiveUpserts": [
    { "id": "短ID", "title": "關鍵事實或歸檔標題", "keywords": ["口語詞1", "同義詞2", "簡稱3", "關聯詞4", "關聯詞5"], "summary": "精簡硬性事實摘要（聚焦對外說詞、資訊差與約定條件）" }
  ],
  "archiveDeletes": []
}

【不可記錄 vs 必須精準記錄（防鬼打牆且防吃書）】
1. 繼續禁止記錄（防鬼打牆）：
   - 嚴禁記錄爭執過程與台詞原話、臉紅心跳等情感動作、瑣碎感官或氣氛描寫，避免後續 AI 反覆重演。
2. 必須精準記錄（防出戲吃書）：
   - 對外說詞與藉口（Alibi）：向誰說了什麼具體理由（例如：「向家人報備在同事家趕企劃」，絕不可模糊寫成「獲准留宿」導致後續腦補成「去朋友家」）。
   - 人物資訊差與秘密（Knowledge Gap）：明確寫出誰知情、誰不知情（例如：「家人不知兩人已正式交往」）。
   - 具體時間地點約定、重要條件與禁忌喜好。

【覆蓋、狀態遷移與第三層增量歸檔規則】
1. 覆蓋式更新：currentScene 與 characters 的情緒/情境必須即時覆寫為最新現況，絕不可殘留已結束場景或早已消退的舊情緒。
2. 進行中事件與里程碑：
   - activeArcs 建議上限 6 條；每條須以極簡一句話保留核心理由或條件，不丟失前提。一旦事件已經解決、達成約定或被放下，必須立即從 activeArcs 移除！
   - 僅將真正影響後續劇情或角色成長的重大轉折濃縮為 1 條 resolvedMilestones（僅寫極簡結果與持久影響）。
   - 若 resolvedMilestones 超過 10 條，將較早期且不再直接影響當下的舊條目降級轉寫為事實卡放入 archiveUpserts。
3. 第三層「關鍵事實與歸檔庫」增量更新規範（archiveUpserts / archiveDeletes）：
   - 嚴禁重抄未變動的既有 archive 卡片！系統會自動保留所有既有歸檔卡片。
   - archiveUpserts：只放入本次對話中「新建立」或「需要修改更新」的 0～2 張事實卡（修改舊卡時必須沿用原本的 id）；若無新增或變動則輸出空陣列 []。
   - archiveDeletes：僅在某張舊卡徹底作廢且無須保留時列出其 id，平常留空 []。
   - 不必等 resolvedMilestones 滿 10 條！每當對話出現或更新上述硬性事實、對外藉口、人物資訊差、秘密或重要約定條件時，立即透過 archiveUpserts 建立新卡或依原 id 覆寫更新既有卡片。
   - 每張卡片的 summary 須維持精簡（聚焦硬性事實、對外說詞、資訊差與約定條件，避免冗長流水帳），並自動附上 5～8 個口語與同義 keywords（涵蓋正式稱呼、簡稱、口語講法與關聯場景詞，例如：["家人", "姊姊", "報備", "借住", "留宿", "週末", "回家"]）。
   - 若某項既定事實、藉口或約定在後續劇情中改變，必須沿用原 id 放入 archiveUpserts 覆寫更新，嚴禁產生兩張互相矛盾的新舊卡片。
4. 穩定不捏造：若最新對話僅為日常寒暄且無重大變化，保持既有條目穩定（僅更新必要的即時情境或情緒，archiveUpserts 與 archiveDeletes 皆回傳 []），切勿無中生有。
5. 保留既有條目 id 與 locked 欄位（若有標記 locked: true 的條目，絕對保持原樣不得修改或刪除）。`;

function getProviderConfiguredModel(settings: AppSettings, provider: ProviderType): string {
  switch (provider) {
    case 'gemini':
      return settings.gemini.model;
    case 'vertex':
      return settings.vertex.model;
    case 'openai':
      return settings.openai.model;
    case 'claude':
      return settings.claude.model;
    case 'grok':
      return settings.grok.model;
    case 'local':
      return settings.local.model;
  }
}

export function resolveMemoryProviderConfig(settings: AppSettings): {
  provider: ProviderType;
  model: string;
} {
  if (settings.memory.modelMode === 'custom') {
    const provider =
      settings.memory.customProvider === 'local' && isAndroidNative()
        ? 'gemini'
        : settings.memory.customProvider;
    const fallbackModel = getProviderConfiguredModel(settings, provider);
    return {
      provider,
      model: settings.memory.customModel.trim() || fallbackModel.trim(),
    };
  }

  const provider =
    settings.activeProvider === 'local' && isAndroidNative()
      ? 'gemini'
      : settings.activeProvider;
  const model = getProviderConfiguredModel(settings, provider).trim();
  return { provider, model };
}

function buildUpdaterUserPayload({
  character,
  groupContext,
  persona,
  previousState,
  incrementalMessages,
}: Pick<
  RunMemoryUpdateInput,
  'character' | 'groupContext' | 'persona' | 'previousState' | 'incrementalMessages'
>): string {
  const userName = persona.name.trim() || '旅人';
  const charName = groupContext
    ? getGroupCastNamesSummary(groupContext.config, groupContext.characters, true)
    : character?.name.trim() || '角色';
  const baseState = previousState ?? createEmptyMemoryState();

  const sorted = [...incrementalMessages].sort((a, b) => a.order - b.order);
  const transcript = sorted
    .map((m) => {
      if (groupContext) {
        const formatted = formatGroupMessageForHistory(
          m,
          getActiveMessageText(m),
          groupContext.characters,
          userName,
          charName,
        );
        if (!formatted) return '';
        if (m.role === 'user') {
          return `[#${m.order}] ${userName}: ${formatted}`;
        }
        return `[#${m.order}] ${formatted}`;
      }
      const speaker = m.role === 'user' ? userName : charName;
      const text = replaceMacros(getActiveMessageText(m), charName, userName).trim();
      return `[#${m.order}] ${speaker}: ${text}`;
    })
    .filter(Boolean)
    .join('\n\n');

  const headerLines: string[] = [];
  if (groupContext) {
    const members = resolveGroupMembers(groupContext.config, groupContext.characters);
    const rosterLines = members.map((item) => {
      const roleLabel = GROUP_MEMBER_ROLE_LABELS[item.config.castRole];
      const mutedTag = item.config.muted ? '（暫離場）' : '';
      return `- ${item.displayName}【${roleLabel}】${mutedTag}`;
    });
    headerLines.push(
      `對話模式：群組劇場（${GROUP_PRESET_MODE_LABELS[groupContext.config.presetMode]}）`,
      `使用者名稱：${userName}`,
      '群組成員與定位：',
      ...rosterLines,
    );
    if (groupContext.config.relationshipNote.trim()) {
      headerLines.push(`群組初始關係：${groupContext.config.relationshipNote.trim()}`);
    }
    headerLines.push(
      '【群組記憶補充要求】請在 characters 陣列中為群組內所有登場成員各自維護一筆狀態，並在每個角色物件額外維護 "relationshipsWithOthers" 欄位（精簡記錄該角色對其他同組角色的默契、吃醋、防備或關係變化）；同時持續維護關鍵事實卡（對外藉口、人物資訊差與秘密）。',
    );
  } else {
    headerLines.push(`主要角色：${charName}`, `使用者名稱：${userName}`);
  }

  return [
    ...headerLines,
    '',
    '【上一份有效動態記憶 JSON】',
    JSON.stringify(baseState, null, 2),
    '',
    '【最新對話增量】',
    transcript || '（無新增對話）',
    '',
    '請根據以上增量，嚴格依系統提示詞指定的 JSON 格式輸出更新結果：',
  ].join('\n');
}

export const MEMORY_UPDATER_MAX_OUTPUT_TOKENS = 32768;
export const MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS = 16384;
export const MEMORY_UPDATER_LOCAL_MAX_OUTPUT_TOKENS = 8192;

/**
 * 背景記憶更新器最低思考開銷策略：
 * - Gemini 2.5 Flash：維持 thinkingBudget: 0
 * - Gemini 2.5 Pro：維持 thinkingBudget: 128（2.5-pro 不支援 0）
 * - Gemini 2.0 / 1.*（舊版非思考模型）：完全省略 thinkingConfig
 * - Gemini 3* / 4* / 5*+ 與元素代號模型（如 gemini-helium / hydrogen / lithium / carbon / neon / argon）：
 *   一律使用安全低思考 thinkingLevel: 'low', includeThoughts: false，避免退回高耗能 default 吃光輸出額度
 */
export function buildLowCostGoogleThinkingConfig(
  model: string,
): Record<string, unknown> | undefined {
  const clean = model.trim();
  if (/gemini-2\.5-flash/i.test(clean)) {
    return { thinkingBudget: 0, includeThoughts: false };
  }
  if (/gemini-2\.5-pro/i.test(clean)) {
    return { thinkingBudget: 128, includeThoughts: false };
  }
  if (isLegacyNonThinkingGoogleModel(clean)) {
    return undefined;
  }
  if (isGeminiThinkingLevelModel(clean)) {
    return { thinkingLevel: 'low', includeThoughts: false };
  }
  return undefined;
}

export function buildMemoryGoogleRequestBody(
  model: string,
  userPayload: string,
  customSystemPrompt?: string,
  options?: { omitThinkingConfig?: boolean },
): Record<string, unknown> {
  const systemPrompt = resolveEffectivePrompt(
    customSystemPrompt,
    DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
  );
  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
    maxOutputTokens: MEMORY_UPDATER_MAX_OUTPUT_TOKENS,
  };
  if (!options?.omitThinkingConfig) {
    const thinkingConfig = buildLowCostGoogleThinkingConfig(model);
    if (thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }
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

export function buildMemoryLocalRequestBody(
  model: string,
  userPayload: string,
  customSystemPrompt?: string,
): Record<string, unknown> {
  const systemPrompt = resolveEffectivePrompt(
    customSystemPrompt,
    DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
  );
  return {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
    temperature: 0.2,
    max_tokens: MEMORY_UPDATER_LOCAL_MAX_OUTPUT_TOKENS,
    stream: false,
  };
}

function isThinkingConfigUnsupported400Error(err: unknown): boolean {
  const is400 =
    (err instanceof TransportError && err.status === 400) ||
    (err instanceof Error && /\b400\b/.test(err.message));
  if (!is400) return false;
  const combined =
    err instanceof TransportError
      ? `${err.message}\n${err.rawBody}`
      : err instanceof Error
        ? err.message
        : String(err);
  return /thinking(?:Config|Level|Budget)?/i.test(combined);
}

interface UpdaterRawResult {
  text: string;
  truncated: boolean;
  finishReason?: string;
}

async function requestUpdaterText({
  settings,
  provider,
  model,
  userPayload,
  signal,
}: {
  settings: AppSettings;
  provider: ProviderType;
  model: string;
  userPayload: string;
  signal?: AbortSignal;
}): Promise<UpdaterRawResult> {
  if (!model) {
    throw new Error('記憶更新模型 ID 未設定');
  }

  if (provider === 'gemini' || provider === 'vertex') {
    const apiKey = provider === 'gemini' ? settings.gemini.apiKey.trim() : settings.vertex.apiKey.trim();
    if (!apiKey) {
      throw new Error(`請先於設定中填寫 ${provider === 'gemini' ? 'Gemini' : 'Vertex AI'} API Key`);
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

    const headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    };

    const body = buildMemoryGoogleRequestBody(
      model,
      userPayload,
      settings.memory.updaterSystemPrompt,
    );
    const hasThinkingConfig = Boolean(
      (body.generationConfig as Record<string, unknown> | undefined)?.thinkingConfig,
    );

    let res: Response;
    try {
      res = await transportFetch({
        url,
        method: 'POST',
        headers,
        body,
        signal,
        stream: false,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (hasThinkingConfig && isThinkingConfigUnsupported400Error(err)) {
        const retryBody = buildMemoryGoogleRequestBody(
          model,
          userPayload,
          settings.memory.updaterSystemPrompt,
          { omitThinkingConfig: true },
        );
        res = await transportFetch({
          url,
          method: 'POST',
          headers,
          body: retryBody,
          signal,
          stream: false,
        });
      } else {
        throw err;
      }
    }

    const data = (await res.json()) as GoogleResponsePayload;
    if (data.error?.message) {
      throw new Error(data.error.message);
    }
    const blockDiag = formatGoogleBlockDiagnostic(data);
    if (blockDiag) {
      throw new Error(blockDiag);
    }
    const candidate = data.candidates?.[0];
    const finishReason = candidate?.finishReason?.trim() || undefined;
    const truncated = finishReason === 'MAX_TOKENS';
    const parts = candidate?.content?.parts ?? [];
    const text = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    if (!text.trim()) {
      if (truncated) {
        return { text: '', truncated: true, finishReason };
      }
      throw new Error('記憶更新模型回傳空白內容');
    }
    return { text, truncated, finishReason };
  }

  if (provider === 'openai') {
    const apiKey = settings.openai.apiKey.trim();
    if (!apiKey) {
      throw new Error('請先於設定中填寫 OpenAI API Key');
    }
    const baseUrl = normalizeOpenAICompatibleBaseUrl(settings.openai.baseUrl, DEFAULT_OPENAI_BASE_URL);
    const systemPrompt = resolveEffectivePrompt(
      settings.memory.updaterSystemPrompt,
      DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
    );
    const isReasoning = isOpenAIReasoningModel(model);
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPayload },
      ],
      max_completion_tokens: MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS,
      stream: false,
    };
    if (!isReasoning) {
      body.temperature = 0.2;
    } else if (/^(o3|o4|gpt-5|gpt-6)/i.test(model.trim())) {
      body.reasoning_effort = 'low';
    }
    return requestOpenAICompatibleTextWithMeta({
      baseUrl,
      apiKey,
      body,
      signal,
      emptyErrorMessage: 'OpenAI 記憶更新模型回傳空白內容',
    });
  }

  if (provider === 'grok') {
    const apiKey = settings.grok.apiKey.trim();
    if (!apiKey) {
      throw new Error('請先於設定中填寫 Grok (xAI) API Key');
    }
    const baseUrl = normalizeOpenAICompatibleBaseUrl(settings.grok.baseUrl, DEFAULT_GROK_BASE_URL);
    const systemPrompt = resolveEffectivePrompt(
      settings.memory.updaterSystemPrompt,
      DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
    );
    return requestOpenAICompatibleTextWithMeta({
      baseUrl,
      apiKey,
      body: {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPayload },
        ],
        temperature: 0.2,
        max_tokens: MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS,
        stream: false,
      },
      signal,
      emptyErrorMessage: 'Grok 記憶更新模型回傳空白內容',
    });
  }

  if (provider === 'claude') {
    const systemPrompt = resolveEffectivePrompt(
      settings.memory.updaterSystemPrompt,
      DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
    );
    const claudeRes = await requestClaudeTextWithMeta({
      apiKey: settings.claude.apiKey,
      baseUrl: settings.claude.baseUrl,
      model,
      systemPrompt,
      userPayload,
      maxTokens: MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS,
      temperature: 0.2,
      signal,
      emptyErrorMessage: 'Claude 記憶更新模型回傳空白內容',
    });
    return {
      text: claudeRes.text,
      truncated: claudeRes.truncated,
      finishReason: claudeRes.stopReason,
    };
  }

  // Local OpenAI-Compatible（單一 system + 低溫度 + 不送 reasoning_effort）
  const baseUrl = normalizeOpenAICompatibleBaseUrl(settings.local.baseUrl);
  if (!baseUrl) {
    throw new Error('請先填寫本地 LLM Base URL');
  }
  return requestOpenAICompatibleTextWithMeta({
    baseUrl,
    apiKey: settings.local.apiKey,
    body: buildMemoryLocalRequestBody(model, userPayload, settings.memory.updaterSystemPrompt),
    signal,
    emptyErrorMessage: '本地記憶更新模型回傳空白內容',
  });
}

export class MemoryUpdateError extends Error {
  readonly diagnostic: ErrorDiagnosticReport;

  constructor(message: string, diagnostic: ErrorDiagnosticReport) {
    super(message);
    this.name = 'MemoryUpdateError';
    this.diagnostic = diagnostic;
  }
}

/**
 * 執行一次背景差分記憶提取，並強制套用硬性鎖定保護（mergeWithLockedEntries）。
 * 同時支援新版 archiveUpserts/archiveDeletes 增量合併與舊版全量 archive 向下相容。
 * 若過程失敗、因 Token 上限截斷或遭安全過濾攔截，自動拋出附帶精簡脫敏診斷資訊的 MemoryUpdateError。
 */
export async function runBackgroundMemoryUpdate(
  input: RunMemoryUpdateInput,
): Promise<DynamicMemoryState> {
  const { provider, model } = resolveMemoryProviderConfig(input.settings);
  const userName = input.persona.name.trim() || '旅人';
  const charName = input.groupContext
    ? getGroupCastNamesSummary(input.groupContext.config, input.groupContext.characters, true)
    : input.character?.name.trim() || '角色';
  const baseState = input.previousState
    ? cloneMemoryState(input.previousState)
    : createEmptyMemoryState();
  const updaterSystemPrompt = resolveEffectivePrompt(
    input.settings.memory.updaterSystemPrompt,
    DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
  );
  const sortedIncremental = [...input.incrementalMessages].sort((a, b) => a.order - b.order);
  const anchorOrder =
    sortedIncremental.length > 0 ? sortedIncremental[sortedIncremental.length - 1].order : 0;
  const sentMessages: DiagnosticMessageItem[] = sortedIncremental.map((m) => ({
    order: m.order,
    role: m.role,
    content: input.groupContext
      ? formatGroupMessageForHistory(
          m,
          getActiveMessageText(m),
          input.groupContext.characters,
          userName,
          charName,
        )
      : replaceMacros(getActiveMessageText(m), charName, userName).trim(),
  }));
  const userPayload = buildUpdaterUserPayload(input);

  let rawText: string | undefined;
  try {
    const result = await requestUpdaterText({
      settings: input.settings,
      provider,
      model,
      userPayload,
      signal: input.signal,
    });
    rawText = result.text;

    if (!rawText.trim() && result.truncated) {
      throw new Error(MEMORY_MAX_TOKENS_TRUNCATED_ERROR);
    }

    let parsed;
    try {
      parsed = extractAndParseMemoryUpdate(rawText, { defaultCreatedAtOrder: anchorOrder });
    } catch (parseErr) {
      if (result.truncated) {
        throw new Error(MEMORY_MAX_TOKENS_TRUNCATED_ERROR);
      }
      throw parseErr;
    }

    return mergeWithLockedEntries(baseState, parsed, { defaultCreatedAtOrder: anchorOrder });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : '記憶更新失敗，請稍後重試';
    const secrets = [
      input.settings.gemini.apiKey,
      input.settings.vertex.apiKey,
      input.settings.vertex.projectId,
      input.settings.openai.apiKey,
      input.settings.openai.baseUrl,
      input.settings.claude.apiKey,
      input.settings.claude.baseUrl,
      input.settings.grok.apiKey,
      input.settings.grok.baseUrl,
      input.settings.local.apiKey,
      input.settings.local.baseUrl,
    ];
    const isGoogle = provider === 'gemini' || provider === 'vertex';
    const configuredMaxTokens = isGoogle
      ? MEMORY_UPDATER_MAX_OUTPUT_TOKENS
      : provider === 'local'
        ? MEMORY_UPDATER_LOCAL_MAX_OUTPUT_TOKENS
        : MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS;
    const params: Record<string, unknown> = {
      temperature: 0.2,
      maxTokens: configuredMaxTokens,
      ...(isGoogle
        ? { thinkingConfig: buildLowCostGoogleThinkingConfig(model) ?? 'default' }
        : {}),
    };
    const diagnostic = sanitizeErrorDiagnosticReport(
      {
        scope: 'memory',
        timestamp: Date.now(),
        provider,
        model,
        errorMessage: message,
        params,
        systemPrompt: updaterSystemPrompt,
        dynamicContext: JSON.stringify(baseState, null, 2),
        messages: sentMessages,
        rawResponseExcerpt: rawText,
      },
      secrets,
    );
    throw new MemoryUpdateError(diagnostic.errorMessage, diagnostic);
  }
}
