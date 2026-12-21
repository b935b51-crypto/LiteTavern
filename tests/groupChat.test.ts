import { describe, expect, it } from 'vitest';
import { createDefaultPersona, createDefaultPreset, createDefaultSettings, type LiteTavernDB } from '../src/db';
import {
  buildSafeBackupPayload,
  importDatabaseBackup,
  parseBackupJson,
} from '../src/services/backupService';
import {
  GROUP_CHAT_CHARACTER_ID,
  pickNextGroupSpeakers,
} from '../src/services/groupChatService';
import {
  extractAndParseMemoryJson,
  formatDynamicMemoryBlock,
} from '../src/services/memoryService';
import { buildPrompt } from '../src/services/promptBuilder';
import type {
  AppSettings,
  Character,
  Chat,
  DynamicMemoryState,
  GroupChatConfig,
  LorebookEntry,
  MemorySnapshot,
  Message,
  Preset,
  UserPersona,
} from '../src/types';

const charLead: Character = {
  id: 'char-lead',
  name: '艾莉絲',
  description: '琥珀酒館老闆娘，溫柔細膩。',
  personality: '溫和、敏銳',
  scenario: '深夜酒館',
  firstMes: '歡迎光臨。',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  createdAt: 1,
  updatedAt: 1,
};

const charSecond: Character = {
  id: 'char-second',
  name: '蘇晚晴',
  description: '直率爽朗的吟遊詩人，喜歡調侃人。',
  personality: '活潑、帶點小傲嬌',
  scenario: '酒館吧檯',
  firstMes: '今晚有新歌喔！',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  createdAt: 2,
  updatedAt: 2,
};

const charSupport: Character = {
  id: 'char-support',
  name: '老橡木',
  description: '酒館的沉默廚師。',
  personality: '寡言、可靠',
  scenario: '廚房',
  firstMes: '燉湯好了。',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  createdAt: 3,
  updatedAt: 3,
};

const allChars = [charLead, charSecond, charSupport];
const persona = createDefaultPersona(1);
const preset = createDefaultPreset(1);

function makeMsg(partial: Partial<Message> & Pick<Message, 'id' | 'role' | 'order'>): Message {
  return {
    chatId: 'group-1',
    swipes: ['測試內容'],
    activeSwipeIndex: 0,
    createdAt: partial.order + 1,
    ...partial,
  };
}

