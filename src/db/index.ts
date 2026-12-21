import Dexie, { type Table } from 'dexie';
import { isAndroidNative } from '../services/transport';
import type {
  AppSettings,
  Character,
  Chat,
  LorebookEntry,
  MemorySnapshot,
  Message,
  Preset,
  ProviderType,
  ReadingFontFamily,
  ReadingThemeId,
  UserPersona,
} from '../types';

export const DEFAULT_PRESET_ID = 'preset-default-rp';
export const DEFAULT_PERSONA_ID = 'persona-default-user';
export const DEFAULT_CHARACTER_ID = 'char-tavern-keeper';

export const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
] as const;

export const DEFAULT_VERTEX_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
  'gemini-3.8-flash',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-4-neon',
  'gemini-4-hydrogen',
] as const;

export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

export const DEFAULT_OPENAI_MODELS = [
  'gpt-6.3-astra',
  'gpt-6.2-sol',
  'gpt-6.1-terra',
  'gpt-6-luna',
  'gpt-4.1',
  'gpt-4o',
] as const;

export const DEFAULT_CLAUDE_BASE_URL = 'https://api.anthropic.com';

export const DEFAULT_CLAUDE_MODELS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  'claude-fable-5-2',
] as const;

export const DEFAULT_GROK_BASE_URL = 'https://api.x.ai/v1';

export const DEFAULT_GROK_MODELS = [
  'grok-4.7',
  'grok-4.6',
  'grok-4.5',
  'grok-4.3',
  'grok-4.20',
] as const;

export class LiteTavernDB extends Dexie {
  characters!: Table<Character, string>;
  chats!: Table<Chat, string>;
  messages!: Table<Message, string>;
  presets!: Table<Preset, string>;
  personas!: Table<UserPersona, string>;
  settings!: Table<AppSettings, string>;
  memorySnapshots!: Table<MemorySnapshot, string>;
  lorebooks!: Table<LorebookEntry, string>;

  constructor() {
    super('LiteTavernDB');
    this.version(1).stores({
      characters: 'id, name, updatedAt',
      chats: 'id, characterId, updatedAt',
      messages: 'id, chatId, [chatId+order], createdAt',
      presets: 'id, name, updatedAt',
      personas: 'id, name, updatedAt',
      settings: 'id',
    });
    // Phase 2 平滑升級：新增 memorySnapshots，保留所有既有資料表與紀錄
    this.version(2).stores({
      characters: 'id, name, updatedAt',
      chats: 'id, characterId, updatedAt',
      messages: 'id, chatId, [chatId+order], createdAt',
      presets: 'id, name, updatedAt',
      personas: 'id, name, updatedAt',
      settings: 'id',
      memorySnapshots: 'id, chatId, anchorMessageId, [chatId+anchorOrder], updatedAt',
    });
    // Phase 3 平滑升級：新增 lorebooks 世界書資料表，完整保留既有資料
    this.version(3).stores({
      characters: 'id, name, updatedAt',
      chats: 'id, characterId, updatedAt',
      messages: 'id, chatId, [chatId+order], createdAt',
      presets: 'id, name, updatedAt',
      personas: 'id, name, updatedAt',
      settings: 'id',
      memorySnapshots: 'id, chatId, anchorMessageId, [chatId+anchorOrder], updatedAt',
      lorebooks: 'id, mode, scope, order, updatedAt',
    });
  }
}

export const db = new LiteTavernDB();

export const DEFAULT_ACTION_TEXT_COLOR = '#93a4c8';
export const DEFAULT_EMPHASIS_TEXT_COLOR = '#fbbf24';

export const DEFAULT_READING_THEME: ReadingThemeId = 'dark';
export const DEFAULT_READING_FONT_FAMILY: ReadingFontFamily = 'sans';
export const DEFAULT_READING_FONT_SIZE = 15;
export const DEFAULT_READING_LINE_HEIGHT = 1.75;
export const DEFAULT_READING_PARAGRAPH_SPACING = 0.9;
export const DEFAULT_READING_CONTENT_MAX_WIDTH = 820;

export const READING_STYLE_LIMITS = {
  fontSize: { min: 14, max: 22, step: 1 },
  lineHeight: { min: 1.45, max: 2.1, step: 0.05 },
  paragraphSpacing: { min: 0.5, max: 1.5, step: 0.1 },
  contentMaxWidth: { min: 640, max: 1440, step: 40 },
} as const;

const VALID_PROVIDERS: ReadonlySet<string> = new Set<ProviderType>([
  'gemini',
  'vertex',
  'openai',
  'claude',
  'grok',
  'local',
]);

