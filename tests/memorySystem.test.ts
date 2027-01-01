import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultAppSettings, normalizeAppSettings } from '../src/db';
import {
  selectSemanticArchiveIds,
  SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS,
} from '../src/services/memoryArchiveSelector';
import {
  cloneSnapshotsForBranch,
  countNewTurnsSinceSnapshot,
  createEmptyMemoryState,
  DEFAULT_MEMORY_ARCHIVE_GUARDRAIL,
  extractAndParseMemoryJson,
  extractAndParseMemoryUpdate,
  formatDynamicMemoryBlock,
  mergeWithLockedEntries,
  resolveActiveMemorySnapshot,
  resolveTriggeredArchives,
} from '../src/services/memoryService';
import {
  buildLowCostGoogleThinkingConfig,
  buildMemoryGoogleRequestBody,
  DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
  MEMORY_MAX_TOKENS_TRUNCATED_ERROR,
  MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS,
  MEMORY_UPDATER_LOCAL_MAX_OUTPUT_TOKENS,
  MEMORY_UPDATER_MAX_OUTPUT_TOKENS,
  MemoryUpdateError,
  runBackgroundMemoryUpdate,
} from '../src/services/memoryUpdater';
import { buildPrompt } from '../src/services/promptBuilder';
import { getDefaultVertexModelOptions } from '../src/services/providers';
import type {
  Character,
  DynamicMemoryState,
  MemorySnapshot,
  Message,
  Preset,
  UserPersona,
} from '../src/types';

const sampleCharacter: Character = {
  id: 'char-1',
  name: '艾莉絲',
  description: '琥珀酒館老闆娘。',
  personality: '溫柔敏銳',
  scenario: '雨夜酒館',
  firstMes: '歡迎光臨。',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  createdAt: 1,
  updatedAt: 1,
};

const samplePersona: UserPersona = {
  id: 'user-1',
  name: '阿明',
  description: '旅人。',
  createdAt: 1,
  updatedAt: 1,
};

const samplePreset: Preset = {
  id: 'preset-1',
  name: '測試預設',
  mainPrompt: '你正在扮演 {{char}} 與 {{user}} 對話。',
  postHistoryInstructions: '保持自然互動。',
  temperature: 0.9,
  topP: 0.95,
  maxTokens: 1024,
  contextWindowMessages: 20,
  stopSequences: [],
  createdAt: 1,
  updatedAt: 1,
};

function makeState(location: string): DynamicMemoryState {
  return {
    currentScene: { time: '深夜', location, situation: '對談中' },
    characters: [
      {
        name: '艾莉絲',
        relationshipToUser: '信任的熟客',
        personalityEvolution: '卸下防備',
        currentEmotionalState: '放鬆',
        knownFactsAboutUser: '常年在外旅行',
      },
    ],
    activeArcs: [{ id: 'arc-1', title: '尋找失落的懷錶', status: '已有線索' }],
    resolvedMilestones: [
      {
        id: 'ms-1',
        summary: '雙方解開過去的誤會並恢復信任',
        impact: '艾莉絲對 {{user}} 態度明顯柔和',
      },
    ],
    archive: [],
  };
}

describe('Phase 2 快照回溯、截斷倒帶與分支深拷貝', () => {
  const messages: Message[] = [
    {
      id: 'm1',
      chatId: 'chat-a',
      role: 'user',
      swipes: ['你好'],
      activeSwipeIndex: 0,
      createdAt: 1,
      order: 0,
    },
    {
      id: 'm2',
      chatId: 'chat-a',
      role: 'assistant',
      swipes: ['留在吧檯聊一下吧。', '我們一起去後院看雨吧。'],
      activeSwipeIndex: 0,
      createdAt: 2,
      order: 1,
    },
    {
      id: 'm3',
      chatId: 'chat-a',
      role: 'user',
      swipes: ['好主意。'],
      activeSwipeIndex: 0,
      createdAt: 3,
      order: 2,
    },
    {
      id: 'm4',
      chatId: 'chat-a',
      role: 'assistant',
      swipes: ['分支 A 的展開', '分支 B 的展開'],
      activeSwipeIndex: 0,
      createdAt: 4,
      order: 3,
    },
  ];

  const snapshots: MemorySnapshot[] = [
    {
      id: 'snap-1',
      chatId: 'chat-a',
      anchorMessageId: 'm2',
      anchorSwipeIndex: 0,
      anchorOrder: 1,
      source: 'auto',
      state: makeState('吧檯'),
      createdAt: 10,
      updatedAt: 10,
    },
    {
      id: 'snap-2',
      chatId: 'chat-a',
      anchorMessageId: 'm4',
      anchorSwipeIndex: 0,
      anchorOrder: 3,
      source: 'auto',
      state: makeState('酒館二樓密室'),
      createdAt: 20,
      updatedAt: 20,
    },
  ];

  it('Swipe 切換時自動失效平行宇宙快照並倒帶回更早節點', () => {
    // 原本 m4 在 swipe 0 -> 命中 snap-2
    expect(resolveActiveMemorySnapshot(messages, snapshots)?.id).toBe('snap-2');

    // 使用者將 m4 切換成 swipe 1（重骰新版本）-> snap-2 失效，自動倒帶回 snap-1
    const swipedMessages = messages.map((m) =>
      m.id === 'm4' ? { ...m, activeSwipeIndex: 1 } : m,
    );
    const active = resolveActiveMemorySnapshot(swipedMessages, snapshots);
    expect(active?.id).toBe('snap-1');
    expect(active?.state.currentScene.location).toBe('吧檯');
  });

  it('截斷刪除後方訊息與對應快照後自動倒帶至更早有效節點', () => {
    const truncatedMessages = messages.slice(0, 2);
    const remainingSnapshots = snapshots.filter((s) => s.anchorMessageId !== 'm4');
    const active = resolveActiveMemorySnapshot(truncatedMessages, remainingSnapshots);
    expect(active?.id).toBe('snap-1');
    expect(countNewTurnsSinceSnapshot(messages, active)).toBe(1);
  });

  it('建立對話分支時深拷貝快照並正確重映射 chatId 與 anchorMessageId', () => {
    const idMap = new Map<string, string>([
      ['m1', 'branch-m1'],
      ['m2', 'branch-m2'],
    ]);
    const cloned = cloneSnapshotsForBranch(snapshots, idMap, 'chat-branch');

    // 只保留截至目標節點（m2）內的快照，m4 的快照不應被帶入
    expect(cloned).toHaveLength(1);
    expect(cloned[0].chatId).toBe('chat-branch');
    expect(cloned[0].anchorMessageId).toBe('branch-m2');
    expect(cloned[0].id).not.toBe('snap-1');

    // 驗證深拷貝隔離：修改分支記憶不會汙染原快照
    cloned[0].state.currentScene.location = '港口碼頭';
    expect(snapshots[0].state.currentScene.location).toBe('吧檯');
  });
});

