import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Character,
  Chat,
  DynamicMemoryState,
  MemorySnapshot,
  Message,
  Preset,
  UserPersona,
} from '../src/types';

// 建立可驗證持久化行為的輕量記憶體 mock DB
const mockDbState = vi.hoisted(() => ({
  messages: new Map<string, Message>(),
  memorySnapshots: new Map<string, MemorySnapshot>(),
  chats: new Map<string, Chat>(),
}));

const mockGenerateStream = vi.hoisted(() => vi.fn());

vi.mock('../src/db', async () => {
  const actual = await vi.importActual<typeof import('../src/db')>('../src/db');
  return {
    ...actual,
    db: {
      transaction: async (_mode: string, _tables: unknown[], fn: () => Promise<void>) => {
        await fn();
      },
      messages: {
        add: async (m: Message) => {
          mockDbState.messages.set(m.id, structuredClone(m));
        },
        update: async (id: string, patch: Partial<Message>) => {
          const prev = mockDbState.messages.get(id);
          if (prev) mockDbState.messages.set(id, { ...prev, ...patch });
        },
        delete: async (id: string) => {
          mockDbState.messages.delete(id);
        },
        bulkDelete: async (ids: string[]) => {
          for (const id of ids) mockDbState.messages.delete(id);
        },
      },
      memorySnapshots: {
        where: (_field: string) => ({
          anyOf: (ids: string[]) => ({
            delete: async () => {
              const idSet = new Set(ids);
              for (const [k, snap] of mockDbState.memorySnapshots.entries()) {
                if (idSet.has(snap.anchorMessageId)) {
                  mockDbState.memorySnapshots.delete(k);
                }
              }
            },
          }),
          equals: (val: string) => ({
            delete: async () => {
              for (const [k, snap] of mockDbState.memorySnapshots.entries()) {
                if (snap.anchorMessageId === val || snap.chatId === val) {
                  mockDbState.memorySnapshots.delete(k);
                }
              }
            },
          }),
        }),
      },
      chats: {
        update: async (id: string, patch: Partial<Chat>) => {
          const prev = mockDbState.chats.get(id);
          if (prev) mockDbState.chats.set(id, { ...prev, ...patch });
        },
        orderBy: () => ({
          reverse: () => ({
            toArray: async () => Array.from(mockDbState.chats.values()),
          }),
        }),
      },
    },
  };
});

vi.mock('../src/services/providers', () => ({
  generateStreamWithActiveProvider: mockGenerateStream,
}));

import { createDefaultPersona, createDefaultPreset, createDefaultSettings } from '../src/db';
import { useTavernStore } from '../src/store/useTavernStore';

function makeMemory(location: string): DynamicMemoryState {
  return {
    currentScene: { time: '深夜', location, situation: '對話中' },
    characters: [],
    activeArcs: [],
    resolvedMilestones: [],
    archive: [],
  };
}

