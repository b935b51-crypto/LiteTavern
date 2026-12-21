import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPrompt } from '../src/services/promptBuilder';
import {
  buildGeminiEndpoint,
  buildGoogleRequestBody,
  buildLocalRequestBody,
  buildVertexEndpoint,
  extractGoogleDelta,
  extractLocalStreamDelta,
  fetchGeminiModels,
  formatGoogleBlockDiagnostic,
  streamGoogleGenerate,
  ThinkTagStreamSplitter,
} from '../src/services/providers';
import type { Character, Message, Preset, UserPersona } from '../src/types';

const sampleCharacter: Character = {
  id: 'char-1',
  name: '艾莉絲',
  description: '{{char}} 是酒館老闆娘。',
  personality: '溫柔且敏銳',
  scenario: '細雨深夜的酒館',
  firstMes: '歡迎 {{user}} 來到酒館。',
  alternateGreetings: [],
  mesExample: '{{user}}: 晚安\n{{char}}: 晚安，{{user}}。',
  creatorNotes: '',
  createdAt: 1,
  updatedAt: 1,
};

const samplePersona: UserPersona = {
  id: 'user-1',
  name: '阿明',
  description: '風塵僕僕的旅人。',
  createdAt: 1,
  updatedAt: 1,
};

const samplePreset: Preset = {
  id: 'preset-1',
  name: '測試預設',
  mainPrompt: '你正在扮演 {{char}} 與 {{user}} 互動。',
  postHistoryInstructions: '保持 {{char}} 語氣，勿代 {{user}} 發言。',
  temperature: 0.85,
  topP: 0.95,
  maxTokens: 1024,
  contextWindowMessages: 20,
  stopSequences: ['阿明:'],
  createdAt: 1,
  updatedAt: 1,
};

describe('Vertex AI & Gemini 端點組裝防呆規則', () => {
  it('Vertex AI 有 projectId 且 region === global 時不得拼成 global-aiplatform', () => {
    const url = buildVertexEndpoint({
      projectId: 'my-gcp-project',
      region: 'global',
      model: 'gemini-2.5-pro',
      stream: true,
    });
    expect(url).toBe(
      'https://aiplatform.googleapis.com/v1/projects/my-gcp-project/locations/global/publishers/google/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
    );
    expect(url).not.toContain('global-aiplatform');
  });

  it('Vertex AI 有 projectId 且 region 非 global 時應帶上區域子網域', () => {
    const url = buildVertexEndpoint({
      projectId: 'my-gcp-project',
      region: 'us-central1',
      model: 'gemini-2.5-flash',
      stream: true,
    });
    expect(url).toBe(
      'https://us-central1-aiplatform.googleapis.com/v1/projects/my-gcp-project/locations/us-central1/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
  });

  it('Vertex AI projectId 留空時應走 Express Mode 端點', () => {
    const url = buildVertexEndpoint({
      projectId: '   ',
      region: 'us-central1',
      model: 'gemini-2.5-flash',
      stream: true,
    });
    expect(url).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
  });

  it('Gemini API 端點格式正確', () => {
    const url = buildGeminiEndpoint({ model: 'gemini-2.5-pro', stream: true });
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
    );
  });
});