describe('Phase 2 寬容 JSON 提取與硬性鎖定保護', () => {
  it('自動剝離 <think> 與 Markdown json 圍欄並正確解析正規化', () => {
    const rawLlmOutput = `<think>先分析這段對話，玩家和艾莉絲已經和好。</think>
以下是更新後的記憶：
\`\`\`json
{
  "currentScene": { "time": "清晨", "location": "酒館門口", "situation": "道別" },
  "characters": [
    {
      "name": "艾莉絲",
      "relationshipToUser": "摯友",
      "personalityEvolution": "坦率許多",
      "currentEmotionalState": "略帶不捨",
      "knownFactsAboutUser": "即將前往北境"
    }
  ],
  "activeArcs": [{ "id": "arc-2", "title": "北境書信約定", "status": "剛定下約定" }],
  "resolvedMilestones": [{ "id": "ms-1", "summary": "解開誤會", "impact": "彼此完全信任" }],
  "archive": []
}
\`\`\`
以上為結果。`;

    const parsed = extractAndParseMemoryJson(rawLlmOutput);
    expect(parsed.currentScene.location).toBe('酒館門口');
    expect(parsed.characters[0].relationshipToUser).toBe('摯友');
    expect(parsed.activeArcs[0].id).toBe('arc-2');
    expect(parsed.resolvedMilestones[0].summary).toBe('解開誤會');
  });

  it('回傳非法非 JSON 內容時拋出錯誤，絕不靜默清空原記憶', () => {
    expect(() => extractAndParseMemoryJson('抱歉，我無法處理這個請求。')).toThrow(
      '合法 JSON',
    );
    expect(() => extractAndParseMemoryJson('{"unrelated": true}')).toThrow('必要欄位');
  });

  it('mergeWithLockedEntries 強制保護所有 locked: true 條目不被 AI 改寫或刪除', () => {
    const prev: DynamicMemoryState = {
      currentScene: { time: '夜', location: '吧檯', situation: '舊狀態' },
      characters: [
        {
          name: '艾莉絲',
          relationshipToUser: '鎖定關係：生死之交',
          personalityEvolution: '鎖定性格',
          currentEmotionalState: '鎖定情緒',
          knownFactsAboutUser: '鎖定認知',
          locked: true,
        },
        {
          name: '老酒保',
          relationshipToUser: '點頭之交',
          personalityEvolution: '無',
          currentEmotionalState: '平靜',
          knownFactsAboutUser: '新客人',
        },
      ],
      activeArcs: [
        { id: 'arc-lock', title: '不可改動的秘密約定', status: '鎖定進度', locked: true },
      ],
      resolvedMilestones: [
        { id: 'ms-lock', summary: '鎖定的重大轉折', impact: '永久影響', locked: true },
      ],
      archive: [
        {
          id: 'arch-lock',
          title: '鎖定歸檔',
          keywords: ['古鐘'],
          summary: '鎖定摘要',
          createdAtOrder: 2,
          locked: true,
        },
        {
          id: 'arch-pin',
          title: '已釘選歸檔',
          keywords: ['徽章'],
          summary: '原始摘要',
          createdAtOrder: 3,
          pinned: true,
        },
      ],
    };

    // 模擬 AI 嘗試竄改艾莉絲並刪除所有鎖定條目
    const aiReturned: DynamicMemoryState = {
      currentScene: { time: '清晨', location: '廣場', situation: '出發' },
      characters: [
        {
          name: '艾莉絲',
          relationshipToUser: '陌生人（被 AI 誤改）',
          personalityEvolution: '冷漠',
          currentEmotionalState: '生氣',
          knownFactsAboutUser: '未知',
        },
        {
          name: '老酒保',
          relationshipToUser: '熟識朋友',
          personalityEvolution: '變得健談',
          currentEmotionalState: '開心',
          knownFactsAboutUser: '常點熱紅酒',
        },
      ],
      activeArcs: [{ id: 'arc-new', title: '新支線', status: '剛開啟' }],
      resolvedMilestones: [],
      archive: [
        {
          id: 'arch-pin',
          title: '已釘選歸檔',
          keywords: ['徽章'],
          summary: '更新後摘要',
          createdAtOrder: 3,
        },
      ],
    };

    const merged = mergeWithLockedEntries(prev, aiReturned);

    // 場景與未鎖定角色正常更新
    expect(merged.currentScene.location).toBe('廣場');
    expect(merged.characters.find((c) => c.name === '老酒保')?.relationshipToUser).toBe('熟識朋友');

    // 所有 locked: true 條目強制保留原值
    const lockedChar = merged.characters.find((c) => c.name === '艾莉絲');
    expect(lockedChar?.relationshipToUser).toBe('鎖定關係：生死之交');
    expect(lockedChar?.locked).toBe(true);
    expect(merged.activeArcs.some((a) => a.id === 'arc-lock' && a.locked)).toBe(true);
    expect(merged.activeArcs.some((a) => a.id === 'arc-new')).toBe(true);
    expect(merged.resolvedMilestones).toHaveLength(1);
    expect(merged.resolvedMilestones[0].id).toBe('ms-lock');
    expect(merged.archive.some((e) => e.id === 'arch-lock' && e.locked)).toBe(true);
    // 既有 pinned 狀態亦應保留
    expect(merged.archive.find((e) => e.id === 'arch-pin')?.pinned).toBe(true);
  });
});

