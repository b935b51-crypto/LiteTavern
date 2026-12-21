import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const mockDbState = vi.hoisted(() => ({
  settings: new Map<string, AppSettings>(),
  presets: new Map<string, Preset>(),
  characters: new Map<string, Character>(),
  chats: new Map<string, Chat>(),
  messages: new Map<string, Message>(),
  memorySnapshots: new Map<string, MemorySnapshot>(),
  lorebooks: new Map<string, LorebookEntry>(),
  personas: new Map<string, UserPersona>(),
}));

vi.mock('../src/db', async () => {
  const actual = await vi.importActual<typeof import('../src/db')>('../src/db');
  return {
    ...actual,
    db: {
      transaction: async (_mode: string, _tables: unknown[], fn: () => Promise<void>) => {
        await fn();
      },
      settings: {
        put: async (s: AppSettings) => {
          mockDbState.settings.set(s.id, structuredClone(s));
        },
        get: async (id: string) => {
          const v = mockDbState.settings.get(id);
          return v ? structuredClone(v) : undefined;
        },
      },
      presets: {
        get: async (id: string) => {
          const v = mockDbState.presets.get(id);
          return v ? structuredClone(v) : undefined;
        },
        put: async (p: Preset) => {
          mockDbState.presets.set(p.id, structuredClone(p));
        },
        orderBy: () => ({
          reverse: () => ({
            toArray: async () =>
              Array.from(mockDbState.presets.values())
                .sort((a, b) => b.updatedAt - a.updatedAt)
                .map((p) => structuredClone(p)),
          }),
        }),
      },
    },
  };
});

import {
  createDefaultAppSettings,
  createDefaultPersona,
  createDefaultPreset,
  DEFAULT_ACTION_TEXT_COLOR,
  DEFAULT_EMPHASIS_TEXT_COLOR,
  DEFAULT_PRESET_ID,
  DEFAULT_READING_CONTENT_MAX_WIDTH,
  DEFAULT_READING_FONT_FAMILY,
  DEFAULT_READING_FONT_SIZE,
  DEFAULT_READING_LINE_HEIGHT,
  DEFAULT_READING_PARAGRAPH_SPACING,
  DEFAULT_READING_THEME,
  normalizeAppSettings,
} from '../src/db';
import { __setTransportTestHooks } from '../src/services/transport';
import { useTavernStore } from '../src/store/useTavernStore';