describe('Phase 4 群組劇場：智慧選角 pickNextGroupSpeakers', () => {
  const leadAndSecondConfig: GroupChatConfig = {
    members: [
      { characterId: 'char-lead', castRole: 'lead', order: 0 },
      { characterId: 'char-second', castRole: 'secondary', order: 1 },
      { characterId: 'char-support', castRole: 'support', order: 2 },
    ],
    presetMode: 'lead_and_secondary',
    relationshipNote: '艾莉絲與蘇晚晴是多年好友。',
    replyMode: 'single_auto',
    ensembleMode: false,
  };

  it('名字或中文兩字名字點名優先，且嚴格排除 muted 暫離場成員', () => {
    const pickedByFullName = pickNextGroupSpeakers({
      config: leadAndSecondConfig,
      characters: allChars,
      messages: [],
      latestUserText: '蘇晚晴，你剛剛哼的是哪一首曲子？',
    });
    expect(pickedByFullName.map((c) => c.id)).toEqual(['char-second']);

    // 3 字中文名的唯一後兩字稱呼「晚晴」也能精準命中
    const pickedByAlias = pickNextGroupSpeakers({
      config: leadAndSecondConfig,
      characters: allChars,
      messages: [],
      latestUserText: '晚晴，幫我再倒一杯茶吧！',
    });
    expect(pickedByAlias.map((c) => c.id)).toEqual(['char-second']);

    // 若被點名者處於 muted 暫離場狀態，絕不會被選中
    const mutedConfig: GroupChatConfig = {
      ...leadAndSecondConfig,
      members: leadAndSecondConfig.members.map((m) =>
        m.characterId === 'char-second' ? { ...m, muted: true } : m,
      ),
    };
    const pickedWhenMuted = pickNextGroupSpeakers({
      config: mutedConfig,
      characters: allChars,
      messages: [],
      latestUserText: '蘇晚晴你在嗎？',
    });
    expect(pickedWhenMuted.map((c) => c.id)).toEqual(['char-lead']);
  });

  it('single_auto 主次模式無人點名時由女主主導，連講兩輪後強制輪替；雙女主自然輪替', () => {
    // 主次模式首輪：由核心女主領銜
    const firstTurn = pickNextGroupSpeakers({
      config: leadAndSecondConfig,
      characters: allChars,
      messages: [],
      latestUserText: '外頭雨好像越下越大了。',
    });
    expect(firstTurn.map((c) => c.id)).toEqual(['char-lead']);

    // 女主連續發言兩輪後，強制輪替給其他活躍成員
    const consecutiveMsgs: Message[] = [
      makeMsg({ id: 'm1', role: 'assistant', order: 0, speakerCharacterId: 'char-lead' }),
      makeMsg({ id: 'm2', role: 'user', order: 1 }),
      makeMsg({ id: 'm3', role: 'assistant', order: 2, speakerCharacterId: 'char-lead' }),
      makeMsg({ id: 'm4', role: 'user', order: 3 }),
    ];
    const rotated = pickNextGroupSpeakers({
      config: leadAndSecondConfig,
      characters: allChars,
      messages: consecutiveMsgs,
      latestUserText: '大家怎麼看？',
    });
    expect(rotated.map((c) => c.id)).toEqual(['char-second']);

    // 雙女主模式：自然交替
    const dualLeadsConfig: GroupChatConfig = {
      ...leadAndSecondConfig,
      presetMode: 'dual_leads',
      members: [
        { characterId: 'char-lead', castRole: 'lead', order: 0 },
        { characterId: 'char-second', castRole: 'lead', order: 1 },
      ],
    };
    const afterLead = pickNextGroupSpeakers({
      config: dualLeadsConfig,
      characters: allChars,
      messages: [makeMsg({ id: 'a1', role: 'assistant', order: 0, speakerCharacterId: 'char-lead' })],
      latestUserText: '今晚要聊些什麼？',
    });
    expect(afterLead.map((c) => c.id)).toEqual(['char-second']);
  });

  it('dual_relay 回傳最多 2 位不重複活躍成員，manual 回傳空陣列', () => {
    const relayConfig: GroupChatConfig = {
      ...leadAndSecondConfig,
      replyMode: 'dual_relay',
    };
    const relay = pickNextGroupSpeakers({
      config: relayConfig,
      characters: allChars,
      messages: [],
      latestUserText: '今晚誰陪我聊天？',
    });
    expect(relay.map((c) => c.id)).toEqual(['char-lead', 'char-second']);

    // 若使用者點名女二，女二先回、女主接力
    const relayMentioned = pickNextGroupSpeakers({
      config: relayConfig,
      characters: allChars,
      messages: [],
      latestUserText: '蘇晚晴先說說看！',
    });
    expect(relayMentioned.map((c) => c.id)).toEqual(['char-second', 'char-lead']);

    // manual 不自動觸發 AI
    const manualConfig: GroupChatConfig = {
      ...leadAndSecondConfig,
      replyMode: 'manual',
    };
    expect(
      pickNextGroupSpeakers({
        config: manualConfig,
        characters: allChars,
        messages: [],
        latestUserText: '艾莉絲你好',
      }),
    ).toEqual([]);
  });
});