describe('editAndResendUserMessage 使用者訊息編輯並重新發出', () => {
  const char: Character = {
    id: 'char-1',
    name: '艾莉絲',
    description: '酒館老闆娘',
    personality: '溫和',
    scenario: '琥珀酒館',
    firstMes: '歡迎光臨！',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    createdAt: 1,
    updatedAt: 1,
  };
  const chat: Chat = {
    id: 'chat-1',
    characterId: 'char-1',
    title: '測試對話',
    createdAt: 1,
    updatedAt: 1,
  };
  const preset: Preset = createDefaultPreset(1);
  const persona: UserPersona = createDefaultPersona(1);

  beforeEach(() => {
    mockDbState.messages.clear();
    mockDbState.memorySnapshots.clear();
    mockDbState.chats.clear();
    mockGenerateStream.mockReset();

    const m0: Message = {
      id: 'm0',
      chatId: 'chat-1',
      role: 'assistant',
      swipes: ['歡迎來到琥珀酒館。'],
      activeSwipeIndex: 0,
      createdAt: 1,
      order: 0,
    };
    const m1: Message = {
      id: 'm1',
      chatId: 'chat-1',
      role: 'user',
      swipes: ['舊的提問：我要點麥酒。'],
      activeSwipeIndex: 0,
      createdAt: 2,
      order: 1,
    };
    const m2: Message = {
      id: 'm2',
      chatId: 'chat-1',
      role: 'assistant',
      swipes: ['舊回覆：這就為你倒麥酒。'],
      activeSwipeIndex: 0,
      createdAt: 3,
      order: 2,
    };
    const m3: Message = {
      id: 'm3',
      chatId: 'chat-1',
      role: 'user',
      swipes: ['更後面的舊訊息'],
      activeSwipeIndex: 0,
      createdAt: 4,
      order: 3,
    };

    for (const m of [m0, m1, m2, m3]) mockDbState.messages.set(m.id, m);
    mockDbState.chats.set(chat.id, chat);

    const snapEarly: MemorySnapshot = {
      id: 'snap-early',
      chatId: 'chat-1',
      anchorMessageId: 'm0',
      anchorSwipeIndex: 0,
      anchorOrder: 0,
      source: 'auto',
      state: makeMemory('酒館門口'),
      createdAt: 10,
      updatedAt: 10,
    };
    const snapStale: MemorySnapshot = {
      id: 'snap-stale',
      chatId: 'chat-1',
      anchorMessageId: 'm2',
      anchorSwipeIndex: 0,
      anchorOrder: 2,
      source: 'auto',
      state: makeMemory('已作廢的後續場景'),
      createdAt: 20,
      updatedAt: 20,
    };
    mockDbState.memorySnapshots.set(snapEarly.id, snapEarly);
    mockDbState.memorySnapshots.set(snapStale.id, snapStale);

    const settings = createDefaultSettings();
    settings.memory.autoUpdateEnabled = false;

    useTavernStore.setState({
      initialized: true,
      characters: [char],
      chats: [chat],
      messages: [m0, m1, m2, m3],
      memorySnapshots: [snapEarly, snapStale],
      presets: [preset],
      personas: [persona],
      lorebooks: [],
      settings,
      activeCharacterId: 'char-1',
      activeChatId: 'chat-1',
      isGenerating: false,
      generatingMessageId: null,
      abortController: null,
      errorBanner: null,
      memoryUpdateStatus: 'synced',
      memoryUpdateError: null,
      memoryRaceVersion: 0,
    });
  });

  it('正確更新使用者訊息、清理後續舊訊息與記憶快照並以新內容觸發 AI 重生成', async () => {
    mockGenerateStream.mockImplementation(async ({ onChunk }) => {
      onChunk('新回覆：這就為你準備熱紅酒！');
      return '新回覆：這就為你準備熱紅酒！';
    });

    await useTavernStore.getState().editAndResendUserMessage('m1', '改點一杯肉桂熱紅酒。');

    const state = useTavernStore.getState();

    // 1. 使用者訊息已更新，後續舊訊息 m2 / m3 已清除，並生成了新的 assistant 回覆
    expect(state.messages).toHaveLength(3);
    expect(state.messages[1].id).toBe('m1');
    expect(state.messages[1].swipes[0]).toBe('改點一杯肉桂熱紅酒。');
    expect(mockDbState.messages.get('m1')?.swipes[0]).toBe('改點一杯肉桂熱紅酒。');
    expect(mockDbState.messages.has('m2')).toBe(false);
    expect(mockDbState.messages.has('m3')).toBe(false);

    expect(state.messages[2].role).toBe('assistant');
    expect(state.messages[2].swipes[0]).toBe('新回覆：這就為你準備熱紅酒！');

    // 2. 綁定於被刪除訊息的舊記憶快照已同步清理並倒帶，競態版本號已遞增
    expect(state.memorySnapshots.map((s) => s.id)).toEqual(['snap-early']);
    expect(mockDbState.memorySnapshots.has('snap-stale')).toBe(false);
    expect(state.getActiveMemorySnapshot()?.state.currentScene.location).toBe('酒館門口');
    expect(state.memoryRaceVersion).toBe(1);

    // 3. 傳給 AI 生成管線的 Prompt 確實包含更新後的新內容與倒帶後的有效記憶
    expect(mockGenerateStream).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateStream.mock.calls[0][0];
    const promptJson = JSON.stringify(callArg.prompt);
    expect(promptJson).toContain('改點一杯肉桂熱紅酒。');
    expect(promptJson).not.toContain('舊的提問：我要點麥酒');
    expect(promptJson).toContain('酒館門口');
    expect(promptJson).not.toContain('已作廢的後續場景');
  });

  it('空白內容或非 user 訊息不應觸發重發', async () => {
    await useTavernStore.getState().editAndResendUserMessage('m1', '   ');
    await useTavernStore.getState().editAndResendUserMessage('m2', '試圖重發 AI 訊息');
    expect(mockGenerateStream).not.toHaveBeenCalled();
    expect(useTavernStore.getState().messages).toHaveLength(4);
  });
});