describe('resetAllSettingsAndPrompts 一鍵初始化全部設定與提示詞', () => {
  const sampleChar: Character = {
    id: 'char-custom',
    name: '林晚晴',
    description: '書店店長',
    personality: '溫婉細膩',
    scenario: '雨夜舊書店',
    firstMes: '歡迎光臨。',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    createdAt: 100,
    updatedAt: 100,
  };

  const sampleChat: Chat = {
    id: 'chat-custom',
    characterId: 'char-custom',
    title: '雨夜閒談',
    createdAt: 100,
    updatedAt: 100,
  };

  const sampleMessage: Message = {
    id: 'msg-1',
    chatId: 'chat-custom',
    role: 'user',
    swipes: ['晚安，今天有推薦的書嗎？'],
    activeSwipeIndex: 0,
    createdAt: 101,
    order: 0,
  };

  const sampleSnapshot: MemorySnapshot = {
    id: 'snap-1',
    chatId: 'chat-custom',
    anchorMessageId: 'msg-1',
    anchorSwipeIndex: 0,
    anchorOrder: 0,
    source: 'auto',
    state: {
      currentScene: { time: '深夜', location: '舊書店', situation: '聊天中' },
      characters: [],
      activeArcs: [],
      resolvedMilestones: [],
      archive: [],
    },
    createdAt: 102,
    updatedAt: 102,
  };

  const sampleLorebook: LorebookEntry = {
    id: 'lore-1',
    title: '舊書店背景',
    content: '位於巷弄轉角的木造書店。',
    mode: 'constant',
    keywords: [],
    enabled: true,
    scope: 'global',
    characterIds: [],
    order: 0,
    createdAt: 100,
    updatedAt: 100,
  };

  const samplePersona: UserPersona = {
    ...createDefaultPersona(100),
    id: 'persona-custom',
    name: '青嵐',
    description: '常來借書的建築師。',
  };

  const customPreset: Preset = {
    id: 'preset-user-custom',
    name: '我的自訂預設集',
    mainPrompt: '自訂敘事風格',
    postHistoryInstructions: '自訂尾端提示',
    temperature: 1.2,
    topP: 0.8,
    maxTokens: 4096,
    contextWindowMessages: 12,
    stopSequences: ['END'],
    createdAt: 50,
    updatedAt: 200,
  };

  const messedUpDefaultPreset: Preset = {
    id: DEFAULT_PRESET_ID,
    name: '被改壞的預設集',
    mainPrompt: '亂改的系統提示詞',
    postHistoryInstructions: '亂改的 PHI',
    temperature: 1.8,
    topP: 0.5,
    maxTokens: 512,
    contextWindowMessages: 4,
    stopSequences: ['STOP'],
    createdAt: 10,
    updatedAt: 150,
  };

  function seedDirtyStore(): AppSettings {
    const dirty: AppSettings = {
      id: 'app',
      activeProvider: 'vertex',
      activePresetId: customPreset.id,
      activePersonaId: samplePersona.id,
      lorebookTriggerWindow: 12,
      gemini: {
        apiKey: 'AIza-secret-gemini-key',
        model: 'gemini-3-flash-preview',
        safetyMode: 'default',
        thinkingMode: 'level',
        thinkingLevel: 'high',
        thinkingBudget: 4096,
        includeThoughts: true,
        cachedModels: [{ id: 'gemini-3-flash-preview', displayName: 'Gemini 3 Flash' }],
      },
      vertex: {
        apiKey: 'vertex-secret-key',
        projectId: 'my-secret-gcp-project',
        region: 'us-central1',
        model: 'gemini-3.8-flash',
        safetyMode: 'off',
        thinkingMode: 'budget',
        thinkingLevel: 'xhigh',
        thinkingBudget: 8192,
        includeThoughts: true,
        cachedModels: [{ id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' }],
        customModels: ['gemini-4-carbon'],
      },
      openai: {
        apiKey: 'sk-openai-secret-1234567890abcdef',
        baseUrl: 'https://custom-openai.example.com/v1',
        model: 'gpt-6.3-astra',
        reasoningEffort: 'high',
        cachedModels: [{ id: 'gpt-6.3-astra', displayName: 'gpt-6.3-astra' }],
      },
      claude: {
        apiKey: 'sk-ant-secret-1234567890abcdef',
        baseUrl: 'https://custom-claude.example.com',
        model: 'claude-opus-5-5',
        thinkingMode: 'budget',
        thinkingBudget: 8192,
        includeThoughts: true,
        cachedModels: [{ id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5' }],
      },
      grok: {
        apiKey: 'xai-secret-1234567890abcdef',
        baseUrl: 'https://api.grok.com/v1',
        model: 'grok-4.7',
        reasoningEffort: 'high',
        cachedModels: [{ id: 'grok-4.7', displayName: 'grok-4.7' }],
      },
      local: {
        baseUrl: 'http://127.0.0.1:1234/v1',
        apiKey: 'local-secret-token',
        model: 'qwen3-32b',
        reasoningEffort: 'high',
        useSystemRoleForPhi: true,
        strictAlternatingRoles: true,
        cachedModels: [{ id: 'qwen3-32b' }],
      },
      memory: {
        enabled: false,
        autoUpdateEnabled: false,
        updateIntervalTurns: 8,
        modelMode: 'custom',
        customProvider: 'vertex',
        customModel: 'gemini-3.8-flash',
        archiveTriggerWindow: 9,
        maxTriggeredArchives: 7,
        semanticArchiveSelectionEnabled: false,
        semanticSelectionTimeoutMs: 2500,
        updaterSystemPrompt: '自訂背景更新提示詞',
        resolvedGuardrailPrompt: '自訂結案約束語',
        archiveGuardrailPrompt: '自訂歸檔約束語',
      },
      display: {
        enableRoleplayHighlight: false,
        hideHighlightDelimiters: false,
        actionTextColor: '#ff0000',
        emphasisTextColor: '#00ff00',
        theme: 'warm-ink',
        fontFamily: 'serif',
        fontSize: 20,
        lineHeight: 2.0,
        paragraphSpacing: 1.4,
        contentMaxWidth: 960,
      },
    };

    mockDbState.settings.set('app', structuredClone(dirty));
    mockDbState.presets.set(messedUpDefaultPreset.id, structuredClone(messedUpDefaultPreset));
    mockDbState.presets.set(customPreset.id, structuredClone(customPreset));
    mockDbState.characters.set(sampleChar.id, structuredClone(sampleChar));
    mockDbState.chats.set(sampleChat.id, structuredClone(sampleChat));
    mockDbState.messages.set(sampleMessage.id, structuredClone(sampleMessage));
    mockDbState.memorySnapshots.set(sampleSnapshot.id, structuredClone(sampleSnapshot));
    mockDbState.lorebooks.set(sampleLorebook.id, structuredClone(sampleLorebook));
    mockDbState.personas.set(samplePersona.id, structuredClone(samplePersona));

    useTavernStore.setState({
      initialized: true,
      characters: [sampleChar],
      chats: [sampleChat],
      messages: [sampleMessage],
      memorySnapshots: [sampleSnapshot],
      lorebooks: [sampleLorebook],
      presets: [customPreset, messedUpDefaultPreset],
      personas: [samplePersona],
      settings: structuredClone(dirty),
      activeCharacterId: sampleChar.id,
      activeChatId: sampleChat.id,
      isGenerating: false,
      generatingMessageId: null,
      abortController: null,
      errorBanner: '舊錯誤訊息',
    });

    return dirty;
  }

  beforeEach(() => {
    mockDbState.settings.clear();
    mockDbState.presets.clear();
    mockDbState.characters.clear();
    mockDbState.chats.clear();
    mockDbState.messages.clear();
    mockDbState.memorySnapshots.clear();
    mockDbState.lorebooks.clear();
    mockDbState.personas.clear();
    __setTransportTestHooks({ isAndroidNative: null });
  });

  afterEach(() => {
    __setTransportTestHooks({ isAndroidNative: null });
  });

  it('出廠預設集符合乾淨繁中、成年正向描寫、無黑名單字眼與合理採樣參數規範', () => {
    const preset = createDefaultPreset(123);
    expect(preset.id).toBe(DEFAULT_PRESET_ID);
    expect(preset.temperature).toBe(0.9);
    expect(preset.topP).toBe(0.95);
    expect(preset.maxTokens).toBe(8192);
    expect(preset.contextWindowMessages).toBe(20);
    expect(preset.stopSequences).toEqual([]);
    expect(preset.mainPrompt).toContain('台灣繁體中文');
    expect(preset.mainPrompt).toContain('成年人');
    expect(preset.mainPrompt).toContain('{{user}}');
    expect(preset.mainPrompt).toContain('()');
    expect(preset.mainPrompt).toContain('「」');
    expect(preset.mainPrompt).toContain('""');
    expect(preset.mainPrompt.toLowerCase()).not.toContain('adult fiction');
    expect(preset.mainPrompt.toLowerCase()).not.toContain('jailbreak');
    expect(preset.postHistoryInstructions).toContain('{{user}}');
    expect(preset.postHistoryInstructions).toContain('已結案');
  });

  it('預設初始化（clearApiKeys=false）完整還原偏好與提示詞、重建預設集，同時保留金鑰與所有創作資料', async () => {
    seedDirtyStore();

    await useTavernStore.getState().resetAllSettingsAndPrompts();

    const state = useTavernStore.getState();
    const defaults = createDefaultAppSettings();
    const factoryPreset = createDefaultPreset();

    // 1. 所有偏好、顯示（含閱讀主題與排版）、思考、本地相容與三段記憶提示詞皆還原為出廠預設
    expect(state.settings.display).toEqual({
      enableRoleplayHighlight: true,
      hideHighlightDelimiters: true,
      actionTextColor: DEFAULT_ACTION_TEXT_COLOR,
      emphasisTextColor: DEFAULT_EMPHASIS_TEXT_COLOR,
      theme: DEFAULT_READING_THEME,
      fontFamily: DEFAULT_READING_FONT_FAMILY,
      fontSize: DEFAULT_READING_FONT_SIZE,
      lineHeight: DEFAULT_READING_LINE_HEIGHT,
      paragraphSpacing: DEFAULT_READING_PARAGRAPH_SPACING,
      contentMaxWidth: DEFAULT_READING_CONTENT_MAX_WIDTH,
    });
    expect(state.settings.lorebookTriggerWindow).toBe(defaults.lorebookTriggerWindow);
    expect(state.settings.memory).toEqual(defaults.memory);
    expect(state.settings.memory.updaterSystemPrompt).toBe('');
    expect(state.settings.memory.resolvedGuardrailPrompt).toBe('');
    expect(state.settings.memory.archiveGuardrailPrompt).toBe('');

    expect(state.settings.gemini.safetyMode).toBe(defaults.gemini.safetyMode);
    expect(state.settings.gemini.thinkingMode).toBe('default');
    expect(state.settings.gemini.thinkingLevel).toBe('medium');
    expect(state.settings.gemini.thinkingBudget).toBeNull();
    expect(state.settings.gemini.includeThoughts).toBe(false);

    expect(state.settings.vertex.safetyMode).toBe(defaults.vertex.safetyMode);
    expect(state.settings.vertex.thinkingMode).toBe('default');
    expect(state.settings.vertex.thinkingLevel).toBe('medium');
    expect(state.settings.vertex.thinkingBudget).toBeNull();
    expect(state.settings.vertex.includeThoughts).toBe(false);

    expect(state.settings.local.reasoningEffort).toBe('default');
    expect(state.settings.local.useSystemRoleForPhi).toBe(false);
    expect(state.settings.local.strictAlternatingRoles).toBe(false);

    expect(state.settings.openai.reasoningEffort).toBe('default');
    expect(state.settings.claude.thinkingMode).toBe('default');
    expect(state.settings.claude.thinkingBudget).toBe(4096);
    expect(state.settings.claude.includeThoughts).toBe(false);
    expect(state.settings.grok.reasoningEffort).toBe('default');

    // 2. 6 大引擎金鑰、Project ID、自訂 Base URL、模型選擇與模型快取完好無損
    expect(state.settings.activeProvider).toBe('vertex');
    expect(state.settings.gemini.apiKey).toBe('AIza-secret-gemini-key');
    expect(state.settings.gemini.model).toBe('gemini-3-flash-preview');
    expect(state.settings.gemini.cachedModels).toHaveLength(1);
    expect(state.settings.vertex.apiKey).toBe('vertex-secret-key');
    expect(state.settings.vertex.projectId).toBe('my-secret-gcp-project');
    expect(state.settings.vertex.region).toBe('us-central1');
    expect(state.settings.vertex.model).toBe('gemini-3.8-flash');
    expect(state.settings.vertex.customModels).toEqual(['gemini-4-carbon']);
    expect(state.settings.openai.apiKey).toBe('sk-openai-secret-1234567890abcdef');
    expect(state.settings.openai.baseUrl).toBe('https://custom-openai.example.com/v1');
    expect(state.settings.openai.model).toBe('gpt-6.3-astra');
    expect(state.settings.openai.cachedModels).toHaveLength(1);
    expect(state.settings.claude.apiKey).toBe('sk-ant-secret-1234567890abcdef');
    expect(state.settings.claude.baseUrl).toBe('https://custom-claude.example.com');
    expect(state.settings.claude.model).toBe('claude-opus-5-5');
    expect(state.settings.claude.cachedModels).toHaveLength(1);
    expect(state.settings.grok.apiKey).toBe('xai-secret-1234567890abcdef');
    expect(state.settings.grok.baseUrl).toBe('https://api.grok.com/v1');
    expect(state.settings.grok.model).toBe('grok-4.7');
    expect(state.settings.grok.cachedModels).toHaveLength(1);
    expect(state.settings.local.baseUrl).toBe('http://127.0.0.1:1234/v1');
    expect(state.settings.local.apiKey).toBe('local-secret-token');
    expect(state.settings.local.model).toBe('qwen3-32b');
    expect(state.settings.local.cachedModels).toHaveLength(1);

    // 3. preset-default-rp 還原並切回啟用；自訂預設集完整保留
    expect(state.settings.activePresetId).toBe(DEFAULT_PRESET_ID);
    const restoredPreset = state.presets.find((p) => p.id === DEFAULT_PRESET_ID);
    expect(restoredPreset).toBeDefined();
    expect(restoredPreset?.mainPrompt).toBe(factoryPreset.mainPrompt);
    expect(restoredPreset?.postHistoryInstructions).toBe(factoryPreset.postHistoryInstructions);
    expect(restoredPreset?.maxTokens).toBe(8192);
    expect(restoredPreset?.temperature).toBe(0.9);
    expect(state.presets.find((p) => p.id === customPreset.id)?.name).toBe('我的自訂預設集');

    // 4. 寫入 DB 與所有創作資料完整保留
    expect(mockDbState.settings.get('app')).toEqual(state.settings);
    expect(state.characters).toEqual([sampleChar]);
    expect(state.chats).toEqual([sampleChat]);
    expect(state.messages).toEqual([sampleMessage]);
    expect(state.memorySnapshots).toEqual([sampleSnapshot]);
    expect(state.lorebooks).toEqual([sampleLorebook]);
    expect(state.personas).toEqual([samplePersona]);
    expect(state.settings.activePersonaId).toBe(samplePersona.id);
    expect(state.errorBanner).toBeNull();
  });

  it('當 preset-default-rp 曾被刪除時也能自動重新建立，且 clearApiKeys=true 時清空全部金鑰與連線設定', async () => {
    seedDirtyStore();
    mockDbState.presets.delete(DEFAULT_PRESET_ID);
    useTavernStore.setState({ presets: [customPreset] });

    await useTavernStore.getState().resetAllSettingsAndPrompts({ clearApiKeys: true });

    const state = useTavernStore.getState();
    const defaults = createDefaultAppSettings();

    expect(state.settings.activeProvider).toBe('gemini');
    expect(state.settings.gemini.apiKey).toBe('');
    expect(state.settings.gemini.model).toBe(defaults.gemini.model);
    expect(state.settings.gemini.cachedModels).toEqual([]);
    expect(state.settings.vertex.apiKey).toBe('');
    expect(state.settings.vertex.projectId).toBe('');
    expect(state.settings.vertex.region).toBe('global');
    expect(state.settings.vertex.customModels).toEqual([]);
    expect(state.settings.openai.apiKey).toBe('');
    expect(state.settings.openai.baseUrl).toBe(defaults.openai.baseUrl);
    expect(state.settings.openai.model).toBe(defaults.openai.model);
    expect(state.settings.openai.cachedModels).toEqual([]);
    expect(state.settings.claude.apiKey).toBe('');
    expect(state.settings.claude.baseUrl).toBe(defaults.claude.baseUrl);
    expect(state.settings.claude.model).toBe(defaults.claude.model);
    expect(state.settings.claude.cachedModels).toEqual([]);
    expect(state.settings.grok.apiKey).toBe('');
    expect(state.settings.grok.baseUrl).toBe(defaults.grok.baseUrl);
    expect(state.settings.grok.model).toBe(defaults.grok.model);
    expect(state.settings.grok.cachedModels).toEqual([]);
    expect(state.settings.local.baseUrl).toBe(defaults.local.baseUrl);
    expect(state.settings.local.apiKey).toBe('');
    expect(state.settings.local.model).toBe('');

    // 重新建立 preset-default-rp 並保留自訂預設集與所有創作資料
    expect(state.settings.activePresetId).toBe(DEFAULT_PRESET_ID);
    expect(state.presets.some((p) => p.id === DEFAULT_PRESET_ID)).toBe(true);
    expect(state.presets.some((p) => p.id === customPreset.id)).toBe(true);
    expect(state.characters).toHaveLength(1);
    expect(state.chats).toHaveLength(1);
    expect(state.messages).toHaveLength(1);
    expect(state.memorySnapshots).toHaveLength(1);
    expect(state.lorebooks).toHaveLength(1);
    expect(state.personas).toHaveLength(1);
  });

  it('Android 原生環境下即使保留連線設定，local 引擎仍會安全轉回合法雲端引擎', async () => {
    seedDirtyStore();
    useTavernStore.setState((curr) => ({
      settings: { ...curr.settings, activeProvider: 'local' },
    }));
    __setTransportTestHooks({ isAndroidNative: true });

    await useTavernStore.getState().resetAllSettingsAndPrompts({ clearApiKeys: false });

    expect(useTavernStore.getState().settings.activeProvider).toBe('gemini');
  });

  it('normalizeAppSettings 對舊版設定補齊閱讀主題與排版預設，並正確鉗制越界與非法數值', () => {
    // 1. 模擬不含新欄位的舊版設定
    const legacyNormalized = normalizeAppSettings({
      display: {
        enableRoleplayHighlight: false,
        hideHighlightDelimiters: false,
        actionTextColor: '#123456',
        emphasisTextColor: '#abcdef',
      } as unknown as AppSettings['display'],
    });
    expect(legacyNormalized.display).toEqual({
      enableRoleplayHighlight: false,
      hideHighlightDelimiters: false,
      actionTextColor: '#123456',
      emphasisTextColor: '#abcdef',
      theme: 'dark',
      fontFamily: 'sans',
      fontSize: 15,
      lineHeight: 1.75,
      paragraphSpacing: 0.9,
      contentMaxWidth: 820,
    });

    // 2. 越界與非法值鉗制（上限與下限）
    const clampedHigh = normalizeAppSettings({
      display: {
        enableRoleplayHighlight: true,
        hideHighlightDelimiters: true,
        actionTextColor: DEFAULT_ACTION_TEXT_COLOR,
        emphasisTextColor: DEFAULT_EMPHASIS_TEXT_COLOR,
        theme: 'invalid-theme' as AppSettings['display']['theme'],
        fontFamily: 'comic' as AppSettings['display']['fontFamily'],
        fontSize: 99,
        lineHeight: 5.5,
        paragraphSpacing: 9.9,
        contentMaxWidth: 3000,
      },
    });
    expect(clampedHigh.display.theme).toBe('dark');
    expect(clampedHigh.display.fontFamily).toBe('sans');
    expect(clampedHigh.display.fontSize).toBe(22);
    expect(clampedHigh.display.lineHeight).toBe(2.1);
    expect(clampedHigh.display.paragraphSpacing).toBe(1.5);
    expect(clampedHigh.display.contentMaxWidth).toBe(1440);

    // 3. contentMaxWidth === 0 代表滿寬（不限制版心寬度），必須原樣保留
    const fullWidth = normalizeAppSettings({
      display: {
        ...createDefaultAppSettings().display,
        contentMaxWidth: 0,
      },
    });
    expect(fullWidth.display.contentMaxWidth).toBe(0);

    const clampedLow = normalizeAppSettings({
      display: {
        enableRoleplayHighlight: true,
        hideHighlightDelimiters: true,
        actionTextColor: DEFAULT_ACTION_TEXT_COLOR,
        emphasisTextColor: DEFAULT_EMPHASIS_TEXT_COLOR,
        theme: 'warm-ink',
        fontFamily: 'serif',
        fontSize: 8,
        lineHeight: 0.5,
        paragraphSpacing: 0.1,
        contentMaxWidth: 200,
      },
    });
    expect(clampedLow.display.theme).toBe('warm-ink');
    expect(clampedLow.display.fontFamily).toBe('serif');
    expect(clampedLow.display.fontSize).toBe(14);
    expect(clampedLow.display.lineHeight).toBe(1.45);
    expect(clampedLow.display.paragraphSpacing).toBe(0.5);
    expect(clampedLow.display.contentMaxWidth).toBe(640);
  });
});
