import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { RoleplayMarkdown } from '../src/components/RoleplayMarkdown';
import { createDefaultSettings, type LiteTavernDB } from '../src/db';
import {
  buildSafeBackupPayload,
  exportDatabaseBackup,
  importDatabaseBackup,
  parseBackupJson,
} from '../src/services/backupService';
import { parseLorebookJson, resolveLorebookForPrompt } from '../src/services/lorebookService';
import { buildPrompt } from '../src/services/promptBuilder';
import { tokenizeRoleplayText } from '../src/services/roleplayTextHighlight';
import {
  __setTransportTestHooks,
  type NativeStreamChunkEvent,
  type NativeStreamEndEvent,
  type NativeStreamErrorEvent,
  type NativeStreamHttpPluginInterface,
  readSseStream,
  TransportError,
  transportFetch,
} from '../src/services/transport';
import type {
  AppSettings,
  Character,
  Chat,
  LorebookEntry,
  MemorySnapshot,
  Message,
  Preset,
  UserPersona,
} from '../src/types';

function createInMemoryMockDb() {
  const store = {
    characters: new Map<string, Character>(),
    chats: new Map<string, Chat>(),
    messages: new Map<string, Message>(),
    memorySnapshots: new Map<string, MemorySnapshot>(),
    presets: new Map<string, Preset>(),
    personas: new Map<string, UserPersona>(),
    lorebooks: new Map<string, LorebookEntry>(),
    settings: new Map<string, AppSettings>(),
  };

  const makeTable = <T extends { id: string }>(map: Map<string, T>) => ({
    async toArray() {
      return Array.from(map.values());
    },
    async get(id: string) {
      return map.get(id);
    },
    async put(item: T) {
      map.set(item.id, structuredClone(item));
      return item.id;
    },
    async bulkPut(items: T[]) {
      for (const item of items) map.set(item.id, structuredClone(item));
    },
    async clear() {
      map.clear();
    },
  });

  const mockDb = {
    characters: makeTable(store.characters),
    chats: makeTable(store.chats),
    messages: makeTable(store.messages),
    memorySnapshots: makeTable(store.memorySnapshots),
    presets: makeTable(store.presets),
    personas: makeTable(store.personas),
    lorebooks: makeTable(store.lorebooks),
    settings: makeTable(store.settings),
    async transaction(_mode: string, _tables: unknown[], fn: () => Promise<void>) {
      await fn();
    },
  } as unknown as LiteTavernDB;

  return { mockDb, store };
}

describe('Phase 3 著色時隱藏 () 與 "" 外框符號', () => {
  it('hideDelimiters: true 去除 () / （） / "" / “” 外框僅保留內文，false 時保留外框且不改動原文', () => {
    const raw = '（輕輕一笑）「今晚的"秘密"與“約定”別忘囉。」(揮手道別)';

    const hidden = tokenizeRoleplayText(raw, { hideDelimiters: true });
    expect(hidden).toEqual([
      { kind: 'action', text: '輕輕一笑' },
      { kind: 'plain', text: '「今晚的' },
      { kind: 'emphasis', text: '秘密' },
      { kind: 'plain', text: '與' },
      { kind: 'emphasis', text: '約定' },
      { kind: 'plain', text: '別忘囉。」' },
      { kind: 'action', text: '揮手道別' },
    ]);

    const kept = tokenizeRoleplayText(raw, { hideDelimiters: false });
    expect(kept[0]).toEqual({ kind: 'action', text: '（輕輕一笑）' });
    expect(kept[2]).toEqual({ kind: 'emphasis', text: '"秘密"' });

    // RoleplayMarkdown SSR 驗證
    const htmlHidden = renderToStaticMarkup(
      createElement(RoleplayMarkdown, {
        content: raw,
        highlightEnabled: true,
        hideDelimiters: true,
      }),
    );
    expect(htmlHidden).toContain('<span class="rp-action">輕輕一笑</span>');
    expect(htmlHidden).toContain('<span class="rp-emphasis">秘密</span>');
    expect(htmlHidden).not.toContain('（輕輕一笑）');
    expect(htmlHidden).not.toContain('&quot;秘密&quot;');
  });
});