describe('Prompt 組裝管線（巨集替換、連續同角色合併、本地單一 system 與 PHI 注入）', () => {
  it('正確替換 {{char}} 與 {{user}}、安全合併連續同角色、不混入 swipeThoughts，且本地 LLM 預設僅 index 0 為 system', () => {
    const messages: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'assistant',
        swipes: ['開場白 A', '歡迎 {{user}}！（使用第二版本）'],
        swipeThoughts: ['隱藏思考 A', '這是內部思考過程，不應送回模型'],
        activeSwipeIndex: 1,
        createdAt: 1,
        order: 0,
      },
      {
        id: 'm2',
        chatId: 'c1',
        role: 'assistant',
        swipes: ['另外外頭正在下雨。'],
        activeSwipeIndex: 0,
        createdAt: 2,
        order: 1,
      },
      {
        id: 'm3',
        chatId: 'c1',
        role: 'user',
        swipes: ['你好，{{char}}。'],
        activeSwipeIndex: 0,
        createdAt: 3,
        order: 2,
      },
      {
        id: 'm4',
        chatId: 'c1',
        role: 'user',
        swipes: ['請給我一杯熱紅酒。'],
        activeSwipeIndex: 0,
        createdAt: 4,
        order: 3,
      },
    ];

    const built = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages,
      dynamicMemoryBlock: '目前天氣：細雨',
    });

    // 靜態前綴區巨集替換，且思考內容不可出現在歷史紀錄
    expect(built.google.systemInstruction).toContain('你正在扮演 艾莉絲 與 阿明 互動。');
    expect(JSON.stringify(built)).not.toContain('這是內部思考過程');

    // 本地 LLM 預設：只允許 index 0 出現唯一一則 system，相鄰同角色合併，PHI 併入最後 user 尾端
    const systemMessages = built.openai.messages.filter((m) => m.role === 'system');
    expect(systemMessages).toHaveLength(1);
    expect(built.openai.messages[0].role).toBe('system');
    expect(built.openai.messages[0].content).toContain('目前天氣：細雨');

    expect(built.openai.messages).toHaveLength(3);
    expect(built.openai.messages[1]).toEqual({
      role: 'assistant',
      content: '歡迎 阿明！（使用第二版本）\n\n另外外頭正在下雨。',
    });
    expect(built.openai.messages[2].role).toBe('user');
    expect(built.openai.messages[2].content).toContain('你好，艾莉絲。\n\n請給我一杯熱紅酒。');
    expect(built.openai.messages[2].content).toContain(
      '<post_history_instructions>\n保持 艾莉絲 語氣，勿代 阿明 發言。\n</post_history_instructions>',
    );
  });

  it('最後一則對話為 assistant 時，Gemini/Vertex 與本地預設皆新增 user 訊息承載 PHI', () => {
    const messages: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'assistant',
        swipes: ['你好，{{user}}。'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
    ];

    const built = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages,
    });

    expect(built.google.contents).toHaveLength(2);
    expect(built.google.contents[1]).toEqual({
      role: 'user',
      parts: [
        {
          text: '<post_history_instructions>\n保持 艾莉絲 語氣，勿代 阿明 發言。\n</post_history_instructions>',
        },
      ],
    });

    expect(built.openai.messages.map((m) => m.role)).toEqual(['system', 'assistant', 'user']);
    expect(built.openai.messages[2].content).toContain('<post_history_instructions>');
  });

  it('本地 LLM 啟用 strictAlternatingRoles 時於開場白前補 [開始對話]，啟用 useSystemRoleForPhi 時尾端送 system', () => {
    const messages: Message[] = [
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
        swipes: ['你好。'],
        activeSwipeIndex: 0,
        createdAt: 2,
        order: 1,
      },
    ];

    const built = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages,
      localOptions: {
        strictAlternatingRoles: true,
        useSystemRoleForPhi: true,
      },
    });

    expect(built.openai.messages.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
      'system',
    ]);
    expect(built.openai.messages[1].content).toBe('[開始對話]');
    expect(built.openai.messages[4].content).toBe('保持 艾莉絲 語氣，勿代 阿明 發言。');
  });
});

