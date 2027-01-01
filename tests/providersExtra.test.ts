import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultAppSettings, DEFAULT_GROK_BASE_URL, normalizeAppSettings } from '../src/db';
import { buildSafeBackupPayload } from '../src/services/backupService';
import {
  type ErrorDiagnosticReport,
  formatErrorDiagnosticMarkdown,
} from '../src/services/errorDiagnostic';
import { selectSemanticArchiveIds } from '../src/services/memoryArchiveSelector';
import { runBackgroundMemoryUpdate } from '../src/services/memoryUpdater';
import { buildPrompt } from '../src/services/promptBuilder';
import {
  ANTHROPIC_VERSION,
  buildClaudeHeaders,
  buildClaudeRequestBody,
  buildGrokRequestBody,
  buildOpenAIRequestBody,
  fetchGrokModels,
  fetchOpenAIModels,
  getProvider,
  isClaudeSamplingRestrictedModel,
  isOpenAIChatModelId,
  isOpenAIReasoningModel,
  normalizeClaudeBaseUrl,
} from '../src/services/providers';
import { __setTransportTestHooks } from '../src/services/transport';
import type { Character, DynamicMemoryState, Message, Preset, UserPersona } from '../src/types';

const sampleCharacter: Character = {
  id: 'char-1',
  name: '艾莉絲',
  description: '{{char}} 是酒館老闆娘。',
  personality: '溫柔且敏銳',
  scenario: '細雨深夜的酒館',
  firstMes: '歡迎 {{user}} 來到酒館。',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  createdAt: 1,
  updatedAt: 1,
};

const samplePersona: UserPersona = {
  id: 'user-1',
  name: '阿明',
  description: '遠行旅人。',
  createdAt: 1,
  updatedAt: 1,
};

const samplePreset: Preset = {
  id: 'preset-1',
  name: '測試預設',
  mainPrompt: '你正在扮演 {{char}} 與 {{user}} 互動。',
  postHistoryInstructions: '保持 {{char}} 語氣，勿代 {{user}} 發言。',
  temperature: 0.9,
  topP: 0.95,
  maxTokens: 2048,
  contextWindowMessages: 20,
  stopSequences: [],
  createdAt: 1,
  updatedAt: 1,
};

const sampleMessages: Message[] = [
  {
    id: 'm1',
    chatId: 'c1',
    role: 'assistant',
    swipes: ['歡迎來到琥珀酒館。'],
    activeSwipeIndex: 0,
    createdAt: 1,
    order: 0,
  },
  {
    id: 'm2',
    chatId: 'c1',
    role: 'user',
    swipes: ['來一杯熱紅酒。'],
    activeSwipeIndex: 0,
    createdAt: 2,
    order: 1,
  },
];

function createSseResponse(sseBody: string): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseBody));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}