const VALID_READING_THEMES: ReadonlySet<string> = new Set<ReadingThemeId>([
  'dark',
  'warm-ink',
  'midnight-oled',
]);
const VALID_READING_FONTS: ReadonlySet<string> = new Set<ReadingFontFamily>(['sans', 'serif']);

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  decimals = 0,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(max, Math.max(min, value));
  if (decimals <= 0) return Math.round(clamped);
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

export const ROLEPLAY_FORMAT_RULE_SNIPPET =
  '格式約定：使用 ()（或全形（））描寫直接說話以外的動作、神態、心理與場景狀態；台詞以「」包覆，需要加重語氣或強調的關鍵詞使用 "" 標示。';

export function createDefaultPreset(now = Date.now()): Preset {
  return {
    id: DEFAULT_PRESET_ID,
    name: '預設中文角色扮演',
    mainPrompt: [
      '你現在正在進行一場沉浸式互動角色扮演，請完全以 {{char}} 的身分與 {{user}} 對話與互動。',
      '1. 全程使用自然流暢的台灣繁體中文書寫，嚴格貼合 {{char}} 的性格、語氣、背景設定與當下場景氛圍。',
      '2. 故事中所有主要角色皆為成年人；描寫外貌、神態與情感互動時，請以自然、細膩的成熟語彙呈現（例如嬌俏、傲嬌、俏皮、慵懶、清秀、溫軟等），避免任何稚齡感或低齡比喻。',
      '3. 絕對不要代替 {{user}} 發言、決定行動或描寫內心想法，始終將行動主導權留給 {{user}}。',
      '4. 保持劇情連貫與節奏感，細膩刻畫動作、眼神與環境細節，避免制式化或說教口吻。',
      `5. ${ROLEPLAY_FORMAT_RULE_SNIPPET}`,
    ].join('\n'),
    postHistoryInstructions:
      '請以 {{char}} 的視角自然延續上一輪劇情，維持角色一貫性格與台灣繁體中文敘事風格；切勿重複已結案的過往事件，避免低齡比喻，嚴格遵守 () 動作神態、「」台詞、"" 強調詞格式，且絕對不要代替 {{user}} 發言或行動。',
    temperature: 0.9,
    topP: 0.95,
    maxTokens: 8192,
    contextWindowMessages: 20,
    stopSequences: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function createDefaultPersona(now = Date.now()): UserPersona {
  return {
    id: DEFAULT_PERSONA_ID,
    name: '旅人',
    description: '剛推開酒館木門的遠行旅人，神色平靜，帶著些許風塵與好奇心。',
    createdAt: now,
    updatedAt: now,
  };
}

export function createDefaultAppSettings(): AppSettings {
  return {
    id: 'app',
    activeProvider: 'gemini',
    activePresetId: DEFAULT_PRESET_ID,
    activePersonaId: DEFAULT_PERSONA_ID,
    lorebookTriggerWindow: 4,
    gemini: {
      apiKey: '',
      model: 'gemini-2.5-flash',
      safetyMode: 'block_none',
      thinkingMode: 'default',
      thinkingLevel: 'medium',
      thinkingBudget: null,
      includeThoughts: false,
      cachedModels: [],
    },
    vertex: {
      apiKey: '',
      projectId: '',
      region: 'global',
      model: 'gemini-2.5-flash',
      safetyMode: 'block_none',
      thinkingMode: 'default',
      thinkingLevel: 'medium',
      thinkingBudget: null,
      includeThoughts: false,
      cachedModels: [],
      customModels: [],
    },
    openai: {
      apiKey: '',
      baseUrl: DEFAULT_OPENAI_BASE_URL,
      model: 'gpt-6.2-sol',
      reasoningEffort: 'default',
      cachedModels: [],
    },
    claude: {
      apiKey: '',
      baseUrl: DEFAULT_CLAUDE_BASE_URL,
      model: 'claude-sonnet-5-5',
      thinkingMode: 'default',
      thinkingBudget: 4096,
      includeThoughts: false,
      cachedModels: [],
    },
    grok: {
      apiKey: '',
      baseUrl: DEFAULT_GROK_BASE_URL,
      model: 'grok-4.6',
      reasoningEffort: 'default',
      cachedModels: [],
    },
    local: {
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: '',
      reasoningEffort: 'default',
      useSystemRoleForPhi: false,
      strictAlternatingRoles: false,
      cachedModels: [],
    },
    memory: {
      enabled: true,
      autoUpdateEnabled: true,
      updateIntervalTurns: 3,
      modelMode: 'follow_main',
      customProvider: 'gemini',
      customModel: 'gemini-2.5-flash',
      archiveTriggerWindow: 5,
      maxTriggeredArchives: 5,
      semanticArchiveSelectionEnabled: true,
      semanticSelectionTimeoutMs: 4000,
      updaterSystemPrompt: '',
      resolvedGuardrailPrompt: '',
      archiveGuardrailPrompt: '',
    },
    display: {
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
    },
  };
}

/** 向後相容別名，統一指向單一來源 createDefaultAppSettings */
export const createDefaultSettings = createDefaultAppSettings;

export function normalizeAppSettings(stored?: Partial<AppSettings> | null): AppSettings {
  const defaults = createDefaultSettings();
  const merged: AppSettings = stored
    ? {
        ...defaults,
        ...stored,
        id: 'app',
        gemini: { ...defaults.gemini, ...(stored.gemini ?? {}) },
        vertex: { ...defaults.vertex, ...(stored.vertex ?? {}) },
        openai: { ...defaults.openai, ...(stored.openai ?? {}) },
        claude: { ...defaults.claude, ...(stored.claude ?? {}) },
        grok: { ...defaults.grok, ...(stored.grok ?? {}) },
        local: { ...defaults.local, ...(stored.local ?? {}) },
        memory: { ...defaults.memory, ...(stored.memory ?? {}) },
        display: { ...defaults.display, ...(stored.display ?? {}) },
      }
    : defaults;

  if (!VALID_PROVIDERS.has(merged.activeProvider)) {
    merged.activeProvider = defaults.activeProvider;
  }
  if (!VALID_PROVIDERS.has(merged.memory.customProvider)) {
    merged.memory.customProvider = defaults.memory.customProvider;
  }
  if (
    typeof merged.claude.thinkingBudget !== 'number' ||
    !Number.isFinite(merged.claude.thinkingBudget) ||
    merged.claude.thinkingBudget <= 0
  ) {
    merged.claude.thinkingBudget = defaults.claude.thinkingBudget;
  } else {
    merged.claude.thinkingBudget = Math.max(1024, Math.floor(merged.claude.thinkingBudget));
  }

  if (
    typeof merged.memory.semanticSelectionTimeoutMs !== 'number' ||
    !Number.isFinite(merged.memory.semanticSelectionTimeoutMs)
  ) {
    merged.memory.semanticSelectionTimeoutMs = defaults.memory.semanticSelectionTimeoutMs;
  } else {
    merged.memory.semanticSelectionTimeoutMs = Math.min(
      15000,
      Math.max(1000, Math.floor(merged.memory.semanticSelectionTimeoutMs)),
    );
  }
  if (typeof merged.memory.semanticArchiveSelectionEnabled !== 'boolean') {
    merged.memory.semanticArchiveSelectionEnabled = defaults.memory.semanticArchiveSelectionEnabled;
  }

  // 閱讀主題與排版正規化與越界鉗制（向下相容舊版設定）
  if (typeof merged.display.enableRoleplayHighlight !== 'boolean') {
    merged.display.enableRoleplayHighlight = defaults.display.enableRoleplayHighlight;
  }
  if (typeof merged.display.hideHighlightDelimiters !== 'boolean') {
    merged.display.hideHighlightDelimiters = defaults.display.hideHighlightDelimiters;
  }
  if (!VALID_READING_THEMES.has(merged.display.theme)) {
    merged.display.theme = DEFAULT_READING_THEME;
  }
  if (!VALID_READING_FONTS.has(merged.display.fontFamily)) {
    merged.display.fontFamily = DEFAULT_READING_FONT_FAMILY;
  }
  merged.display.fontSize = clampNumber(
    merged.display.fontSize,
    DEFAULT_READING_FONT_SIZE,
    READING_STYLE_LIMITS.fontSize.min,
    READING_STYLE_LIMITS.fontSize.max,
    0,
  );
  merged.display.lineHeight = clampNumber(
    merged.display.lineHeight,
    DEFAULT_READING_LINE_HEIGHT,
    READING_STYLE_LIMITS.lineHeight.min,
    READING_STYLE_LIMITS.lineHeight.max,
    2,
  );
  merged.display.paragraphSpacing = clampNumber(
    merged.display.paragraphSpacing,
    DEFAULT_READING_PARAGRAPH_SPACING,
    READING_STYLE_LIMITS.paragraphSpacing.min,
    READING_STYLE_LIMITS.paragraphSpacing.max,
    2,
  );
  // 0 代表「滿寬（不限版心寬度）」，其餘數值鉗制於 640–1440 px
  merged.display.contentMaxWidth =
    merged.display.contentMaxWidth === 0
      ? 0
      : clampNumber(
          merged.display.contentMaxWidth,
          DEFAULT_READING_CONTENT_MAX_WIDTH,
          READING_STYLE_LIMITS.contentMaxWidth.min,
          READING_STYLE_LIMITS.contentMaxWidth.max,
          0,
        );

  // Android 原生環境僅隱藏本地 LLM，其餘 5 種雲端引擎皆完整可用；若舊設定為 local 則自動安全切回雲端引擎
  if (isAndroidNative()) {
    const cloudFallbackOrder: ProviderType[] = ['gemini', 'vertex', 'openai', 'claude', 'grok'];
    const fallbackProvider: ProviderType =
      cloudFallbackOrder.find((p) => {
        if (p === 'gemini') return Boolean(merged.gemini.apiKey.trim());
        if (p === 'vertex') return Boolean(merged.vertex.apiKey.trim());
        if (p === 'openai') return Boolean(merged.openai.apiKey.trim());
        if (p === 'claude') return Boolean(merged.claude.apiKey.trim());
        if (p === 'grok') return Boolean(merged.grok.apiKey.trim());
        return false;
      }) ?? 'gemini';
    if (merged.activeProvider === 'local') {
      merged.activeProvider = fallbackProvider;
    }
    if (merged.memory.customProvider === 'local') {
      merged.memory.customProvider = fallbackProvider;
    }
  }

  return merged;
}

export function createStarterCharacter(now = Date.now()): Character {
  return {
    id: DEFAULT_CHARACTER_ID,
    name: '艾莉絲',
    description:
      '琥珀酒館的老闆娘，二十餘歲，留著俐落的深栗色短髮，圍著染有淡淡咖啡與橡木香氣的亞麻圍裙。她總能在微暗的油燈下看穿每位旅人的疲憊。',
    personality: '溫和、敏銳、帶點不著痕跡的幽默感，善於傾聽，偶爾會用一杯特調替客人解開煩惱。',
    scenario:
      '細雨綿綿的深夜，巷弄深處的「琥珀酒館」裡壁爐正發出細微的噼啪聲，吧檯後方整齊排列著各式琥珀色玻璃瓶。',
    firstMes:
      '*門上方的黃銅風鈴清脆響了一聲，帶進一縷微涼的雨氣。正在擦拭玻璃杯的艾莉絲抬起眼，朝剛踏入酒館的 {{user}} 露出溫和的笑意。*\n\n「外頭雨下得正大呢，歡迎來到琥珀酒館。先到吧檯邊暖暖身子吧，今晚想喝點什麼，還是單純想找個人說說話？」',
    alternateGreetings: [
      '*壁爐裡的木柴輕輕爆出幾點火星。艾莉絲順手將一杯還冒著白煙的肉桂熱紅酒推到吧檯空位前，偏頭看著剛坐下的 {{user}}。*\n\n「這杯算我請客，{{user}}。看你的神情，今天路上大概遇見了不少故事吧？」',
    ],
    mesExample:
      '<START>\n{{user}}: 這裡平常都開到這麼晚嗎？\n{{char}}: *艾莉絲將擦亮的酒杯倒扣在木架上，嘴角揚起淡淡的弧度。*「總得留一盞燈給還沒找到歸處的旅人呀。只要爐火還沒熄，酒館就不會打烊。」',
    creatorNotes: '內建範例角色，方便首次啟動時直接體驗對話、多開場白切換（Swipe）與 Prompt 檢視。',
    specVersion: 'manual',
    createdAt: now,
    updatedAt: now,
  };
}

export async function ensureDefaultData(): Promise<void> {
  const now = Date.now();
  await db.transaction(
    'rw',
    [db.presets, db.personas, db.settings, db.characters, db.chats, db.messages],
    async () => {
      if ((await db.presets.count()) === 0) {
        await db.presets.add(createDefaultPreset(now));
      }
      if ((await db.personas.count()) === 0) {
        await db.personas.add(createDefaultPersona(now));
      }
      if (!(await db.settings.get('app'))) {
        await db.settings.put(createDefaultSettings());
      }
      if ((await db.characters.count()) === 0) {
        const starter = createStarterCharacter(now);
        await db.characters.add(starter);
        const chatId = crypto.randomUUID();
        await db.chats.add({
          id: chatId,
          characterId: starter.id,
          title: '初次造訪琥珀酒館',
          createdAt: now,
          updatedAt: now,
        });
        const greetings = [starter.firstMes, ...starter.alternateGreetings].filter(Boolean);
        await db.messages.add({
          id: crypto.randomUUID(),
          chatId,
          role: 'assistant',
          swipes: greetings.length > 0 ? greetings : [''],
          activeSwipeIndex: 0,
          createdAt: now,
          order: 0,
        });
      }
    },
  );
}