describe('Phase 4 群組劇場：Prompt Caching、防搶話與多成員世界書聚合', () => {
  const groupConfig: GroupChatConfig = {
    members: [
      { characterId: 'char-lead', castRole: 'lead', order: 0 },
      { characterId: 'char-second', castRole: 'secondary', order: 1 },
      { characterId: 'char-support', castRole: 'support', order: 2, muted: true },
    ],
    presetMode: 'lead_and_secondary',
    relationshipNote: '艾莉絲溫柔穩重，蘇晚晴愛吃醋但講義氣。',
    replyMode: 'dual_relay',
    ensembleMode: false,
  };

  const historyMsgs: Message[] = [
    makeMsg({ id: 'u1', role: 'user', order: 0, swipes: ['你們兩個聽過「星落鐘樓」嗎？'] }),
    makeMsg({
      id: 'a1',
      role: 'assistant',
      order: 1,
      speakerCharacterId: 'char-lead',
      swipes: ['「星落鐘樓啊，那可是城北的老地標。」'],
    }),
    makeMsg({
      id: 'a2',
      role: 'assistant',
      order: 2,
      speakerCharacterId: 'char-second',
      swipes: ['「哼，我還在那邊寫過一首歌呢！」'],
    }),
    makeMsg({
      id: 'a3',
      role: 'assistant',
      order: 3,
      isEnsembleReply: true,
      swipes: ['兩人相視一笑，氣氛頓時熱絡起來。'],
    }),
  ];

  const lorebooks: LorebookEntry[] = [
    {
      id: 'lore-global-const',
      title: '琥珀城常駐設定',
      content: '琥珀城入夜後燈火通明。',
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
      id: 'lore-lead-const',
      title: '艾莉絲專屬酒窖',
      content: '艾莉絲的地下酒窖珍藏著百年桂花釀。',
      mode: 'constant',
      keywords: [],
      enabled: true,
      scope: 'character',
      characterIds: ['char-lead'],
      order: 20,
      createdAt: 2,
      updatedAt: 2,
    },
    {
      id: 'lore-second-kw',
      title: '星落鐘樓傳說',
      content: '蘇晚晴曾在星落鐘樓頂端拾獲銀色撥片。',
      mode: 'keyword',
      keywords: ['星落鐘樓'],
      enabled: true,
      scope: 'character',
      characterIds: ['char-second'],
      order: 30,
      createdAt: 3,
      updatedAt: 3,
    },
    {
      id: 'lore-unrelated',
      title: '無關路人設定',
      content: '這段設定絕不該出現在群組中。',
      mode: 'constant',
      keywords: [],
      enabled: true,
      scope: 'character',
      characterIds: ['char-other-stranger'],
      order: 5,
      createdAt: 4,
      updatedAt: 4,
    },
  ];

  it('區域 1 靜態前綴完全不隨發言者變動（保護 Prompt Caching），並聚合多成員世界書且排除離場者', () => {
    const promptForLead = buildPrompt({
      preset,
      persona,
      messages: historyMsgs,
      lorebookEntries: lorebooks,
      group: {
        config: groupConfig,
        characters: allChars,
        targetCharacter: charLead,
        ensembleMode: false,
      },
    });

    const promptForSecond = buildPrompt({
      preset,
      persona,
      messages: historyMsgs,
      lorebookEntries: lorebooks,
      group: {
        config: groupConfig,
        characters: allChars,
        targetCharacter: charSecond,
        ensembleMode: false,
      },
    });

    // 區域 1 快取穩定性：兩位角色輪流發言時，staticPrefix 必須逐字相同
    expect(promptForLead.sections.staticPrefix).toBe(promptForSecond.sections.staticPrefix);
    expect(promptForLead.sections.staticPrefix).toContain('[群組演出陣容與定位設定]');
    expect(promptForLead.sections.staticPrefix).toContain('核心女主與女二主次分明');
    expect(promptForLead.sections.staticPrefix).toContain('艾莉絲【核心女主】');
    expect(promptForLead.sections.staticPrefix).toContain('蘇晚晴【女二】');
    expect(promptForLead.sections.staticPrefix).toContain('艾莉絲溫柔穩重，蘇晚晴愛吃醋但講義氣。');
    // muted 成員不列在在場陣容
    expect(promptForLead.sections.staticPrefix).not.toContain('老橡木【配角】');

    // 世界書多成員聚合：包含全域 + 艾莉絲常駐，排除無關角色；區域 2 包含命中關鍵字的蘇晚晴專屬世界書
    expect(promptForLead.sections.staticPrefix).toContain('琥珀城常駐設定');
    expect(promptForLead.sections.staticPrefix).toContain('艾莉絲專屬酒窖');
    expect(promptForLead.sections.staticPrefix).not.toContain('無關路人設定');
    expect(promptForLead.sections.dynamicContext).toContain('[觸發的世界觀設定]');
    expect(promptForLead.sections.dynamicContext).toContain('星落鐘樓傳說');

    // 區域 3 發言者防混淆標記：連續 model 訊息在 Google 格式合併後仍可清晰分辨歸屬
    expect(promptForLead.sections.history[1].content).toBe('【艾莉絲】\n「星落鐘樓啊，那可是城北的老地標。」');
    expect(promptForLead.sections.history[2].content).toBe('【蘇晚晴】\n「哼，我還在那邊寫過一首歌呢！」');
    expect(promptForLead.sections.history[3].content).toBe('【同台互動】\n兩人相視一笑，氣氛頓時熱絡起來。');
    const mergedModelTurn = promptForLead.google.contents.find((c) => c.role === 'model');
    expect(mergedModelTurn?.parts[0].text).toContain('【艾莉絲】');
    expect(mergedModelTurn?.parts[0].text).toContain('【蘇晚晴】');
    expect(mergedModelTurn?.parts[0].text).toContain('【同台互動】');

    // 區域 4 模式 A（獨立氣泡）：各自鎖定單一目標角色並防搶話
    expect(promptForLead.sections.postHistoryInstructions).toContain('本回合你只扮演【艾莉絲】（定位：核心女主）');
    expect(promptForLead.sections.postHistoryInstructions).toContain('嚴禁代替');
    expect(promptForSecond.sections.postHistoryInstructions).toContain('本回合你只扮演【蘇晚晴】（定位：女二）');
    expect(promptForSecond.sections.postHistoryInstructions).toContain('切勿喧賓奪主');
  });

  it('雙女主模式與模式 B（同台合演）於區域 1 與區域 4 正確切換導演指令', () => {
    const dualLeadsConfig: GroupChatConfig = {
      ...groupConfig,
      presetMode: 'dual_leads',
      members: [
        { characterId: 'char-lead', castRole: 'lead', order: 0 },
        { characterId: 'char-second', castRole: 'lead', order: 1 },
      ],
    };

    const dualIndependent = buildPrompt({
      preset,
      persona,
      messages: historyMsgs,
      group: {
        config: dualLeadsConfig,
        characters: allChars,
        targetCharacter: charSecond,
        ensembleMode: false,
      },
    });
    expect(dualIndependent.sections.staticPrefix).toContain('雙女主平等並重');
    expect(dualIndependent.sections.postHistoryInstructions).toContain('雙女主');

    const ensemblePrompt = buildPrompt({
      preset,
      persona,
      messages: historyMsgs,
      group: {
        config: { ...dualLeadsConfig, ensembleMode: true },
        characters: allChars,
        ensembleMode: true,
      },
    });
    expect(ensemblePrompt.sections.postHistoryInstructions).toContain('多角色同台合演');
    expect(ensemblePrompt.sections.postHistoryInstructions).toContain('艾莉絲（核心女主）');
    expect(ensemblePrompt.sections.postHistoryInstructions).toContain('蘇晚晴（核心女主）');
    expect(ensemblePrompt.sections.postHistoryInstructions).toContain('絕不代替 旅人 發言或行動');
  });
});

