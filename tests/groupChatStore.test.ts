import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Chat, MemorySnapshot, Message } from '../src/types';

const mockDbState = vi.hoisted(() => ({
  messages: new Map<string, Message>(),
  memorySnapshots: new Map<string, MemorySnapshot>(),
  chats: new Map<string, Chat>(),
}));

const mockGenerateStream = vi.hoisted(() => vi.fn());
const mockRunMemoryUpdate = vi.hoisted(() => vi.fn());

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
        bulkAdd: async (list: Message[]) => {
          for (const m of list) mockDbState.messages.set(m.id, structuredClone(m));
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
        bulkAdd: async (list: MemorySnapshot[]) => {
          for (const s of list) mockDbState.memorySnapshots.set(s.id, structuredClone(s));
        },
        where: () => ({
          anyOf: (ids: string[]) => ({
            delete: async () => {
              const set = new Set(ids);
              for (const [k, s] of mockDbState.memorySnapshots.entries()) {
                if (set.has(s.anchorMessageId)) mockDbState.memorySnapshots.delete(k);
              }
            },
          }),
          equals: (val: string) => ({
            delete: async () => {
              for (const [k, s] of mockDbState.memorySnapshots.entries()) {
                if (s.anchorMessageId === val || s.chatId === val) mockDbState.memorySnapshots.delete(k);
              }
            },
            sortBy: async () =>
              Array.from(mockDbState.memorySnapshots.values()).filter((s) => s.chatId === val),
          }),
        }),
      },
      chats: {
        add: async (c: Chat) => {
          mockDbState.chats.set(c.id, structuredClone(c));
        },
        get: async (id: string) => mockDbState.chats.get(id),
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

vi.mock('../src/services/memoryUpdater', async () => {
  const actual = await vi.importActual<typeof import('../src/services/memoryUpdater')>(
    '../src/services/memoryUpdater',
  );
  return {
    ...actual,
    runBackgroundMemoryUpdate: mockRunMemoryUpdate,
  };
});

import { createDefaultPersona, createDefaultPreset, createDefaultSettings } from '../src/db';
import { GROUP_CHAT_CHARACTER_ID } from '../src/services/groupChatService';
import { useTavernStore } from '../src/store/useTavernStore';

describe('Phase 4 群組劇場 Store 流程：雙人接力、停止中斷、單次記憶檢查與分支', () => {
  const lead: Character = {
    id: 'c-lead',
    name: '艾莉絲',
    description: '老闆娘',
    personality: '溫柔',
    scenario: '酒館',
    firstMes: '',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    createdAt: 1,
    updatedAt: 1,
  };
  const second: Character = {
    id: 'c-second',
    name: '蘇晚晴',
    description: '詩人',
    personality: '活潑',
    scenario: '酒館',
    firstMes: '',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    createdAt: 2,
    updatedAt: 2,
  };

  beforeEach(() => {
    mockDbState.messages.clear();
    mockDbState.memorySnapshots.clear();
    mockDbState.chats.clear();
    mockGenerateStream.mockReset();
    mockRunMemoryUpdate.mockReset();

    const groupChat: Chat = {
      id: 'g-chat',
      characterId: GROUP_CHAT_CHARACTER_ID,
      title: '雙人接力劇場',
      isGroup: true,
      groupConfig: {
        members: [
          { characterId: 'c-lead', castRole: 'lead', order: 0 },
          { characterId: 'c-second', castRole: 'secondary', order: 1 },
        ],
        presetMode: 'lead_and_secondary',
        relationshipNote: '好友',
        replyMode: 'dual_relay',
        ensembleMode: false,
      },
      createdAt: 1,
      updatedAt: 1,
    };
    mockDbState.chats.set(groupChat.id, groupChat);

    const settings = createDefaultSettings();
    settings.memory.enabled = true;
    settings.memory.autoUpdateEnabled = true;
    settings.memory.updateIntervalTurns = 1;
    settings.memory.semanticArchiveSelectionEnabled = false;

    useTavernStore.setState({
      initialized: true,
      characters: [lead, second],
      chats: [groupChat],
      messages: [],
      memorySnapshots: [],
      presets: [createDefaultPreset(1)],
      personas: [createDefaultPersona(1)],
      lorebooks: [],
      settings,
      activeCharacterId: GROUP_CHAT_CHARACTER_ID,
      activeChatId: 'g-chat',
      isGenerating: false,
      generatingStage: 'idle',
      generatingMessageId: null,
      abortController: null,
      errorBanner: null,
      memoryUpdateStatus: 'idle',
      memoryUpdateError: null,
      memoryRaceVersion: 0,
    });
  });

  it('dual_relay 依序生成 2 位角色氣泡，待整組接力完成後才觸發 1 次背景記憶更新', async () => {
    mockRunMemoryUpdate.mockResolvedValue({
      currentScene: { time: '夜', location: '酒館', situation: '對談' },
      characters: [],
      activeArcs: [],
      resolvedMilestones: [],
      archive: [],
    });

    let callIdx = 0;
    mockGenerateStream.mockImplementation(async ({ onChunk }) => {
      callIdx += 1;
      const text = callIdx === 1 ? '艾莉絲的第一棒回覆' : '蘇晚晴的第二棒接力';
      onChunk(text);
      return text;
    });

    await useTavernStore.getState().sendMessage('今晚大家聊點什麼？');

    const state = useTavernStore.getState();
    expect(mockGenerateStream).toHaveBeenCalledTimes(2);
    expect(state.messages).toHaveLength(3);
    expect(state.messages[1].speakerCharacterId).toBe('c-lead');
    expect(state.messages[2].speakerCharacterId).toBe('c-second');
    // 第二棒送出的歷史必須包含第一棒剛完成的內容與發言者前綴
    const secondCallPrompt = JSON.stringify(mockGenerateStream.mock.calls[1][0].prompt);
    expect(secondCallPrompt).toContain('【艾莉絲】');
    expect(secondCallPrompt).toContain('艾莉絲的第一棒回覆');
    // 整組接力完畢後僅統一觸發 1 次背景記憶更新
    expect(mockRunMemoryUpdate).toHaveBeenCalledTimes(1);

    // 驗證群組分支保留 groupConfig 與 speakerCharacterId
    const branch = await useTavernStore.getState().branchFromMessage(state.messages[1].id);
    expect(branch?.isGroup).toBe(true);
    expect(branch?.groupConfig?.replyMode).toBe('dual_relay');
    expect(useTavernStore.getState().messages[1].speakerCharacterId).toBe('c-lead');
  });

  it('雙人接力中途點擊停止生成，立即中斷並取消第 2 位排隊成員', async () => {
    mockGenerateStream.mockImplementationOnce(async ({ signal }) => {
      useTavernStore.getState().stopGeneration();
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return '';
    });

    await useTavernStore.getState().sendMessage('開始接力');

    expect(mockGenerateStream).toHaveBeenCalledTimes(1);
    expect(mockRunMemoryUpdate).not.toHaveBeenCalled();
    expect(useTavernStore.getState().isGenerating).toBe(false);
    expect(useTavernStore.getState().messages).toHaveLength(1);
  });
});