describe('2026 思考強度組裝與思考過程分離解析', () => {
  const emptyPrompt = buildPrompt({
    preset: samplePreset,
    character: sampleCharacter,
    persona: samplePersona,
    messages: [],
  });

  it('Google thinkingMode=default 且未開啟顯示思考時完全省略 thinkingConfig', () => {
    const payload = buildGoogleRequestBody(emptyPrompt, samplePreset, {
      model: 'gemini-2.5-pro',
      safetyMode: 'off',
      thinkingMode: 'default',
      thinkingLevel: 'high',
      thinkingBudget: 4096,
      includeThoughts: false,
    }) as {
      generationConfig: { thinkingConfig?: Record<string, unknown> };
      safetySettings?: Array<{ threshold: string }>;
    };

    expect(payload.generationConfig.thinkingConfig).toBeUndefined();
    expect(payload.safetySettings?.every((s) => s.threshold === 'OFF')).toBe(true);
  });

  it('Gemini 2.5 (budget) 與 Gemini 3/4 (level) 互斥，auto 模式自動依模型版本適配', () => {
    const budgetPayload = buildGoogleRequestBody(emptyPrompt, samplePreset, {
      model: 'gemini-2.5-flash',
      safetyMode: 'default',
      thinkingMode: 'budget',
      thinkingLevel: 'high',
      thinkingBudget: -1,
      includeThoughts: true,
    }) as { generationConfig: { thinkingConfig?: Record<string, unknown> } };

    expect(budgetPayload.generationConfig.thinkingConfig).toEqual({
      thinkingBudget: -1,
      includeThoughts: true,
    });
    expect(budgetPayload.generationConfig.thinkingConfig).not.toHaveProperty('thinkingLevel');

    const levelPayload = buildGoogleRequestBody(emptyPrompt, samplePreset, {
      model: 'gemini-3.1-pro-preview',
      safetyMode: 'default',
      thinkingMode: 'level',
      thinkingLevel: 'xhigh',
      thinkingBudget: 2048,
      includeThoughts: false,
    }) as { generationConfig: { thinkingConfig?: Record<string, unknown> } };

    expect(levelPayload.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'xhigh',
    });
    expect(levelPayload.generationConfig.thinkingConfig).not.toHaveProperty('thinkingBudget');

    const auto25 = buildGoogleRequestBody(emptyPrompt, samplePreset, {
      model: 'gemini-2.5-pro',
      safetyMode: 'default',
      thinkingMode: 'auto',
      thinkingLevel: 'high',
      thinkingBudget: null,
      includeThoughts: false,
    }) as { generationConfig: { thinkingConfig?: Record<string, unknown> } };
    expect(auto25.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 8192 });

    const auto4 = buildGoogleRequestBody(emptyPrompt, samplePreset, {
      model: 'gemini-4-carbon',
      safetyMode: 'default',
      thinkingMode: 'auto',
      thinkingLevel: 'medium',
      thinkingBudget: null,
      includeThoughts: false,
    }) as { generationConfig: { thinkingConfig?: Record<string, unknown> } };
    expect(auto4.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'medium' });
  });

  it('Google SSE 解析器正確分離 part.thought === true 與正文', () => {
    const raw = JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              { text: '先思考角色語氣。', thought: true },
              { text: '「歡迎回來，旅人。」' },
            ],
          },
        },
      ],
    });
    const delta = extractGoogleDelta(raw);
    expect(delta.thought).toBe('先思考角色語氣。');
    expect(delta.text).toBe('「歡迎回來，旅人。」');
  });

  it('本地 LLM reasoning_effort=default 省略欄位，非預設時正確送出，並分離 reasoning_content 與跨 chunk <think>', () => {
    const defaultBody = buildLocalRequestBody(emptyPrompt, samplePreset, {
      model: 'qwen3-32b',
      reasoningEffort: 'default',
    });
    expect(defaultBody).not.toHaveProperty('reasoning_effort');

    const highBody = buildLocalRequestBody(emptyPrompt, samplePreset, {
      model: 'qwen3-32b',
      reasoningEffort: 'high',
    });
    expect(highBody.reasoning_effort).toBe('high');

    // 測試跨 SSE chunk 的 <think>...</think> 與 reasoning_content 分離
    const splitter = new ThinkTagStreamSplitter();
    const chunks = [
      JSON.stringify({ choices: [{ delta: { reasoning_content: '原生推理片段。' } }] }),
      JSON.stringify({ choices: [{ delta: { content: '  <thi' } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'nk>標籤內思' } }] }),
      JSON.stringify({ choices: [{ delta: { content: '考</th' } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'ink>\n\n這是正式回覆。' } }] }),
    ];

    let allThought = '';
    let allText = '';
    for (const c of chunks) {
      const res = extractLocalStreamDelta(c, splitter);
      allThought += res.thought;
      allText += res.text;
    }
    const tail = splitter.flush();
    allThought += tail.thought;
    allText += tail.text;

    expect(allThought).toBe('原生推理片段。標籤內思考');
    expect(allText).toBe('這是正式回覆。');
  });
});