describe('Phase 2 防重複注入、區域 2 位置與第三層關鍵字喚起', () => {
  it('空記憶完全不注入任何多餘字元', () => {
    const block = formatDynamicMemoryBlock(createEmptyMemoryState(), []);
    expect(block).toBe('');
  });

  it('正確將動態記憶置於區域 2（靜態前綴之後）、含防重複指令，並依關鍵字與 pinned 喚起歸檔', () => {
    const memoryState: DynamicMemoryState = {
      ...makeState('琥珀酒館'),
      archive: [
        {
          id: 'arch-1',
          title: '雪山救難往事',
          keywords: ['暴風雪', '銀色吊墜'],
          summary: '三年前在北境雪山合力脫險。',
          createdAtOrder: 1,
        },
        {
          id: 'arch-2',
          title: '王城通緝令',
          keywords: ['王城', '騎士團'],
          summary: '曾因捲入政治風波短暫避風頭。',
          createdAtOrder: 2,
          pinned: true,
        },
      ],
    };

    const messagesNoHit: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['今晚的熱紅酒真香。'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
    ];

    // 未命中「暴風雪/銀色吊墜」時，arch-1 不應注入；pinned 的 arch-2 應注入
    const builtNoHit = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages: messagesNoHit,
      dynamicMemoryState: memoryState,
      memoryOptions: { archiveTriggerWindow: 3, maxTriggeredArchives: 3 },
    });

    // Prompt Caching 驗證：Gemini systemInstruction 不含動態記憶，動態記憶置於區域 2（contents 前段）
    expect(builtNoHit.google.systemInstruction).not.toContain('[當前即時狀態');
    expect(builtNoHit.sections.dynamicContext).toContain('[當前即時狀態 — 作為本輪場景與行為基準]');
    expect(builtNoHit.sections.dynamicContext).toContain(
      '[已結案的過往里程碑 — 僅作背景認知，嚴禁重複演繹]',
    );
    expect(builtNoHit.sections.dynamicContext).toContain(
      '除非 阿明 在最新對話中主動提及，否則絕對禁止主動重提細節、再次演繹相同衝突或反覆感嘆。',
    );
    expect(builtNoHit.sections.dynamicContext).not.toContain('雪山救難往事');
    expect(builtNoHit.sections.dynamicContext).toContain('王城通緝令');

    // 本地 LLM：index-0 單一 system，靜態前綴在前、動態記憶在後
    expect(builtNoHit.openai.messages.filter((m) => m.role === 'system')).toHaveLength(1);
    const sysText = builtNoHit.openai.messages[0].content;
    expect(sysText.indexOf('# 角色設定：艾莉絲')).toBeLessThan(sysText.indexOf('[當前即時狀態'));

    // 命中關鍵字「銀色吊墜」時，arch-1 正確喚起並附帶防混淆提示
    const messagesWithHit: Message[] = [
      ...messagesNoHit,
      {
        id: 'm2',
        chatId: 'c1',
        role: 'user',
        swipes: ['我從口袋掏出了那枚銀色吊墜。'],
        activeSwipeIndex: 0,
        createdAt: 2,
        order: 1,
      },
    ];

    const builtHit = buildPrompt({
      preset: samplePreset,
      character: sampleCharacter,
      persona: samplePersona,
      messages: messagesWithHit,
      dynamicMemoryState: memoryState,
      memoryOptions: { archiveTriggerWindow: 3, maxTriggeredArchives: 3 },
    });

    expect(builtHit.sections.dynamicContext).toContain('[按需喚起的關鍵事實與歷史歸檔]');
    expect(builtHit.sections.dynamicContext).toContain('切勿誤認為正在發生');
    expect(builtHit.sections.dynamicContext).toContain('雪山救難往事');
    expect(builtHit.sections.dynamicContext).toContain('王城通緝令');
  });
});