describe('Phase 4 群組動態記憶與無金鑰備份相容性', () => {
  it('動態記憶格式化與 JSON 解析完整支援 relationshipsWithOthers', () => {
    const rawJson = JSON.stringify({
      currentScene: { time: '深夜', location: '琥珀酒館', situation: '三人圍坐吧檯聊天' },
      characters: [
        {
          name: '艾莉絲',
          relationshipToUser: '信任且有淡淡好感',
          relationshipsWithOthers: '與蘇晚晴默契十足，暗中察覺對方的小心思',
          personalityEvolution: '更加坦率',
          currentEmotionalState: '溫和微笑',
          knownFactsAboutUser: '剛結束北境旅程',
        },
      ],
      activeArcs: [],
      resolvedMilestones: [],
      archive: [],
    });

    const parsed: DynamicMemoryState = extractAndParseMemoryJson(rawJson);
    expect(parsed.characters[0].relationshipsWithOthers).toBe(
      '與蘇晚晴默契十足，暗中察覺對方的小心思',
    );

    const formatted = formatDynamicMemoryBlock(parsed, []);
    expect(formatted).toContain('對同組角色關係：與蘇晚晴默契十足，暗中察覺對方的小心思');
  });

  it('群組對話備份匯出與匯入完整保留 groupConfig 與 speakerCharacterId，且嚴格排除所有金鑰', async () => {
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

    const localSettings = createDefaultSettings();
    localSettings.gemini.apiKey = 'LOCAL_SECRET_KEY_KEEP';
    await mockDb.settings.put(localSettings);

    const exportSettings = createDefaultSettings();
    exportSettings.gemini.apiKey = 'EXPORT_SECRET_KEY_NEVER_LEAK';
    exportSettings.vertex.projectId = 'secret-vertex-project';
    exportSettings.local.baseUrl = 'http://127.0.0.1:8080/v1';

    const groupChat: Chat = {
      id: 'group-chat-1',
      characterId: GROUP_CHAT_CHARACTER_ID,
      title: '酒館雙女主夜話',
      isGroup: true,
      groupConfig: {
        members: [
          { characterId: 'char-lead', castRole: 'lead', order: 0 },
          { characterId: 'char-second', castRole: 'secondary', order: 1 },
        ],
        presetMode: 'lead_and_secondary',
        relationshipNote: '互損好友',
        replyMode: 'dual_relay',
        ensembleMode: false,
      },
      createdAt: 100,
      updatedAt: 200,
    };

    const groupMsg: Message = {
      id: 'gmsg-1',
      chatId: 'group-chat-1',
      role: 'assistant',
      swipes: ['「今晚就由我先開口吧！」'],
      activeSwipeIndex: 0,
      createdAt: 150,
      order: 0,
      speakerCharacterId: 'char-second',
      isEnsembleReply: false,
    };

    const payload = buildSafeBackupPayload({
      characters: [charLead, charSecond],
      chats: [groupChat],
      messages: [groupMsg],
      memorySnapshots: [],
      presets: [preset],
      personas: [persona],
      lorebooks: [],
      settings: exportSettings,
    });

    const json = JSON.stringify(payload);
    expect(json).not.toContain('EXPORT_SECRET_KEY_NEVER_LEAK');
    expect(json).not.toContain('secret-vertex-project');
    expect(json).not.toContain('http://127.0.0.1:8080/v1');

    const { backup } = parseBackupJson(json);
    await importDatabaseBackup(backup, 'merge', mockDb);

    const restoredChat = store.chats.get('group-chat-1');
    expect(restoredChat?.isGroup).toBe(true);
    expect(restoredChat?.groupConfig?.replyMode).toBe('dual_relay');
    expect(restoredChat?.groupConfig?.members).toHaveLength(2);

    const restoredMsg = store.messages.get('gmsg-1');
    expect(restoredMsg?.speakerCharacterId).toBe('char-second');
    expect(store.settings.get('app')?.gemini.apiKey).toBe('LOCAL_SECRET_KEY_KEEP');
  });
});