describe('Phase 3 精簡世界書（Lorebook）與 Prompt 注入', () => {
  const charA: Character = {
    id: 'char-a',
    name: '艾莉絲',
    description: '老闆娘',
    personality: '溫和',
    scenario: '酒館',
    firstMes: '歡迎',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    createdAt: 1,
    updatedAt: 1,
  };
  const persona: UserPersona = {
    id: 'u1',
    name: '旅人',
    description: '',
    createdAt: 1,
    updatedAt: 1,
  };
  const preset: Preset = {
    id: 'p1',
    name: '預設',
    mainPrompt: '扮演 {{char}}',
    postHistoryInstructions: '',
    temperature: 0.8,
    topP: 0.95,
    maxTokens: 1024,
    contextWindowMessages: 20,
    stopSequences: [],
    createdAt: 1,
    updatedAt: 1,
  };

  const entries: LorebookEntry[] = [
    {
      id: 'l-const',
      title: '琥珀城曆法',
      content: '此地以 {{char}} 守護的月相紀年。',
      mode: 'constant',
      keywords: [],
      enabled: true,
      scope: 'global',
      characterIds: [],
      order: 10,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'l-kw-hit',
      title: '霜月北境',
      content: '{{user}} 曾聽聞霜月北境長年積雪。',
      mode: 'keyword',
      keywords: ['霜月', '北境'],
      enabled: true,
      scope: 'character',
      characterIds: ['char-a'],
      order: 20,
      createdAt: 2,
      updatedAt: 2,
    },
    {
      id: 'l-kw-other-char',
      title: '專屬他人條目',
      content: '僅套用於 char-b',
      mode: 'constant',
      keywords: [],
      enabled: true,
      scope: 'character',
      characterIds: ['char-b'],
      order: 5,
      createdAt: 3,
      updatedAt: 3,
    },
  ];

  it('常駐型注入區域 1、關鍵字型僅於命中近期對話時注入區域 2，並正確過濾角色綁定', () => {
    const msgNoHit: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['今晚的湯很好喝。'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
    ];

    const builtNoHit = buildPrompt({
      preset,
      character: charA,
      persona,
      messages: msgNoHit,
      lorebookEntries: entries,
      lorebookTriggerWindow: 4,
    });

    // 區域 1 包含常駐世界書且已完成巨集替換，但不含其他角色專屬條目
    expect(builtNoHit.sections.staticPrefix).toContain('# 常駐世界觀');
    expect(builtNoHit.sections.staticPrefix).toContain('此地以 艾莉絲 守護的月相紀年。');
    expect(builtNoHit.sections.staticPrefix).not.toContain('專屬他人條目');
    // 未命中關鍵字時，區域 2 不含觸發世界書
    expect(builtNoHit.sections.dynamicContext).not.toContain('霜月北境');

    const msgHit: Message[] = [
      ...msgNoHit,
      {
        id: 'm2',
        chatId: 'c1',
        role: 'user',
        swipes: ['我想去北境看看。'],
        activeSwipeIndex: 0,
        createdAt: 2,
        order: 1,
      },
    ];

    const builtHit = buildPrompt({
      preset,
      character: charA,
      persona,
      messages: msgHit,
      lorebookEntries: entries,
      lorebookTriggerWindow: 4,
    });

    expect(builtHit.sections.dynamicContext).toContain('[觸發的世界觀設定]');
    expect(builtHit.sections.dynamicContext).toContain('旅人 曾聽聞霜月北境長年積雪。');
    expect(resolveLorebookForPrompt(entries, 'char-a', msgHit, 4).triggeredIds.has('l-kw-hit')).toBe(
      true,
    );
  });

  it('相容匯入 SillyTavern 標準 Lorebook JSON（物件 map 格式）', () => {
    const stJson = JSON.stringify({
      entries: {
        '0': {
          uid: 0,
          key: ['龍族', '古龍'],
          comment: '龍族設定',
          content: '古龍沉睡於山脈深處。',
          constant: false,
          disable: false,
          order: 100,
        },
        '1': {
          uid: 1,
          key: [],
          comment: '世界基礎法則',
          content: '魔法需要代價。',
          constant: true,
          disable: true,
          order: 50,
        },
      },
    });

    const parsed = parseLorebookJson(stJson);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      title: '龍族設定',
      mode: 'keyword',
      keywords: ['龍族', '古龍'],
      enabled: true,
      order: 100,
    });
    expect(parsed[1]).toMatchObject({
      title: '世界基礎法則',
      mode: 'constant',
      enabled: false,
      order: 50,
    });
  });
});