describe('Phase 5 新增引擎：OpenAI / Grok / Claude 請求與串流驗證', () => {
  afterEach(() => {
    __setTransportTestHooks({ isAndroidNative: null });
    vi.restoreAllMocks();
  });

  it('OpenAI：推理模型（gpt-6.2-sol / o3）自動省略 temperature 與 top_p、統一送 max_completion_tokens，非推理模型正常帶入', () => {
    const prompt = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages: sampleMessages,
    });

    expect(isOpenAIReasoningModel('gpt-6.2-sol')).toBe(true);
    expect(isOpenAIReasoningModel('o3')).toBe(true);
    expect(isOpenAIReasoningModel('gpt-4.1')).toBe(false);
    expect(isOpenAIReasoningModel('gpt-4o')).toBe(false);

    const reasoningDefault = buildOpenAIRequestBody(prompt, samplePreset, {
      model: 'gpt-6.2-sol',
      reasoningEffort: 'default',
    });
    expect(reasoningDefault.max_completion_tokens).toBe(2048);
    expect(reasoningDefault).not.toHaveProperty('max_tokens');
    expect(reasoningDefault).not.toHaveProperty('temperature');
    expect(reasoningDefault).not.toHaveProperty('top_p');
    expect(reasoningDefault).not.toHaveProperty('reasoning_effort');

    const o3High = buildOpenAIRequestBody(prompt, samplePreset, {
      model: 'o3',
      reasoningEffort: 'high',
    });
    expect(o3High.max_completion_tokens).toBe(2048);
    expect(o3High.reasoning_effort).toBe('high');
    expect(o3High).not.toHaveProperty('temperature');
    expect(o3High).not.toHaveProperty('top_p');

    const standardBody = buildOpenAIRequestBody(prompt, samplePreset, {
      model: 'gpt-4.1',
      reasoningEffort: 'default',
    });
    expect(standardBody.max_completion_tokens).toBe(2048);
    expect(standardBody.temperature).toBe(0.9);
    expect(standardBody.top_p).toBe(0.95);
    expect(standardBody).not.toHaveProperty('reasoning_effort');
  });

  it('OpenAI：/models 過濾非對話模型，且 SSE 串流正確解析正文與思考內容', async () => {
    expect(isOpenAIChatModelId('gpt-6.3-astra')).toBe(true);
    expect(isOpenAIChatModelId('whisper-1')).toBe(false);
    expect(isOpenAIChatModelId('tts-1-hd')).toBe(false);
    expect(isOpenAIChatModelId('dall-e-3')).toBe(false);
    expect(isOpenAIChatModelId('text-embedding-3-large')).toBe(false);
    expect(isOpenAIChatModelId('omni-moderation-latest')).toBe(false);
    expect(isOpenAIChatModelId('sora-1')).toBe(false);
    expect(isOpenAIChatModelId('gpt-4o-realtime-preview')).toBe(false);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            { id: 'gpt-6.2-sol' },
            { id: 'whisper-1' },
            { id: 'tts-1' },
            { id: 'dall-e-3' },
            { id: 'text-embedding-3-small' },
            { id: 'omni-moderation-latest' },
            { id: 'sora-turbo' },
            { id: 'gpt-4o-realtime-preview' },
            { id: 'gpt-4.1' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const modelsRes = await fetchOpenAIModels('sk-test-openai-key');
    expect(modelsRes.ok).toBe(true);
    expect(modelsRes.models.map((m) => m.id)).toEqual(['gpt-6.2-sol', 'gpt-4.1']);
    const proxyReq = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      url: string;
      headers: Record<string, string>;
    };
    expect(proxyReq.url).toBe('https://api.openai.com/v1/models');
    expect(proxyReq.headers.Authorization).toBe('Bearer sk-test-openai-key');

    // SSE 串流解析
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"先構思場景。"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"（微微一笑）「請慢用。」"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(createSseResponse(sse));

    const settings = createDefaultAppSettings();
    settings.activeProvider = 'openai';
    settings.openai.apiKey = 'sk-test-openai-key';
    settings.openai.model = 'gpt-6.2-sol';

    const prompt = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages: sampleMessages,
    });

    let text = '';
    let thought = '';
    const full = await getProvider('openai').generateStream({
      settings,
      preset: samplePreset,
      prompt,
      onChunk: (d) => {
        text += d;
      },
      onThoughtChunk: (t) => {
        thought += t;
      },
    });
    expect(thought).toBe('先構思場景。');
    expect(text).toBe('（微微一笑）「請慢用。」');
    expect(full).toBe('（微微一笑）「請慢用。」');
  });

  it('Grok (xAI)：預設 https://api.x.ai/v1、Bearer 認證、reasoning_effort 與 delta.reasoning_content 分離', async () => {
    const prompt = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages: sampleMessages,
    });

    const grokDefault = buildGrokRequestBody(prompt, samplePreset, {
      model: 'grok-4.6',
      reasoningEffort: 'default',
    });
    expect(grokDefault).not.toHaveProperty('reasoning_effort');

    const grokMed = buildGrokRequestBody(prompt, samplePreset, {
      model: 'grok-4.7',
      reasoningEffort: 'medium',
    });
    expect(grokMed.reasoning_effort).toBe('medium');
    expect(grokMed.stream).toBe(true);

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'grok-4.7' }, { id: 'grok-2-image' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        createSseResponse(
          [
            'data: {"choices":[{"delta":{"reasoning_content":"Grok 內部推理。"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"「夜色還早。」"}}]}\n\n',
            'data: [DONE]\n\n',
          ].join(''),
        ),
      );

    const listRes = await fetchGrokModels('xai-test-key-1234567890');
    expect(listRes.ok).toBe(true);
    expect(listRes.models.map((m) => m.id)).toEqual(['grok-4.7']);
    const listProxy = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      url: string;
      headers: Record<string, string>;
    };
    expect(listProxy.url).toBe(`${DEFAULT_GROK_BASE_URL}/models`);
    expect(listProxy.headers.Authorization).toBe('Bearer xai-test-key-1234567890');

    const settings = createDefaultAppSettings();
    settings.activeProvider = 'grok';
    settings.grok.apiKey = 'xai-test-key-1234567890';
    settings.grok.model = 'grok-4.7';
    settings.grok.reasoningEffort = 'high';

    let text = '';
    let thought = '';
    await getProvider('grok').generateStream({
      settings,
      preset: samplePreset,
      prompt,
      onChunk: (d) => {
        text += d;
      },
      onThoughtChunk: (t) => {
        thought += t;
      },
    });

    const chatProxy = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as {
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    };
    expect(chatProxy.url).toBe('https://api.x.ai/v1/chat/completions');
    expect(chatProxy.headers.Authorization).toBe('Bearer xai-test-key-1234567890');
    expect(chatProxy.body.reasoning_effort).toBe('high');
    expect(thought).toBe('Grok 內部推理。');
    expect(text).toBe('「夜色還早。」');
  });

  it('Claude (Anthropic)：標頭、cache_control、Claude 5.x/4.7 採樣防呆、adaptive/budget 思考與拒答診斷', async () => {
    expect(normalizeClaudeBaseUrl('https://api.anthropic.com/')).toBe('https://api.anthropic.com');
    expect(normalizeClaudeBaseUrl('https://api.anthropic.com/v1')).toBe('https://api.anthropic.com');
    expect(normalizeClaudeBaseUrl('https://api.anthropic.com/v1/')).toBe('https://api.anthropic.com');

    expect(buildClaudeHeaders('sk-ant-key')).toEqual({
      'x-api-key': 'sk-ant-key',
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
    });

    expect(isClaudeSamplingRestrictedModel('claude-sonnet-5-5')).toBe(true);
    expect(isClaudeSamplingRestrictedModel('claude-opus-5-5')).toBe(true);
    expect(isClaudeSamplingRestrictedModel('claude-fable-5-2')).toBe(true);
    expect(isClaudeSamplingRestrictedModel('claude-sonnet-4-7')).toBe(true);
    expect(isClaudeSamplingRestrictedModel('claude-3-5-sonnet-20241022')).toBe(false);

    const prompt = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages: sampleMessages,
      dynamicMemoryBlock: '當前地點：琥珀酒館',
    });

    // Claude 5.x + default thinking -> 必帶 cache_control 且完全省略 temperature / top_p
    const claude5Body = buildClaudeRequestBody(prompt, samplePreset, {
      model: 'claude-sonnet-5-5',
      thinkingMode: 'default',
      thinkingBudget: 4096,
    }) as {
      system: Array<{ type: string; text: string; cache_control: { type: string } }>;
      messages: Array<{ role: string; content: string }>;
      thinking?: unknown;
    };
    expect(claude5Body.system).toHaveLength(1);
    expect(claude5Body.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(claude5Body.messages[0].role).toBe('user');
    expect(claude5Body.messages[0].content).toContain('<dynamic_context>');
    expect(claude5Body).not.toHaveProperty('temperature');
    expect(claude5Body).not.toHaveProperty('top_p');
    expect(claude5Body).not.toHaveProperty('thinking');

    // 舊版 Claude 未開思考 -> 僅送 temperature，絕不送 top_p
    const legacyBody = buildClaudeRequestBody(prompt, samplePreset, {
      model: 'claude-3-5-sonnet-20241022',
      thinkingMode: 'default',
      thinkingBudget: 4096,
    });
    expect(legacyBody.temperature).toBe(0.9);
    expect(legacyBody).not.toHaveProperty('top_p');

    // adaptive 思考模式
    const adaptiveBody = buildClaudeRequestBody(prompt, samplePreset, {
      model: 'claude-3-5-sonnet-20241022',
      thinkingMode: 'adaptive',
      thinkingBudget: 4096,
    });
    expect(adaptiveBody.thinking).toEqual({ type: 'adaptive' });
    expect(adaptiveBody).not.toHaveProperty('temperature');
    expect(adaptiveBody).not.toHaveProperty('top_p');

    // budget 思考模式自動確保 max_tokens > budget_tokens
    const budgetBody = buildClaudeRequestBody(prompt, samplePreset, {
      model: 'claude-opus-5-5',
      thinkingMode: 'budget',
      thinkingBudget: 4096,
    });
    expect(budgetBody.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
    expect(Number(budgetBody.max_tokens)).toBeGreaterThan(4096);
    expect(budgetBody).not.toHaveProperty('temperature');

    // SSE：分離 text_delta 與 thinking_delta
    const normalSse = [
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"思考酒館氣氛。"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"（點亮油燈）「歡迎光臨。」"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
    ].join('');

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(createSseResponse(normalSse))
      .mockResolvedValueOnce(
        createSseResponse(
          [
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"部分片段"}}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"refusal"}}\n\n',
          ].join(''),
        ),
      );

    const settings = createDefaultAppSettings();
    settings.activeProvider = 'claude';
    settings.claude.apiKey = 'sk-ant-test-key-1234567890';
    settings.claude.baseUrl = 'https://api.anthropic.com/v1/';
    settings.claude.model = 'claude-sonnet-5-5';
    settings.claude.thinkingMode = 'adaptive';
    settings.claude.includeThoughts = true;

    let text = '';
    let thought = '';
    await getProvider('claude').generateStream({
      settings,
      preset: samplePreset,
      prompt,
      onChunk: (d) => {
        text += d;
      },
      onThoughtChunk: (t) => {
        thought += t;
      },
    });
    expect(thought).toBe('思考酒館氣氛。');
    expect(text).toBe('（點亮油燈）「歡迎光臨。」');

    const sentProxy = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      url: string;
      headers: Record<string, string>;
    };
    expect(sentProxy.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sentProxy.headers['x-api-key']).toBe('sk-ant-test-key-1234567890');
    expect(sentProxy.headers['anthropic-version']).toBe('2023-06-01');

    // stop_reason === 'refusal' 必拋出清楚繁中拒答診斷
    await expect(
      getProvider('claude').generateStream({
        settings,
        preset: samplePreset,
        prompt,
        onChunk: () => {},
      }),
    ).rejects.toThrow('Claude 攔截 [refusal]');
  });

  it('背景記憶更新與 AI 語意智慧挑卡支援 Claude / OpenAI / Grok', async () => {
    const validMemoryJson = JSON.stringify({
      currentScene: { time: '深夜', location: '琥珀酒館', situation: '對談' },
      characters: [
        {
          name: '艾莉絲',
          relationshipToUser: '友善熟識',
          personalityEvolution: '放鬆自然',
          currentEmotionalState: '平靜微笑',
          knownFactsAboutUser: '喜歡肉桂熱紅酒',
        },
      ],
      activeArcs: [],
      resolvedMilestones: [],
      archive: [],
    });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            content: [{ type: 'text', text: validMemoryJson }],
            stop_reason: 'end_turn',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"selectedIds":["arc-alibi"]}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const claudeSettings = createDefaultAppSettings();
    claudeSettings.activeProvider = 'claude';
    claudeSettings.claude.apiKey = 'sk-ant-memory-key-123456';
    claudeSettings.claude.model = 'claude-haiku-5-5';

    const updated = await runBackgroundMemoryUpdate({
      settings: claudeSettings,
      character: sampleCharacter,
      persona: samplePersona,
      previousState: null,
      incrementalMessages: sampleMessages,
    });
    expect(updated.currentScene.location).toBe('琥珀酒館');

    const openaiSettings = createDefaultAppSettings();
    openaiSettings.activeProvider = 'openai';
    openaiSettings.openai.apiKey = 'sk-openai-selector-key-123456';
    openaiSettings.openai.model = 'gpt-6-luna';

    const memState: DynamicMemoryState = {
      currentScene: { time: '週末', location: '酒館', situation: '聊天' },
      characters: [],
      activeArcs: [],
      resolvedMilestones: [],
      archive: [
        {
          id: 'arc-alibi',
          title: '週末報備說詞',
          keywords: ['報備', '留宿'],
          summary: '向家人報備在同事家趕企劃。',
          createdAtOrder: 1,
        },
      ],
    };
    const selection = await selectSemanticArchiveIds({
      settings: openaiSettings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: memState,
      messages: sampleMessages,
    });
    expect(selection.selectedIds).toEqual(['arc-alibi']);
  });

  it('安全稽核：6 大引擎 API Key / Base URL 絕不出現在備份 JSON 與診斷 .md，Android 僅隱藏 local', () => {
    const settings = createDefaultAppSettings();
    settings.gemini.apiKey = 'AIzaSyTestGeminiSecretKey1234567890';
    settings.vertex.apiKey = 'vertex-secret-key-998877';
    settings.vertex.projectId = 'private-gcp-project-88';
    settings.openai.apiKey = 'sk-proj-OpenAISecretKey1234567890';
    settings.openai.baseUrl = 'https://private-openai-proxy.internal/v1';
    settings.claude.apiKey = 'sk-ant-api03-ClaudeSecretKey1234567890';
    settings.claude.baseUrl = 'https://private-claude-proxy.internal';
    settings.grok.apiKey = 'xai-GrokSecretKey1234567890';
    settings.grok.baseUrl = 'https://private-grok-proxy.internal/v1';
    settings.local.apiKey = 'local-secret-token-7766';
    settings.local.baseUrl = 'http://127.0.0.1:12345/v1';

    const secrets = [
      settings.gemini.apiKey,
      settings.vertex.apiKey,
      settings.vertex.projectId,
      settings.openai.apiKey,
      settings.openai.baseUrl,
      settings.claude.apiKey,
      settings.claude.baseUrl,
      settings.grok.apiKey,
      settings.grok.baseUrl,
      settings.local.apiKey,
      settings.local.baseUrl,
    ];

    // 1. 備份 JSON 嚴格不含任何 6 大引擎金鑰或自訂 Base URL
    const backupJson = JSON.stringify(
      buildSafeBackupPayload({
        characters: [sampleCharacter],
        chats: [],
        messages: [],
        memorySnapshots: [],
        presets: [samplePreset],
        personas: [samplePersona],
        lorebooks: [],
        settings,
      }),
    );
    for (const secret of secrets) {
      expect(backupJson).not.toContain(secret);
    }

    // 2. 錯誤診斷 .md 嚴格剝離所有金鑰、x-api-key 與 Base URL
    const report: ErrorDiagnosticReport = {
      scope: 'chat',
      timestamp: Date.now(),
      provider: 'claude',
      model: 'claude-sonnet-5-5',
      errorMessage: `請求失敗 x-api-key: ${settings.claude.apiKey} / ${settings.openai.apiKey} / ${settings.grok.apiKey} / ${settings.openai.baseUrl}`,
      params: {
        temperature: 0.9,
        apiKey: settings.claude.apiKey,
        baseUrl: settings.claude.baseUrl,
      },
      systemPrompt: `系統提示詞 ${settings.gemini.apiKey} ${settings.grok.baseUrl}`,
      messages: [{ order: 0, role: 'user', content: '測試訊息' }],
    };
    const md = formatErrorDiagnosticMarkdown(report, secrets);
    for (const secret of secrets) {
      expect(md).not.toContain(secret);
    }
    expect(md).toContain('Claude (Anthropic)（`claude`）');

    // 3. Android 原生環境僅隱藏 local，完整允許 openai / claude / grok / gemini / vertex
    __setTransportTestHooks({ isAndroidNative: true });
    expect(normalizeAppSettings({ activeProvider: 'openai' }).activeProvider).toBe('openai');
    expect(normalizeAppSettings({ activeProvider: 'claude' }).activeProvider).toBe('claude');
    expect(normalizeAppSettings({ activeProvider: 'grok' }).activeProvider).toBe('grok');
    expect(normalizeAppSettings({ activeProvider: 'local' }).activeProvider).toBe('gemini');
  });
});