describe('Gemini 模型清單自動分頁與過濾邏輯', () => {
  it('處理 nextPageToken 分頁、僅保留支援 generateContent 的模型並去除 models/ 前綴', async () => {
    const requestedUrls: string[] = [];
    const mockFetcher = async (url: string, headers: Record<string, string>) => {
      requestedUrls.push(url);
      expect(headers['x-goog-api-key']).toBe('test-key');
      if (!url.includes('pageToken=')) {
        return {
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
          nextPageToken: 'page-2-token',
        };
      }
      return {
        models: [
          {
            name: 'models/gemini-3.1-pro-preview',
            displayName: 'Gemini 3.1 Pro Preview',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      };
    };

    const result = await fetchGeminiModels('test-key', undefined, mockFetcher);
    expect(result.ok).toBe(true);
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[1]).toContain('pageToken=page-2-token');
    expect(result.models).toEqual([
      { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' },
      { id: 'gemini-3.1-pro-preview', displayName: 'Gemini 3.1 Pro Preview' },
    ]);
  });
});

describe('Google 安全過濾詳細診斷（輸入階段 / 輸出階段 / 半途截斷 / 正常結束）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('promptFeedback.blockReason 存在時輸出「輸入階段」、原始代碼、分類與 blockReasonMessage', () => {
    const diag = formatGoogleBlockDiagnostic({
      promptFeedback: {
        blockReason: 'PROHIBITED_CONTENT',
        blockReasonMessage: 'Prompt violated safety policy',
        safetyRatings: [
          { category: 'HARM_CATEGORY_HARASSMENT', probability: 'NEGLIGIBLE', blocked: false },
          { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', probability: 'HIGH', blocked: true },
        ],
      },
    });

    expect(diag).toContain('輸入階段遭 Google 攔截 [PROHIBITED_CONTENT]');
    expect(diag).toContain('SEXUALLY_EXPLICIT:HIGH(已攔截)');
    expect(diag).not.toContain('HARASSMENT');
    expect(diag).toContain('Prompt violated safety policy');
  });

  it('candidates[0].finishReason 為 SAFETY 時輸出「輸出階段」與代碼，且零輸出與半途截斷皆拋出診斷錯誤', async () => {
    // 1. 零輸出即攔截
    const zeroDiag = formatGoogleBlockDiagnostic({
      candidates: [
        {
          finishReason: 'SAFETY',
          finishMessage: 'Response blocked by safety filters',
          safetyRatings: [
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', probability: 'MEDIUM', blocked: true },
          ],
        },
      ],
    });
    expect(zeroDiag).toContain('輸出階段遭 Google 攔截 [SAFETY]');
    expect(zeroDiag).toContain('DANGEROUS_CONTENT:MEDIUM(已攔截)');
    expect(zeroDiag).toContain('Response blocked by safety filters');

    // 2. 串流已輸出部分正文後中途因 SAFETY 截斷 -> 仍保留已輸出片段並拋出完整診斷錯誤
    const sseBody = [
      'data: {"candidates":[{"content":{"parts":[{"text":"半句正文內容"}]}}]}\n\n',
      'data: {"candidates":[{"finishReason":"SAFETY","safetyRatings":[{"category":"HARM_CATEGORY_HARASSMENT","probability":"HIGH","blocked":true}]}]}\n\n',
    ].join('');

    const encoder = new TextEncoder();
    const mockResponse = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse));

    let received = '';
    await expect(
      streamGoogleGenerate({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
        apiKey: 'fake-key',
        body: {},
        onChunk: (delta) => {
          received += delta;
        },
      }),
    ).rejects.toThrow('輸出階段遭 Google 攔截 [SAFETY]');

    expect(received).toBe('半句正文內容');
  });

  it('正常結束 finishReason=STOP 與 MAX_TOKENS 不應誤判為攔截', () => {
    expect(
      formatGoogleBlockDiagnostic({
        candidates: [{ finishReason: 'STOP' }],
      }),
    ).toBeNull();
    expect(
      formatGoogleBlockDiagnostic({
        candidates: [{ finishReason: 'MAX_TOKENS' }],
      }),
    ).toBeNull();
  });
});