describe('Phase 3 無金鑰純本機備份與合併/覆蓋匯入', () => {
  it('匯出 JSON 絕對不包含任何 API Key、Vertex Project ID 或 Local Base URL', () => {
    const settings = createDefaultSettings();
    settings.gemini.apiKey = 'SUPER_SECRET_GEMINI_KEY_123';
    settings.vertex.apiKey = 'SUPER_SECRET_VERTEX_KEY_456';
    settings.vertex.projectId = 'secret-gcp-project-999';
    settings.local.baseUrl = 'http://127.0.0.1:1234/v1';
    settings.local.apiKey = 'SUPER_SECRET_LOCAL_KEY_789';

    const payload = buildSafeBackupPayload({
      characters: [],
      chats: [],
      messages: [],
      memorySnapshots: [],
      presets: [],
      personas: [],
      lorebooks: [],
      settings,
    });

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('SUPER_SECRET_GEMINI_KEY_123');
    expect(serialized).not.toContain('SUPER_SECRET_VERTEX_KEY_456');
    expect(serialized).not.toContain('secret-gcp-project-999');
    expect(serialized).not.toContain('http://127.0.0.1:1234/v1');
    expect(serialized).not.toContain('SUPER_SECRET_LOCAL_KEY_789');
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('projectId');
    expect(serialized).not.toContain('baseUrl');
  });

  it('驗證合併匯入與覆蓋匯入：覆蓋匯入後本機 API Key 與連線設定必須依然完好無損', async () => {
    const { mockDb, store } = createInMemoryMockDb();

    // 準備本機既有資料與敏感金鑰
    const localSettings = createDefaultSettings();
    localSettings.gemini.apiKey = 'LOCAL_GEMINI_KEY_KEEP_ME';
    localSettings.vertex.apiKey = 'LOCAL_VERTEX_KEY_KEEP_ME';
    localSettings.vertex.projectId = 'local-proj-keep-me';
    localSettings.local.baseUrl = 'http://127.0.0.1:9999/v1';
    await mockDb.settings.put(localSettings);

    await mockDb.characters.put({
      id: 'char-local',
      name: '本機原有角色',
      description: '',
      personality: '',
      scenario: '',
      firstMes: '',
      alternateGreetings: [],
      mesExample: '',
      creatorNotes: '',
      createdAt: 1,
      updatedAt: 1,
    });

    // 建立另一台裝置的備份檔（含自訂閱讀主題與排版偏好）
    const remoteSettings = createDefaultSettings();
    remoteSettings.gemini.apiKey = 'REMOTE_SECRET_MUST_NOT_EXPORT';
    remoteSettings.display.actionTextColor = '#112233';
    remoteSettings.display.theme = 'warm-ink';
    remoteSettings.display.fontFamily = 'serif';
    remoteSettings.display.fontSize = 18;
    remoteSettings.display.lineHeight = 1.9;
    remoteSettings.display.paragraphSpacing = 1.2;
    remoteSettings.display.contentMaxWidth = 960;
    const remoteBackup = buildSafeBackupPayload({
      characters: [
        {
          id: 'char-remote',
          name: '匯入的新角色',
          description: '跨裝置移轉',
          personality: '',
          scenario: '',
          firstMes: '',
          alternateGreetings: [],
          mesExample: '',
          creatorNotes: '',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      chats: [],
      messages: [],
      memorySnapshots: [],
      presets: [],
      personas: [],
      lorebooks: [],
      settings: remoteSettings,
    });

    const serializedRemote = JSON.stringify(remoteBackup);
    expect(serializedRemote).not.toContain('REMOTE_SECRET_MUST_NOT_EXPORT');
    expect(remoteBackup.preferences.display.theme).toBe('warm-ink');
    expect(remoteBackup.preferences.display.fontFamily).toBe('serif');
    expect(remoteBackup.preferences.display.fontSize).toBe(18);
    expect(remoteBackup.preferences.display.lineHeight).toBe(1.9);
    expect(remoteBackup.preferences.display.paragraphSpacing).toBe(1.2);
    expect(remoteBackup.preferences.display.contentMaxWidth).toBe(960);

    const parsed = parseBackupJson(serializedRemote);
    expect(parsed.summary.characters).toBe(1);

    // 1. 合併匯入：同時保留 char-local 與 char-remote，同步閱讀排版偏好且保留本機金鑰
    await importDatabaseBackup(parsed.backup, 'merge', mockDb);
    expect(store.characters.has('char-local')).toBe(true);
    expect(store.characters.has('char-remote')).toBe(true);
    expect(store.settings.get('app')?.display.actionTextColor).toBe('#112233');
    expect(store.settings.get('app')?.display.theme).toBe('warm-ink');
    expect(store.settings.get('app')?.display.fontFamily).toBe('serif');
    expect(store.settings.get('app')?.display.fontSize).toBe(18);
    expect(store.settings.get('app')?.display.lineHeight).toBe(1.9);
    expect(store.settings.get('app')?.display.paragraphSpacing).toBe(1.2);
    expect(store.settings.get('app')?.display.contentMaxWidth).toBe(960);
    expect(store.settings.get('app')?.gemini.apiKey).toBe('LOCAL_GEMINI_KEY_KEEP_ME');

    // 2. 覆蓋匯入：清空 char-local 僅留 char-remote，但本機所有金鑰與端點依然完整保留！
    await importDatabaseBackup(parsed.backup, 'overwrite', mockDb);
    expect(store.characters.has('char-local')).toBe(false);
    expect(store.characters.has('char-remote')).toBe(true);

    const afterOverwrite = store.settings.get('app');
    expect(afterOverwrite?.gemini.apiKey).toBe('LOCAL_GEMINI_KEY_KEEP_ME');
    expect(afterOverwrite?.vertex.apiKey).toBe('LOCAL_VERTEX_KEY_KEEP_ME');
    expect(afterOverwrite?.vertex.projectId).toBe('local-proj-keep-me');
    expect(afterOverwrite?.local.baseUrl).toBe('http://127.0.0.1:9999/v1');

    // 3. exportDatabaseBackup 輸出再次確認不含任何本機金鑰
    const exportedAgain = await exportDatabaseBackup(mockDb);
    expect(JSON.stringify(exportedAgain)).not.toContain('LOCAL_GEMINI_KEY_KEEP_ME');
  });
});

describe('Phase 3 Android 原生 NativeStreamHttp 傳輸層適配', () => {
  afterEach(() => {
    __setTransportTestHooks({ isAndroidNative: null, nativePlugin: null });
  });

  it('支援原生事件即時轉接 SSE 串流、錯誤轉 TransportError 與 AbortSignal 呼叫 cancelStream', async () => {
    const chunkListeners: Array<(e: NativeStreamChunkEvent) => void> = [];
    const endListeners: Array<(e: NativeStreamEndEvent) => void> = [];
    const errorListeners: Array<(e: NativeStreamErrorEvent) => void> = [];
    const cancelledIds: string[] = [];

    const mockPlugin: NativeStreamHttpPluginInterface = {
      async request(opts) {
        if (opts.url.includes('/fail')) {
          return { status: 403, body: '{"error":{"message":"權限不足"}}' };
        }
        return { status: 200, body: '{"ok":true}' };
      },
      async startStream(opts) {
        if (opts.url.includes('/stream-ok')) {
          queueMicrotask(() => {
            for (const fn of chunkListeners) {
              fn({ requestId: opts.requestId, chunk: 'data: {"text":"第一段"}\n\n' });
              fn({ requestId: opts.requestId, chunk: 'data: {"text":"第二段"}\n\n' });
            }
            for (const fn of endListeners) {
              fn({ requestId: opts.requestId });
            }
          });
        }
      },
      async cancelStream(opts) {
        cancelledIds.push(opts.requestId);
      },
      async addListener(eventName: string, listener: (ev: never) => void) {
        if (eventName === 'streamChunk') {
          chunkListeners.push(listener as (e: NativeStreamChunkEvent) => void);
        } else if (eventName === 'streamEnd') {
          endListeners.push(listener as (e: NativeStreamEndEvent) => void);
        } else if (eventName === 'streamError') {
          errorListeners.push(listener as (e: NativeStreamErrorEvent) => void);
        }
        return {
          async remove() {
            // 測試模擬移除監聽
          },
        };
      },
    };

    __setTransportTestHooks({ isAndroidNative: true, nativePlugin: mockPlugin });

    // 1. 非串流正常與錯誤回應
    const jsonRes = await transportFetch({
      url: 'https://aiplatform.googleapis.com/v1/test',
      method: 'GET',
      stream: false,
    });
    expect(await jsonRes.json()).toEqual({ ok: true });

    await expect(
      transportFetch({
        url: 'https://aiplatform.googleapis.com/v1/fail',
        method: 'GET',
        stream: false,
      }),
    ).rejects.toBeInstanceOf(TransportError);

    // 2. 真 SSE 串流逐塊派發與 readSseStream 整合
    const streamRes = await transportFetch({
      url: 'https://aiplatform.googleapis.com/v1/stream-ok',
      method: 'POST',
      body: { contents: [] },
      stream: true,
    });
    const received: string[] = [];
    await readSseStream(streamRes, (data) => received.push(data));
    expect(received).toEqual(['{"text":"第一段"}', '{"text":"第二段"}']);

    // 3. AbortSignal 中斷生成 -> 呼叫原生 cancelStream
    const controller = new AbortController();
    const abortRes = await transportFetch({
      url: 'https://aiplatform.googleapis.com/v1/stream-hang',
      method: 'POST',
      body: { contents: [] },
      stream: true,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 15);
    await expect(readSseStream(abortRes, () => {}, controller.signal)).rejects.toThrow();
    expect(cancelledIds).toHaveLength(1);
  });
});