describe('Phase 2.1 背景記憶更新器低思考開銷與防截斷保護', () => {
  it('針對 3.8-flash / 4-carbon / 2.5-pro / 2.5-flash / 其他模型組裝正確 thinkingConfig 與 maxOutputTokens >= 8192', () => {
    const cases: Array<{
      model: string;
      expectedThinking: Record<string, unknown> | undefined;
    }> = [
      {
        model: 'gemini-3.8-flash',
        expectedThinking: { thinkingLevel: 'low', includeThoughts: false },
      },
      {
        model: 'gemini-4-carbon',
        expectedThinking: { thinkingLevel: 'low', includeThoughts: false },
      },
      {
        model: 'gemini-2.5-pro',
        expectedThinking: { thinkingBudget: 128, includeThoughts: false },
      },
      {
        model: 'gemini-2.5-flash',
        expectedThinking: { thinkingBudget: 0, includeThoughts: false },
      },
      {
        model: 'gemini-2.0-flash',
        expectedThinking: undefined,
      },
    ];

    for (const c of cases) {
      expect(buildLowCostGoogleThinkingConfig(c.model)).toEqual(c.expectedThinking);
      const body = buildMemoryGoogleRequestBody(c.model, 'payload') as {
        generationConfig: {
          maxOutputTokens: number;
          thinkingConfig?: Record<string, unknown>;
        };
      };
      expect(body.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(
        MEMORY_UPDATER_MAX_OUTPUT_TOKENS,
      );
      expect(body.generationConfig.thinkingConfig).toEqual(c.expectedThinking);
    }
  });

  it('Vertex 常用預設模型清單涵蓋 Gemini 3.8 Flash 與 Gemini 4 系列', () => {
    const ids = getDefaultVertexModelOptions().map((m) => m.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'gemini-3.8-flash',
        'gemini-4-carbon',
        'gemini-4-argon',
        'gemini-4-neon',
        'gemini-4-hydrogen',
      ]),
    );
  });
});

