import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultAppSettings } from '../src/db';
import {
  type ErrorDiagnosticReport,
  formatErrorDiagnosticMarkdown,
  makeDiagnosticFilename,
  MAX_RAW_RESPONSE_EXCERPT,
} from '../src/services/errorDiagnostic';
import { MemoryUpdateError, runBackgroundMemoryUpdate } from '../src/services/memoryUpdater';
import { __setTransportTestHooks } from '../src/services/transport';
import type { Character, Message, UserPersona } from '../src/types';

describe('精簡錯誤診斷報告（errorDiagnostic）', () => {
  afterEach(() => {
    __setTransportTestHooks({ isAndroidNative: null });
    vi.restoreAllMocks();
  });

  it('主對話（scope: chat）僅輸出視窗內訊息與 #order，且嚴格剝離金鑰、端點與圖片 Base64', () => {
    const fakeAvatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const report: ErrorDiagnosticReport = {
      scope: 'chat',
      timestamp: new Date(2026, 10, 30, 21, 15, 30).getTime(),
      provider: 'vertex',
      model: 'gemini-3.8-flash',
      errorMessage:
        '輸入階段遭 Google 攔截 [PROHIBITED_CONTENT]（專案 my-secret-gcp-proj，Authorization: Bearer super-secret-token-123456）',
      params: {
        temperature: 0.9,
        topP: 0.95,
        maxTokens: 8192,
        contextWindowMessages: 2,
        thinkingConfig: { thinkingLevel: 'medium', includeThoughts: false },
        // 刻意混入機密欄位與頭像，測試縱深防禦強制剝離
        apiKey: 'AIzaSySecretKey12345678901234567890',
        projectId: 'my-secret-gcp-proj',
        baseUrl: 'http://127.0.0.1:1234/v1',
        avatar: fakeAvatar,
      },
      systemPrompt: `主提示詞（不應保留頭像：${fakeAvatar}，也不應保留 AIzaSySecretKey12345678901234567890）`,
      dynamicContext: '[觸發的世界觀設定]\n琥珀酒館位於舊城巷弄。',
      messages: [
        { order: 10, role: 'user', content: '這是一則視窗內的提問。' },
        { order: 11, role: 'assistant', content: '這是視窗內的上一則回覆。' },
      ],
      postHistoryInstructions: '請自然延續劇情，不要替旅人行動。',
    };

    const md = formatErrorDiagnosticMarkdown(report, [
      'AIzaSySecretKey12345678901234567890',
      'my-secret-gcp-proj',
      'http://127.0.0.1:1234/v1',
    ]);

    expect(md).toContain('# LiteTavern 錯誤診斷報告');
    expect(md).toContain('主對話生成（`chat`）');
    expect(md).toContain('Vertex AI（`vertex`）');
    expect(md).toContain('`gemini-3.8-flash`');
    expect(md).toContain('`temperature`：0.9');
    expect(md).toContain('## 本次實際送出的對話片段（共 2 則）');
    expect(md).toContain('### #10 [user]');
    expect(md).toContain('### #11 [assistant]');
    expect(md).toContain('## Post-History Instructions');
    expect(md).toContain('請自然延續劇情，不要替旅人行動。');

    // 嚴格檢查：不得外洩任何金鑰、Project ID、Base URL、Bearer Token 或圖片 Base64
    expect(md).not.toContain('AIzaSySecretKey');
    expect(md).not.toContain('my-secret-gcp-proj');
    expect(md).not.toContain('127.0.0.1:1234');
    expect(md).not.toContain('super-secret-token');
    expect(md).not.toContain('data:image/png;base64');
    expect(md).not.toContain('iVBORw0KGgo');
    expect(md).not.toContain('`apiKey`');
    expect(md).not.toContain('`projectId`');
    expect(md).not.toContain('`baseUrl`');
    expect(md).not.toContain('`avatar`');
  });

  it('背景記憶（scope: memory）僅輸出增量訊息、JSON 前次快照與超過 2400 字元時保留頭尾各 1200 字元的原始回應節錄', () => {
    const headPart = `HEAD_START_${'A'.repeat(1189)}`; // 1200 字元
    const middlePart = 'M'.repeat(600); // 600 字元（將被中略）
    const tailPart = `${'Z'.repeat(1191)}_TAIL_END`; // 1200 字元
    const oversizedRaw = `${headPart}${middlePart}${tailPart}`;
    expect(oversizedRaw.length).toBe(MAX_RAW_RESPONSE_EXCERPT + 600);

    const report: ErrorDiagnosticReport = {
      scope: 'memory',
      timestamp: new Date(2026, 10, 30, 9, 5, 0).getTime(),
      provider: 'gemini',
      model: 'gemini-helium',
      errorMessage: '記憶模型輸出達到 Token 上限被截斷 [MAX_TOKENS]',
      params: {
        temperature: 0.2,
        maxTokens: 32768,
        thinkingConfig: { thinkingLevel: 'low', includeThoughts: false },
      },
      systemPrompt: '你是專業的角色扮演動態狀態管理員。',
      dynamicContext: JSON.stringify(
        {
          currentScene: { time: '深夜', location: '酒館', situation: '對談' },
          characters: [],
          activeArcs: [],
          resolvedMilestones: [],
          archive: [],
        },
        null,
        2,
      ),
      messages: [
        { order: 5, role: 'user', content: '增量訊息 5' },
        { order: 6, role: 'assistant', content: '增量訊息 6' },
      ],
      rawResponseExcerpt: oversizedRaw,
    };

    const md = formatErrorDiagnosticMarkdown(report);
    expect(md).toContain('背景動態記憶更新（`memory`）');
    expect(md).toContain('```json');
    expect(md).toContain('### #5 [user]');
    expect(md).toContain('### #6 [assistant]');
    expect(md).toContain('## 原始回應節錄');
    expect(md).toContain('HEAD_START_');
    expect(md).toContain('_TAIL_END');
    expect(md).toContain('\n...（中略，共 600 字元）...\n');
    expect(md).not.toContain('M'.repeat(50));

    // 二次經過 formatErrorDiagnosticMarkdown 應保持冪等，不可把中略標記切斷
    const sanitizedOnce = {
      ...report,
      rawResponseExcerpt: `${headPart}\n...（中略，共 600 字元）...\n${tailPart}`,
    };
    const mdTwice = formatErrorDiagnosticMarkdown(sanitizedOnce);
    expect(mdTwice).toContain('\n...（中略，共 600 字元）...\n');
    expect(mdTwice).toContain('HEAD_START_');
    expect(mdTwice).toContain('_TAIL_END');

    expect(makeDiagnosticFilename('chat', new Date(2026, 10, 30, 8, 5))).toBe(
      'LiteTavern-diag-chat-20261130-0805.md',
    );
    expect(makeDiagnosticFilename('memory', new Date(2026, 10, 30, 8, 5))).toBe(
      'LiteTavern-diag-memory-20261130-0805.md',
    );
  });

  it('runBackgroundMemoryUpdate 在回傳壞掉 JSON 失敗時拋出附帶精簡診斷與原始回應節錄的 MemoryUpdateError', async () => {
    const settings = createDefaultAppSettings();
    settings.activeProvider = 'gemini';
    settings.gemini.apiKey = 'AIzaSyUnitTestSecret99999999999999999';
    settings.gemini.model = 'gemini-3.8-flash';

    const character: Character = {
      id: 'char-1',
      name: '艾莉絲',
      avatar: 'data:image/png;base64,AAAA111122223333',
      description: '酒館老闆娘',
      personality: '溫和',
      scenario: '琥珀酒館',
      firstMes: '歡迎！',
      alternateGreetings: [],
      mesExample: '',
      creatorNotes: '',
      createdAt: 1,
      updatedAt: 1,
    };
    const persona: UserPersona = {
      id: 'u-1',
      name: '旅人',
      description: '遠行客',
      createdAt: 1,
      updatedAt: 1,
    };
    const incrementalMessages: Message[] = [
      {
        id: 'm7',
        chatId: 'c1',
        role: 'user',
        swipes: ['只送這則增量訊息'],
        activeSwipeIndex: 0,
        createdAt: 10,
        order: 7,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: '這不是合法 JSON { broken' }] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    let caught: unknown;
    try {
      await runBackgroundMemoryUpdate({
        settings,
        character,
        persona,
        previousState: null,
        incrementalMessages,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(MemoryUpdateError);
    const diag = (caught as MemoryUpdateError).diagnostic;
    expect(diag.scope).toBe('memory');
    expect(diag.messages).toEqual([{ order: 7, role: 'user', content: '只送這則增量訊息' }]);
    expect(diag.rawResponseExcerpt).toContain('這不是合法 JSON');

    const md = formatErrorDiagnosticMarkdown(diag);
    expect(md).not.toContain('AIzaSyUnitTestSecret');
    expect(md).not.toContain('data:image/png;base64');
  });
});