describe('記憶系統進階升級（A + B）：關鍵事實卡規則、三源融合與 AI 語意智慧挑卡', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('方案 A 內建提示詞涵蓋藉口/資訊差事實卡規則，預設容量為 5 且向下相容既有自訂值', () => {
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('對外說詞與藉口');
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('人物資訊差與秘密');
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('不必等 resolvedMilestones 滿 10 條');
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('5～8 個口語與同義 keywords');
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('嚴禁產生兩張互相矛盾的新舊卡片');

    expect(DEFAULT_MEMORY_ARCHIVE_GUARDRAIL).toContain('關鍵事實');
    expect(DEFAULT_MEMORY_ARCHIVE_GUARDRAIL).toContain('對外說詞');
    expect(DEFAULT_MEMORY_ARCHIVE_GUARDRAIL).toContain('人物資訊差');
    expect(DEFAULT_MEMORY_ARCHIVE_GUARDRAIL).toContain('切勿自行篡改細節');

    const defaults = createDefaultAppSettings();
    expect(defaults.memory.archiveTriggerWindow).toBe(5);
    expect(defaults.memory.maxTriggeredArchives).toBe(5);
    expect(defaults.memory.semanticArchiveSelectionEnabled).toBe(true);
    expect(defaults.memory.semanticSelectionTimeoutMs).toBe(4000);

    // 向下相容：舊使用者的自訂數值（如 3 / 2）不可被強制覆蓋，但缺失的新欄位自動補齊預設
    const migrated = normalizeAppSettings({
      memory: {
        ...defaults.memory,
        archiveTriggerWindow: 3,
        maxTriggeredArchives: 2,
        semanticArchiveSelectionEnabled: undefined as unknown as boolean,
        semanticSelectionTimeoutMs: undefined as unknown as number,
      },
    });
    expect(migrated.memory.archiveTriggerWindow).toBe(3);
    expect(migrated.memory.maxTriggeredArchives).toBe(2);
    expect(migrated.memory.semanticArchiveSelectionEnabled).toBe(true);
    expect(migrated.memory.semanticSelectionTimeoutMs).toBe(4000);
  });

  it('resolveTriggeredArchives 依 pinned → keyword → semantic 優先序去重融合、遵守上限並正確標記來源', () => {
    const archive = [
      {
        id: 'card-pin',
        title: '對家人的報備藉口',
        keywords: ['家人', '報備'],
        summary: '向家人報備在同事家趕企劃。',
        createdAtOrder: 1,
        pinned: true,
      },
      {
        id: 'card-kw',
        title: '家人資訊差',
        keywords: ['家人', '姊姊', '交往'],
        summary: '家人不知兩人已正式交往。',
        createdAtOrder: 2,
      },
      {
        id: 'card-sem-1',
        title: '週末回家的門禁約定',
        keywords: ['門禁', '週日'],
        summary: '約好週日傍晚六點前要回到家。',
        createdAtOrder: 3,
      },
      {
        id: 'card-sem-2',
        title: '過敏禁忌清單',
        keywords: ['蝦蟹', '海鮮'],
        summary: '對帶殼海鮮嚴重過敏。',
        createdAtOrder: 4,
      },
    ];

    const recentMessages: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['妳跟家人報備好了嗎？'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
    ];

    // 上限 3：card-pin (pinned) -> card-kw (keyword) -> card-sem-1 (semantic)；card-sem-2 超出上限不列入
    // 即使 semanticSelectedIds 重複回傳 card-pin / card-kw 或捏造不存在 ID，也應去重且保留高優先來源
    const res = resolveTriggeredArchives(archive, recentMessages, {
      archiveTriggerWindow: 5,
      maxTriggeredArchives: 3,
      semanticSelectedIds: ['card-pin', 'card-kw', 'ghost-id', 'card-sem-1', 'card-sem-2'],
    });

    expect(res.entries.map((e) => e.id)).toEqual(['card-pin', 'card-kw', 'card-sem-1']);
    expect(res.sourceById).toEqual({
      'card-pin': 'pinned',
      'card-kw': 'keyword',
      'card-sem-1': 'semantic',
    });
    expect(res.semanticMatchedIds.has('ghost-id')).toBe(false);
    expect(res.semanticMatchedIds.has('card-sem-1')).toBe(true);
  });

  it('selectSemanticArchiveIds 於空歸檔、全釘選或停用時零網路呼叫直接短路', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const settings = createDefaultAppSettings();
    settings.gemini.apiKey = 'test-key';
    const msgs: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['等等要回去嗎？'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
    ];

    // 1. 空歸檔
    const emptyRes = await selectSemanticArchiveIds({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: makeState('客廳'),
      messages: msgs,
    });
    expect(emptyRes).toEqual({ selectedIds: [], skipped: true });

    // 2. 全為 pinned 釘選卡
    const allPinnedState: DynamicMemoryState = {
      ...makeState('客廳'),
      archive: [
        {
          id: 'p1',
          title: '固定事實',
          keywords: ['測試'],
          summary: '已釘選',
          createdAtOrder: 0,
          pinned: true,
        },
      ],
    };
    const pinnedRes = await selectSemanticArchiveIds({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: allPinnedState,
      messages: msgs,
    });
    expect(pinnedRes).toEqual({ selectedIds: [], skipped: true });

    // 3. 關閉語意挑卡開關
    const disabledSettings = createDefaultAppSettings();
    disabledSettings.gemini.apiKey = 'test-key';
    disabledSettings.memory.semanticArchiveSelectionEnabled = false;
    const withCandidateState: DynamicMemoryState = {
      ...makeState('客廳'),
      archive: [
        {
          id: 'a1',
          title: '對外藉口',
          keywords: ['報備'],
          summary: '向家人報備在同事家趕企劃。',
          createdAtOrder: 0,
        },
      ],
    };
    const disabledRes = await selectSemanticArchiveIds({
      settings: disabledSettings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: withCandidateState,
      messages: msgs,
    });
    expect(disabledRes).toEqual({ selectedIds: [], skipped: true });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('selectSemanticArchiveIds 正確解析含 <think> 與圍欄的 JSON、過濾捏造 ID，並採精簡低成本請求格式', async () => {
    let capturedProxyBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedProxyBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '<think>玩家提到回程與交代，對應藉口卡 a1。</think>\n```json\n{"selectedIds": ["a1", "hallucinated-999", "a1", "a2"]}\n```',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const settings = createDefaultAppSettings();
    settings.gemini.apiKey = 'test-key';
    settings.gemini.model = 'gemini-3.8-flash';
    settings.memory.maxTriggeredArchives = 3;

    const longSummary = '甲'.repeat(120);
    const state: DynamicMemoryState = {
      ...makeState('錄音室'),
      archive: [
        {
          id: 'p-fixed',
          title: '已釘選不進候選',
          keywords: ['固定'],
          summary: '釘選卡片',
          createdAtOrder: 0,
          pinned: true,
        },
        {
          id: 'a1',
          title: '向家人報備的藉口',
          keywords: ['家人', '報備', '企劃'],
          summary: longSummary,
          createdAtOrder: 1,
        },
        {
          id: 'a2',
          title: '資訊差',
          keywords: ['交往', '保密'],
          summary: '家人不知兩人交往。',
          createdAtOrder: 2,
        },
      ],
    };

    const msgs: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['太早之前的訊息不該送出'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
      {
        id: 'm2',
        chatId: 'c1',
        role: 'assistant',
        swipes: ['這首副歌差不多完成了。'],
        activeSwipeIndex: 0,
        createdAt: 2,
        order: 1,
      },
      {
        id: 'm3',
        chatId: 'c1',
        role: 'user',
        swipes: ['那晚點她打電話來要怎麼交代？'],
        activeSwipeIndex: 0,
        createdAt: 3,
        order: 2,
      },
    ];

    const res = await selectSemanticArchiveIds({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: state,
      messages: msgs,
    });

    // maxTriggeredArchives=3 扣掉 1 張 pinned 剩 2 個名額，過濾掉 hallucinated-999 並去重
    expect(res).toEqual({ selectedIds: ['a1', 'a2'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const upstreamBody = (capturedProxyBody as { body?: Record<string, unknown> } | null)?.body as {
      generationConfig: {
        temperature: number;
        maxOutputTokens: number;
        thinkingConfig?: Record<string, unknown>;
      };
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    expect(upstreamBody.generationConfig.temperature).toBe(0);
    expect(upstreamBody.generationConfig.maxOutputTokens).toBe(SEMANTIC_SELECTOR_MAX_OUTPUT_TOKENS);
    expect(upstreamBody.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'low',
      includeThoughts: false,
    });

    const userText = upstreamBody.contents[0].parts[0].text;
    expect(userText).not.toContain('太早之前的訊息不該送出');
    expect(userText).not.toContain('p-fixed');
    expect(userText).toContain('甲'.repeat(80));
    expect(userText).not.toContain('甲'.repeat(81));
  });

  it('selectSemanticArchiveIds 於請求拋錯、逾時或外部 AbortSignal 中斷時皆安全降級不拋出未捕捉例外', async () => {
    const settings = createDefaultAppSettings();
    settings.gemini.apiKey = 'test-key';
    const state: DynamicMemoryState = {
      ...makeState('客廳'),
      archive: [
        {
          id: 'a1',
          title: '藉口卡',
          keywords: ['報備'],
          summary: '測試用藉口卡',
          createdAtOrder: 0,
        },
      ],
    };
    const msgs: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['測試'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 0,
      },
    ];

    // 1. 請求拋錯 -> 安全降級回傳空陣列與 fallbackReason
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('網路斷線');
      }),
    );
    const errRes = await selectSemanticArchiveIds({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: state,
      messages: msgs,
    });
    expect(errRes.selectedIds).toEqual([]);
    expect(errRes.fallbackReason).toContain('網路斷線');

    // 2. 內部逾時 -> 在 timeoutMs 後安全降級
    settings.memory.semanticSelectionTimeoutMs = 40;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>(() => {
            // 故意掛起模擬慢回應
          }),
      ),
    );
    const timeoutRes = await selectSemanticArchiveIds({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: state,
      messages: msgs,
    });
    expect(timeoutRes.selectedIds).toEqual([]);
    expect(timeoutRes.fallbackReason).toContain('逾時');

    // 3. 外部 AbortSignal -> 立即中斷（不等 4000ms 逾時）並同步 abort 下游請求 signal
    settings.memory.semanticSelectionTimeoutMs = 5000;
    let downstreamSignal: AbortSignal | null | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        downstreamSignal = init?.signal;
        return new Promise<Response>(() => {
          // 掛起等待外部 abort
        });
      }),
    );
    const controller = new AbortController();
    const start = Date.now();
    const pending = selectSemanticArchiveIds({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      memoryState: state,
      messages: msgs,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 15);
    const abortRes = await pending;
    const elapsed = Date.now() - start;

    expect(abortRes.selectedIds).toEqual([]);
    expect(abortRes.aborted).toBe(true);
    expect(downstreamSignal?.aborted).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('記憶系統擴展性升級：archiveUpserts 增量更新、新代號低思考與 MAX_TOKENS 防截斷', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function make17ArchiveState(): DynamicMemoryState {
    const archive = Array.from({ length: 17 }, (_, idx) => {
      const num = idx + 1;
      return {
        id: `fact-${num}`,
        title: `既定事實 ${num}`,
        keywords: [`關鍵字${num}`, `同義詞${num}`],
        summary: `第 ${num} 條長期既定事實摘要。`,
        createdAtOrder: num * 10,
        pinned: num === 2 ? true : undefined,
        locked: num === 3 || num === 5 ? true : undefined,
      };
    });
    return {
      ...makeState('琥珀酒館'),
      archive,
    };
  }

  it('預設提示詞切換為 6 鍵增量結構（archiveUpserts / archiveDeletes），並嚴禁重抄未變動舊卡', () => {
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('"archiveUpserts"');
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('"archiveDeletes"');
    expect(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT).toContain('嚴禁重抄未變動的既有 archive 卡片');
    expect(MEMORY_UPDATER_MAX_OUTPUT_TOKENS).toBe(32768);
    expect(MEMORY_UPDATER_CLOUD_MAX_OUTPUT_TOKENS).toBe(16384);
    expect(MEMORY_UPDATER_LOCAL_MAX_OUTPUT_TOKENS).toBe(8192);
  });

  it('增量合併：17 張既有 archive 卡片套用 1 新卡、1 修改卡與 1 刪除卡，並嚴格保護 locked: true 不被改寫或刪除', () => {
    const prevState = make17ArchiveState();

    const rawIncremental = JSON.stringify({
      currentScene: { time: '深夜', location: '吧檯', situation: '更新後情境' },
      characters: prevState.characters,
      activeArcs: prevState.activeArcs,
      resolvedMilestones: prevState.resolvedMilestones,
      archiveUpserts: [
        {
          id: 'fact-2',
          title: '既定事實 2（已更新）',
          keywords: ['關鍵字2', '新同義詞'],
          summary: '已依最新劇情更新的摘要。',
        },
        {
          id: 'fact-3',
          title: 'AI 試圖竄改鎖定卡',
          keywords: ['竄改'],
          summary: '這段不應覆寫 locked 卡片。',
        },
        {
          id: 'fact-18',
          title: '新增的報備事實卡',
          keywords: ['家人', '報備', '同事', '企劃', '留宿'],
          summary: '向家人報備在同事家趕企劃，實際暫住酒館。',
        },
      ],
      archiveDeletes: ['fact-4', 'fact-5'],
    });

    const parsed = extractAndParseMemoryUpdate(rawIncremental, { defaultCreatedAtOrder: 420 });
    expect(parsed.archiveMode).toBe('incremental');

    const merged = mergeWithLockedEntries(prevState, parsed, { defaultCreatedAtOrder: 420 });

    // 原 17 張 - 刪除 1 張未鎖定(fact-4) + 新增 1 張(fact-18) = 仍為 17 張；locked 的 fact-5 不可被刪
    expect(merged.archive).toHaveLength(17);
    expect(merged.archive.some((e) => e.id === 'fact-4')).toBe(false);
    expect(merged.archive.some((e) => e.id === 'fact-1')).toBe(true);
    expect(merged.archive.some((e) => e.id === 'fact-17')).toBe(true);

    // fact-2（未鎖定且原為 pinned）正確覆寫內容並保留 pinned 與原本 createdAtOrder
    const updatedCard = merged.archive.find((e) => e.id === 'fact-2');
    expect(updatedCard?.title).toBe('既定事實 2（已更新）');
    expect(updatedCard?.summary).toBe('已依最新劇情更新的摘要。');
    expect(updatedCard?.pinned).toBe(true);
    expect(updatedCard?.createdAtOrder).toBe(20);

    // fact-3（locked: true）完全保持原樣不被修改
    const lockedModifiedAttempt = merged.archive.find((e) => e.id === 'fact-3');
    expect(lockedModifiedAttempt?.title).toBe('既定事實 3');
    expect(lockedModifiedAttempt?.summary).toBe('第 3 條長期既定事實摘要。');
    expect(lockedModifiedAttempt?.locked).toBe(true);

    // fact-5（locked: true）即使出現在 archiveDeletes 也嚴格保留
    const lockedDeleteAttempt = merged.archive.find((e) => e.id === 'fact-5');
    expect(lockedDeleteAttempt?.title).toBe('既定事實 5');
    expect(lockedDeleteAttempt?.locked).toBe(true);

    // fact-18（新卡，未提供 createdAtOrder）自動補入目前錨點順序 420
    const insertedCard = merged.archive.find((e) => e.id === 'fact-18');
    expect(insertedCard?.title).toBe('新增的報備事實卡');
    expect(insertedCard?.createdAtOrder).toBe(420);

    // 若模型同時不小心回傳不完整的 archive 與 archiveUpserts，仍以增量模式為準不清空 17 張舊卡
    const mixedRaw = JSON.stringify({
      currentScene: prevState.currentScene,
      characters: prevState.characters,
      activeArcs: prevState.activeArcs,
      resolvedMilestones: prevState.resolvedMilestones,
      archive: [{ id: 'only-one', title: '殘缺全量', keywords: ['誤輸出'], summary: '應忽略' }],
      archiveUpserts: [],
      archiveDeletes: [],
    });
    const mergedMixed = extractAndParseMemoryJson(mixedRaw, {
      previousState: prevState,
      defaultCreatedAtOrder: 420,
    });
    expect(mergedMixed.archive).toHaveLength(17);
    expect(mergedMixed.archive.some((e) => e.id === 'only-one')).toBe(false);
    expect(mergedMixed.archive.some((e) => e.id === 'fact-17')).toBe(true);
  });

  it('舊版全量模式向下相容：僅回傳 archive: [...] 時維持原本全量覆蓋與鎖定保護', () => {
    const prevState = make17ArchiveState();
    const legacyRaw = JSON.stringify({
      currentScene: { time: '清晨', location: '街口', situation: '散步' },
      characters: prevState.characters,
      activeArcs: [],
      resolvedMilestones: [],
      archive: [
        {
          id: 'fact-2',
          title: '舊提示詞全量保留卡',
          keywords: ['關鍵字2'],
          summary: '舊版全量輸出摘要。',
          createdAtOrder: 20,
        },
      ],
    });

    const parsed = extractAndParseMemoryUpdate(legacyRaw);
    expect(parsed.archiveMode).toBe('full');
    const merged = mergeWithLockedEntries(prevState, parsed);

    // 只留下全量回傳的 fact-2 + 2 張原本 locked: true 的 fact-3 與 fact-5
    expect(merged.archive.map((e) => e.id)).toEqual(['fact-2', 'fact-3', 'fact-5']);
    expect(merged.archive.find((e) => e.id === 'fact-2')?.pinned).toBe(true);
    expect(merged.archive.find((e) => e.id === 'fact-3')?.locked).toBe(true);
    expect(merged.archive.find((e) => e.id === 'fact-5')?.locked).toBe(true);
  });

  it('新代號模型低思考適配（gemini-helium / hydrogen / neon / 5-pro 等）與 32768 上限', () => {
    const modernModels = [
      'gemini-helium',
      'gemini-helium-preview',
      'gemini-hydrogen',
      'gemini-lithium',
      'gemini-carbon',
      'gemini-neon',
      'gemini-argon',
      'gemini-5-pro',
    ];
    for (const model of modernModels) {
      expect(buildLowCostGoogleThinkingConfig(model)).toEqual({
        thinkingLevel: 'low',
        includeThoughts: false,
      });
      const body = buildMemoryGoogleRequestBody(model, 'payload') as {
        generationConfig: {
          maxOutputTokens: number;
          thinkingConfig?: Record<string, unknown>;
        };
      };
      expect(body.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(32768);
      expect(body.generationConfig.thinkingConfig).toEqual({
        thinkingLevel: 'low',
        includeThoughts: false,
      });
    }

    expect(buildLowCostGoogleThinkingConfig('gemini-1.5-pro')).toBeUndefined();
    expect(buildLowCostGoogleThinkingConfig('gemini-2.0-flash')).toBeUndefined();
    expect(buildLowCostGoogleThinkingConfig('gemini-2.5-flash')).toEqual({
      thinkingBudget: 0,
      includeThoughts: false,
    });
    expect(buildLowCostGoogleThinkingConfig('gemini-2.5-pro')).toEqual({
      thinkingBudget: 128,
      includeThoughts: false,
    });
  });

  it('Google 端點因不支援 thinkingConfig 回傳 HTTP 400 時自動省略 thinkingConfig 重試一次並成功', async () => {
    const settings = createDefaultAppSettings();
    settings.activeProvider = 'gemini';
    settings.gemini.apiKey = 'test-key';
    settings.gemini.model = 'gemini-helium';

    const sentBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const proxyPayload = JSON.parse(String(init?.body ?? '{}')) as {
          body: Record<string, unknown>;
        };
        sentBodies.push(proxyPayload.body);
        if (sentBodies.length === 1) {
          return new Response(
            JSON.stringify({
              error: { message: 'Invalid JSON payload: Unknown name "thinkingLevel" at generation_config.thinking_config' },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        currentScene: { time: '傍晚', location: '書房', situation: '整理筆記' },
                        characters: [],
                        activeArcs: [],
                        resolvedMilestones: [],
                        archiveUpserts: [],
                        archiveDeletes: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const updated = await runBackgroundMemoryUpdate({
      settings,
      character: sampleCharacter,
      persona: samplePersona,
      previousState: makeState('吧檯'),
      incrementalMessages: [
        {
          id: 'm1',
          chatId: 'c1',
          role: 'user',
          swipes: ['一起去書房看看吧。'],
          activeSwipeIndex: 0,
          createdAt: 1,
          order: 10,
        },
      ],
    });

    expect(sentBodies).toHaveLength(2);
    expect((sentBodies[0].generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
      thinkingLevel: 'low',
      includeThoughts: false,
    });
    expect((sentBodies[1].generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
    expect(updated.currentScene.location).toBe('書房');
  });

  it('偵測 Google MAX_TOKENS、OpenAI length 與 Claude max_tokens 半截 JSON 並拋出含 [MAX_TOKENS] 明確診斷', async () => {
    const truncatedJson =
      '{"currentScene":{"time":"深夜","location":"酒館","situation":"未完"},"characters":[],"activeArcs":[],"resolvedMilestones":[],"archiveUpserts":[{"id":"a1","title":"被截斷的卡片","summary":"寫到一半就';
    const msgs: Message[] = [
      {
        id: 'm1',
        chatId: 'c1',
        role: 'user',
        swipes: ['繼續聊天。'],
        activeSwipeIndex: 0,
        createdAt: 1,
        order: 20,
      },
    ];

    // 1. Google finishReason === 'MAX_TOKENS'
    const googleSettings = createDefaultAppSettings();
    googleSettings.activeProvider = 'gemini';
    googleSettings.gemini.apiKey = 'test-key';
    googleSettings.gemini.model = 'gemini-helium';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'MAX_TOKENS',
                content: { parts: [{ text: truncatedJson }] },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    await expect(
      runBackgroundMemoryUpdate({
        settings: googleSettings,
        character: sampleCharacter,
        persona: samplePersona,
        previousState: null,
        incrementalMessages: msgs,
      }),
    ).rejects.toMatchObject({
      name: 'MemoryUpdateError',
      message: MEMORY_MAX_TOKENS_TRUNCATED_ERROR,
    });

    // 2. OpenAI finish_reason === 'length'
    const openaiSettings = createDefaultAppSettings();
    openaiSettings.activeProvider = 'openai';
    openaiSettings.openai.apiKey = 'sk-test-openai';
    openaiSettings.openai.model = 'gpt-6-luna';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'length', message: { content: truncatedJson } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    await expect(
      runBackgroundMemoryUpdate({
        settings: openaiSettings,
        character: sampleCharacter,
        persona: samplePersona,
        previousState: null,
        incrementalMessages: msgs,
      }),
    ).rejects.toBeInstanceOf(MemoryUpdateError);
    await expect(
      runBackgroundMemoryUpdate({
        settings: openaiSettings,
        character: sampleCharacter,
        persona: samplePersona,
        previousState: null,
        incrementalMessages: msgs,
      }),
    ).rejects.toThrow('[MAX_TOKENS]');

    // 3. Claude stop_reason === 'max_tokens'
    const claudeSettings = createDefaultAppSettings();
    claudeSettings.activeProvider = 'claude';
    claudeSettings.claude.apiKey = 'sk-ant-test';
    claudeSettings.claude.model = 'claude-haiku-5-5';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            stop_reason: 'max_tokens',
            content: [{ type: 'text', text: truncatedJson }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    await expect(
      runBackgroundMemoryUpdate({
        settings: claudeSettings,
        character: sampleCharacter,
        persona: samplePersona,
        previousState: null,
        incrementalMessages: msgs,
      }),
    ).rejects.toThrow('[MAX_TOKENS]');
  });
});
