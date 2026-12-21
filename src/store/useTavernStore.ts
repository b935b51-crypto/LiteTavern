import { create } from 'zustand';
import {
  createDefaultAppSettings,
  createDefaultPreset,
  DEFAULT_PRESET_ID,
  db,
  ensureDefaultData,
  normalizeAppSettings,
} from '../db';
import {
  type ErrorDiagnosticReport,
  sanitizeErrorDiagnosticReport,
} from '../services/errorDiagnostic';
import {
  cloneGroupChatConfig,
  formatGroupMessageForHistory,
  getActiveGroupMembers,
  getGroupCastNamesSummary,
  GROUP_CHAT_CHARACTER_ID,
  isGroupChat,
  pickNextGroupSpeakers,
} from '../services/groupChatService';
import {
  cloneMemoryState,
  cloneSnapshotsForBranch,
  countNewTurnsSinceSnapshot,
  createEmptyMemoryState,
  getMessageAnchorSwipeIndex,
  resolveActiveMemorySnapshot,
  resolveEffectivePrompt,
  resolveTriggeredArchives,
} from '../services/memoryService';
import { selectSemanticArchiveIds } from '../services/memoryArchiveSelector';
import {
  DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
  type GroupMemoryContext,
  MemoryUpdateError,
  resolveMemoryProviderConfig,
  runBackgroundMemoryUpdate,
} from '../services/memoryUpdater';
import {
  buildPrompt,
  getActiveMessageText,
  type GroupPromptContext,
  replaceMacros,
} from '../services/promptBuilder';
import { generateStreamWithActiveProvider } from '../services/providers';
import { buildGoogleThinkingConfig } from '../services/providers/googleShared';
import type {
  AppSettings,
  ArchiveTriggerSource,
  BuiltPrompt,
  Character,
  Chat,
  DynamicMemoryState,
  GroupChatConfig,
  GroupMemberConfig,
  GroupPresetMode,
  GroupReplyMode,
  LorebookEntry,
  MemorySnapshot,
  Message,
  Preset,
  UserPersona,
} from '../types';

export interface CreateGroupChatInput {
  title: string;
  members: GroupMemberConfig[];
  presetMode: GroupPresetMode;
  relationshipNote: string;
  replyMode: GroupReplyMode;
  ensembleMode: boolean;
  openingMessage?: string;
}

export interface CharacterInput {
  id?: string;
  name: string;
  avatar?: string;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  alternateGreetings: string[];
  mesExample: string;
  creatorNotes: string;
  specVersion?: 'v2' | 'v3' | 'manual';
}

interface TavernState {
  initialized: boolean;
  characters: Character[];
  chats: Chat[];
  messages: Message[];
  memorySnapshots: MemorySnapshot[];
  lorebooks: LorebookEntry[];
  presets: Preset[];
  personas: UserPersona[];
  settings: AppSettings;
  activeCharacterId: string | null;
  activeChatId: string | null;
  isGenerating: boolean;
  generatingStage: 'idle' | 'selecting_memory' | 'streaming';
  generatingMessageId: string | null;
  abortController: AbortController | null;
  errorBanner: string | null;
  lastChatErrorDiagnostic: ErrorDiagnosticReport | null;
  memoryUpdateStatus: 'idle' | 'updating' | 'synced' | 'error';
  memoryUpdateError: string | null;
  lastMemoryErrorDiagnostic: ErrorDiagnosticReport | null;
  memoryRaceVersion: number;
  lastSemanticSelectedIds: string[];
  lastTriggeredArchiveSources: Record<string, ArchiveTriggerSource>;
  lastSemanticFallbackReason: string | null;

  init: () => Promise<void>;
  clearError: () => void;

  // 角色管理
  selectCharacter: (characterId: string) => Promise<void>;
  saveCharacter: (input: CharacterInput) => Promise<Character>;
  deleteCharacter: (characterId: string) => Promise<void>;

  // 對話管理
  selectChat: (chatId: string) => Promise<void>;
  createChat: (characterId: string, title?: string) => Promise<Chat>;
  renameChat: (chatId: string, title: string) => Promise<void>;
  deleteChat: (chatId: string) => Promise<void>;

  // 群組劇場管理（Phase 4）
  createGroupChat: (input: CreateGroupChatInput) => Promise<Chat>;
  updateGroupChatConfig: (
    chatId: string,
    updates: { title?: string; groupConfig?: Partial<GroupChatConfig> },
  ) => Promise<void>;
  toggleGroupEnsembleMode: (chatId?: string) => Promise<void>;
  setGroupReplyMode: (replyMode: GroupReplyMode, chatId?: string) => Promise<void>;
  toggleGroupMemberMute: (characterId: string, chatId?: string) => Promise<void>;
  triggerGroupCharacterReply: (characterId: string) => Promise<void>;
  triggerGroupEnsembleReply: () => Promise<void>;

  // 訊息與生成控制
  sendMessage: (content: string, options?: { targetCharacterId?: string }) => Promise<void>;
  stopGeneration: () => void;
  regenerateSwipe: (messageId: string) => Promise<void>;
  switchSwipe: (messageId: string, delta: -1 | 1) => Promise<void>;
  editMessage: (messageId: string, newContent: string) => Promise<void>;
  editAndResendUserMessage: (messageId: string, newContent: string) => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  truncateFromMessage: (messageId: string) => Promise<void>;
  branchFromMessage: (messageId: string) => Promise<Chat | null>;

  // Preset / Persona / Settings
  savePreset: (preset: Omit<Preset, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => Promise<Preset>;
  deletePreset: (presetId: string) => Promise<void>;
  savePersona: (persona: Omit<UserPersona, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => Promise<UserPersona>;
  deletePersona: (personaId: string) => Promise<void>;
  updateSettings: (partial: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  resetAllSettingsAndPrompts: (options?: { clearApiKeys?: boolean }) => Promise<void>;

  // 動態記憶管理（Phase 2）
  isMemoryEnabledForActiveChat: () => boolean;
  getActiveMemorySnapshot: () => MemorySnapshot | null;
  setChatMemoryEnabled: (chatId: string, enabled: boolean | undefined) => Promise<void>;
  saveManualMemoryState: (nextState: DynamicMemoryState) => Promise<MemorySnapshot | null>;
  clearChatMemory: () => Promise<void>;
  triggerMemoryUpdate: (mode?: 'auto' | 'manual') => Promise<void>;

  // 世界書管理（Phase 3）
  saveLorebookEntry: (
    entry: Omit<LorebookEntry, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => Promise<LorebookEntry>;
  toggleLorebookEntry: (entryId: string, enabled: boolean) => Promise<void>;
  deleteLorebookEntry: (entryId: string) => Promise<void>;
  importLorebookEntries: (entries: LorebookEntry[]) => Promise<void>;

  // 備份匯入後完整重載本機資料
  reloadAllFromDatabase: () => Promise<void>;

  // 除錯檢視
  getCurrentBuiltPrompt: () => BuiltPrompt | null;
}

function buildOpeningSwipes(character: Character): string[] {
  const list = [character.firstMes, ...character.alternateGreetings]
    .map((s) => s.trim())
    .filter(Boolean);
  return list;
}

function collectSettingsSecrets(settings: AppSettings): string[] {
  return [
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
}

function buildChatErrorDiagnosticReport({
  settings,
  preset,
  prompt,
  errorMessage,
  rawResponseExcerpt,
}: {
  settings: AppSettings;
  preset: Preset;
  prompt: BuiltPrompt;
  errorMessage: string;
  rawResponseExcerpt?: string;
}): ErrorDiagnosticReport {
  const provider = settings.activeProvider;
  const model =
    provider === 'gemini'
      ? settings.gemini.model
      : provider === 'vertex'
        ? settings.vertex.model
        : provider === 'openai'
          ? settings.openai.model
          : provider === 'claude'
            ? settings.claude.model
            : provider === 'grok'
              ? settings.grok.model
              : settings.local.model;

  const params: Record<string, unknown> = {
    temperature: preset.temperature,
    topP: preset.topP,
    maxTokens: preset.maxTokens,
    contextWindowMessages: preset.contextWindowMessages,
  };

  if (provider === 'gemini' || provider === 'vertex') {
    const cfg = provider === 'gemini' ? settings.gemini : settings.vertex;
    params.safetyMode = cfg.safetyMode;
    params.thinkingConfig = buildGoogleThinkingConfig(cfg) ?? 'default';
  } else if (provider === 'openai') {
    params.reasoningEffort = settings.openai.reasoningEffort;
  } else if (provider === 'grok') {
    params.reasoningEffort = settings.grok.reasoningEffort;
  } else if (provider === 'claude') {
    params.thinkingMode = settings.claude.thinkingMode;
    if (settings.claude.thinkingMode === 'budget') {
      params.thinkingBudget = settings.claude.thinkingBudget;
    }
    params.includeThoughts = settings.claude.includeThoughts;
  } else {
    params.reasoningEffort = settings.local.reasoningEffort;
    params.useSystemRoleForPhi = settings.local.useSystemRoleForPhi;
    params.strictAlternatingRoles = settings.local.strictAlternatingRoles;
  }

  return sanitizeErrorDiagnosticReport(
    {
      scope: 'chat',
      timestamp: Date.now(),
      provider,
      model,
      errorMessage,
      params,
      systemPrompt: prompt.sections.staticPrefix,
      dynamicContext: prompt.sections.dynamicContext || undefined,
      messages: prompt.sections.history.map((m) => ({
        order: m.order,
        role: m.role,
        content: m.content,
      })),
      postHistoryInstructions: prompt.sections.postHistoryInstructions || undefined,
      rawResponseExcerpt,
    },
    collectSettingsSecrets(settings),
  );
}

export const useTavernStore = create<TavernState>((set, get) => {
  const maybeTriggerAutoMemoryUpdate = (chatId: string) => {
    // 非同步背景檢查是否達記憶自動更新門檻（絕不阻塞使用者閱讀或送出下一則訊息）
    const latestState = get();
    if (
      latestState.isMemoryEnabledForActiveChat() &&
      latestState.settings.memory.autoUpdateEnabled &&
      latestState.activeChatId === chatId
    ) {
      const currentSnap = resolveActiveMemorySnapshot(
        latestState.messages,
        latestState.memorySnapshots,
      );
      const newTurns = countNewTurnsSinceSnapshot(latestState.messages, currentSnap);
      const interval = Math.max(
        1,
        Math.floor(latestState.settings.memory.updateIntervalTurns || 3),
      );
      if (newTurns >= interval) {
        void latestState.triggerMemoryUpdate('auto');
      }
    }
  };

  /**
   * 本輪送出主對話前的記憶語意挑卡與觸發來源計算（方案 A + B 融合）：
   * - 無候選卡片或未開啟語意挑卡時零延遲跳過，不切換 UI 階段
   * - 若外部中止訊號觸發則立即拋出 AbortError 停止生成
   */
  const resolveTurnArchiveSelection = async ({
    character,
    groupContext,
    persona,
    memoryEnabled,
    activeMemorySnap,
    historyMessages,
    signal,
  }: {
    character?: Character;
    groupContext?: GroupMemoryContext;
    persona: UserPersona;
    memoryEnabled: boolean;
    activeMemorySnap: MemorySnapshot | null;
    historyMessages: Message[];
    signal: AbortSignal;
  }): Promise<string[]> => {
    const state = get();
    if (!memoryEnabled || !activeMemorySnap) {
      set({
        generatingStage: 'streaming',
        lastSemanticSelectedIds: [],
        lastTriggeredArchiveSources: {},
        lastSemanticFallbackReason: null,
      });
      return [];
    }

    const archive = activeMemorySnap.state.archive;
    const maxTriggered = Math.max(0, Math.floor(state.settings.memory.maxTriggeredArchives ?? 5));
    const pinnedCount = archive.filter((e) => e.pinned).length;
    const hasNonPinnedCandidates = archive.some((e) => !e.pinned);
    const shouldCallSemantic =
      state.settings.memory.semanticArchiveSelectionEnabled &&
      hasNonPinnedCandidates &&
      maxTriggered > pinnedCount;

    let semanticSelectedIds: string[] = [];
    let fallbackReason: string | null = null;

    if (shouldCallSemantic) {
      set({ generatingStage: 'selecting_memory' });
      const res = await selectSemanticArchiveIds({
        settings: state.settings,
        character,
        groupContext,
        persona,
        memoryState: activeMemorySnap.state,
        messages: historyMessages,
        memoryEnabled,
        signal,
      });
      if (signal.aborted || res.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      semanticSelectedIds = res.selectedIds;
      fallbackReason = res.fallbackReason ?? null;
    }

    const triggered = resolveTriggeredArchives(archive, historyMessages, {
      archiveTriggerWindow: state.settings.memory.archiveTriggerWindow,
      maxTriggeredArchives: state.settings.memory.maxTriggeredArchives,
      semanticSelectedIds,
    });

    set({
      generatingStage: 'streaming',
      lastSemanticSelectedIds: semanticSelectedIds,
      lastTriggeredArchiveSources: triggered.sourceById,
      lastSemanticFallbackReason: fallbackReason,
    });

    return semanticSelectedIds;
  };

  /**
   * 共用串流生成管線（供單人對話、重發與群組接力共用）：
   * 負責寫入新 assistant 訊息、語意記憶檢索、組裝 Prompt、串流輸出、安全攔截診斷與完成後自動背景記憶觸發。
   */
  const streamNewAssistantReply = async ({
    chatId,
    character,
    group,
    preset,
    persona,
    historyBeforeReply,
    assistantMsg,
    controller: externalController,
    keepGeneratingOnComplete = false,
    skipAutoMemoryCheck = false,
  }: {
    chatId: string;
    character?: Character;
    group?: GroupPromptContext;
    preset: Preset;
    persona: UserPersona;
    historyBeforeReply: Message[];
    assistantMsg: Message;
    controller?: AbortController;
    keepGeneratingOnComplete?: boolean;
    skipAutoMemoryCheck?: boolean;
  }): Promise<'completed' | 'aborted' | 'error'> => {
    const state = get();
    const controller = externalController ?? new AbortController();

    set({
      messages: [...historyBeforeReply, assistantMsg],
      isGenerating: true,
      generatingStage: 'streaming',
      generatingMessageId: assistantMsg.id,
      abortController: controller,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
    });

    const memoryEnabled = state.isMemoryEnabledForActiveChat();
    const activeMemorySnap = memoryEnabled
      ? resolveActiveMemorySnapshot(historyBeforeReply, state.memorySnapshots)
      : null;

    let prompt: BuiltPrompt | null = null;
    let streamed = '';
    let streamedThought = '';
    try {
      const semanticSelectedIds = await resolveTurnArchiveSelection({
        character,
        groupContext: group ? { config: group.config, characters: group.characters } : undefined,
        persona,
        memoryEnabled,
        activeMemorySnap,
        historyMessages: historyBeforeReply,
        signal: controller.signal,
      });

      prompt = buildPrompt({
        preset,
        character,
        group,
        persona,
        messages: historyBeforeReply,
        dynamicMemoryState: activeMemorySnap?.state ?? null,
        lorebookEntries: state.lorebooks,
        lorebookTriggerWindow: state.settings.lorebookTriggerWindow,
        memoryOptions: {
          archiveTriggerWindow: state.settings.memory.archiveTriggerWindow,
          maxTriggeredArchives: state.settings.memory.maxTriggeredArchives,
          semanticSelectedIds,
          resolvedGuardrailPrompt: state.settings.memory.resolvedGuardrailPrompt,
          archiveGuardrailPrompt: state.settings.memory.archiveGuardrailPrompt,
        },
        localOptions: {
          useSystemRoleForPhi: state.settings.local.useSystemRoleForPhi,
          strictAlternatingRoles: state.settings.local.strictAlternatingRoles,
        },
      });

      await generateStreamWithActiveProvider({
        settings: state.settings,
        preset,
        prompt,
        signal: controller.signal,
        onThoughtChunk: (deltaThought) => {
          streamedThought += deltaThought;
          set((curr) => ({
            messages: curr.messages.map((m) =>
              m.id === assistantMsg.id ? { ...m, swipeThoughts: [streamedThought] } : m,
            ),
          }));
        },
        onChunk: (delta) => {
          streamed += delta;
          set((curr) => ({
            messages: curr.messages.map((m) =>
              m.id === assistantMsg.id ? { ...m, swipes: [streamed] } : m,
            ),
          }));
        },
      });

      const finalThought = streamedThought.trim() ? [streamedThought] : undefined;
      await db.messages.update(assistantMsg.id, {
        swipes: [streamed],
        swipeThoughts: finalThought,
      });
      const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
      set({
        chats,
        isGenerating: keepGeneratingOnComplete,
        generatingStage: keepGeneratingOnComplete ? 'streaming' : 'idle',
        generatingMessageId: keepGeneratingOnComplete ? assistantMsg.id : null,
        abortController: keepGeneratingOnComplete ? controller : null,
      });

      if (!skipAutoMemoryCheck) {
        maybeTriggerAutoMemoryUpdate(chatId);
      }
      return 'completed';
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (streamed.trim() || streamedThought.trim()) {
        await db.messages.update(assistantMsg.id, {
          swipes: [streamed],
          swipeThoughts: streamedThought.trim() ? [streamedThought] : undefined,
        });
      } else {
        await db.messages.delete(assistantMsg.id);
        set((curr) => ({
          messages: curr.messages.filter((m) => m.id !== assistantMsg.id),
        }));
      }

      const errMsg = err instanceof Error ? err.message : '生成過程發生未知錯誤';
      const diagnostic =
        isAbort || !prompt
          ? null
          : buildChatErrorDiagnosticReport({
              settings: state.settings,
              preset,
              prompt,
              errorMessage: errMsg,
              rawResponseExcerpt: streamed.trim() || undefined,
            });

      set({
        isGenerating: false,
        generatingStage: 'idle',
        generatingMessageId: null,
        abortController: null,
        errorBanner: isAbort ? null : diagnostic?.errorMessage ?? errMsg,
        lastChatErrorDiagnostic: diagnostic,
      });
      return isAbort ? 'aborted' : 'error';
    }
  };

  /**
   * 群組劇場回覆調度器：
   * - 支援指定單一角色插話、同台合演、單人智慧回與雙人接力
   * - 雙人接力共用單一 AbortController，點擊「停止生成」立即取消後續接力成員
   * - 整組接力全數完成後，才統一觸發一次背景記憶檢查，避免接力途中競態與浪費
   */
  const runGroupReplySequence = async ({
    chat,
    preset,
    persona,
    latestUserText = '',
    targetCharacterId,
    forceEnsemble = false,
  }: {
    chat: Chat & { isGroup: true; groupConfig: GroupChatConfig };
    preset: Preset;
    persona: UserPersona;
    latestUserText?: string;
    targetCharacterId?: string;
    forceEnsemble?: boolean;
  }) => {
    const state = get();
    const { groupConfig } = chat;
    const activeMembers = getActiveGroupMembers(groupConfig, state.characters);

    type ReplyStep =
      | { isEnsemble: true; targetCharacter: null }
      | { isEnsemble: false; targetCharacter: Character };

    const steps: ReplyStep[] = [];

    if (targetCharacterId) {
      const targetChar = state.characters.find((c) => c.id === targetCharacterId);
      const memberCfg = groupConfig.members.find((m) => m.characterId === targetCharacterId);
      if (!targetChar || !memberCfg) {
        set({ errorBanner: '找不到指定的群組成員，該角色可能已被刪除。' });
        return;
      }
      if (memberCfg.muted) {
        set({ errorBanner: `${targetChar.name} 目前處於暫離場狀態，請先取消靜音再點名。` });
        return;
      }
      steps.push({ isEnsemble: false, targetCharacter: targetChar });
    } else if (forceEnsemble) {
      if (activeMembers.length === 0) {
        set({ errorBanner: '群組內目前沒有未離場的活躍成員，請先取消靜音或編輯群組。' });
        return;
      }
      steps.push({ isEnsemble: true, targetCharacter: null });
    } else if (groupConfig.replyMode === 'manual') {
      // 全手動點名模式：僅保留使用者訊息，不自動觸發 AI
      return;
    } else if (groupConfig.ensembleMode) {
      if (activeMembers.length === 0) {
        set({ errorBanner: '群組內目前沒有未離場的活躍成員，請先取消靜音或編輯群組。' });
        return;
      }
      steps.push({ isEnsemble: true, targetCharacter: null });
    } else {
      const speakers = pickNextGroupSpeakers({
        config: groupConfig,
        characters: state.characters,
        messages: state.messages,
        latestUserText,
      });
      for (const speaker of speakers) {
        steps.push({ isEnsemble: false, targetCharacter: speaker });
      }
    }

    if (steps.length === 0) return;

    const controller = new AbortController();
    let allCompleted = true;

    for (let i = 0; i < steps.length; i += 1) {
      if (controller.signal.aborted) {
        allCompleted = false;
        break;
      }
      const step = steps[i];
      const currState = get();
      if (currState.activeChatId !== chat.id) {
        allCompleted = false;
        break;
      }

      const historyBeforeReply = currState.messages;
      const lastOrder =
        historyBeforeReply.length > 0 ? historyBeforeReply[historyBeforeReply.length - 1].order : -1;
      const now = Date.now();

      const assistantMsg: Message = {
        id: crypto.randomUUID(),
        chatId: chat.id,
        role: 'assistant',
        swipes: [''],
        swipeThoughts: [undefined],
        activeSwipeIndex: 0,
        createdAt: now,
        order: lastOrder + 1,
        speakerCharacterId: step.isEnsemble ? undefined : step.targetCharacter.id,
        isEnsembleReply: step.isEnsemble ? true : undefined,
      };

      await db.transaction('rw', [db.messages, db.chats], async () => {
        await db.messages.add(assistantMsg);
        await db.chats.update(chat.id, { updatedAt: now });
      });

      const outcome = await streamNewAssistantReply({
        chatId: chat.id,
        group: {
          config: groupConfig,
          characters: currState.characters,
          targetCharacter: step.targetCharacter,
          ensembleMode: step.isEnsemble,
        },
        preset,
        persona,
        historyBeforeReply,
        assistantMsg,
        controller,
        keepGeneratingOnComplete: i < steps.length - 1,
        skipAutoMemoryCheck: true,
      });

      if (outcome !== 'completed') {
        allCompleted = false;
        break;
      }
    }

    if (!allCompleted && get().isGenerating) {
      set({
        isGenerating: false,
        generatingStage: 'idle',
        generatingMessageId: null,
        abortController: null,
      });
    }

    if (allCompleted) {
      maybeTriggerAutoMemoryUpdate(chat.id);
    }
  };

  return {
  initialized: false,
  characters: [],
  chats: [],
  messages: [],
  memorySnapshots: [],
  lorebooks: [],
  presets: [],
  personas: [],
  settings: createDefaultAppSettings(),
  activeCharacterId: null,
  activeChatId: null,
  isGenerating: false,
  generatingStage: 'idle',
  generatingMessageId: null,
  abortController: null,
  errorBanner: null,
  lastChatErrorDiagnostic: null,
  memoryUpdateStatus: 'idle',
  memoryUpdateError: null,
  lastMemoryErrorDiagnostic: null,
  memoryRaceVersion: 0,
  lastSemanticSelectedIds: [],
  lastTriggeredArchiveSources: {},
  lastSemanticFallbackReason: null,

  clearError: () => set({ errorBanner: null, lastChatErrorDiagnostic: null }),

  init: async () => {
    await ensureDefaultData();
    const [characters, chats, presets, personas, lorebooks, storedSettings] = await Promise.all([
      db.characters.orderBy('updatedAt').reverse().toArray(),
      db.chats.orderBy('updatedAt').reverse().toArray(),
      db.presets.orderBy('updatedAt').reverse().toArray(),
      db.personas.orderBy('updatedAt').reverse().toArray(),
      db.lorebooks.orderBy('order').toArray(),
      db.settings.get('app'),
    ]);

    const settings = normalizeAppSettings(storedSettings);
    const activeCharacter = characters[0] ?? null;
    const charChats = activeCharacter
      ? chats.filter((c) => c.characterId === activeCharacter.id)
      : [];
    const activeChat = charChats[0] ?? null;
    const [messages, memorySnapshots] = activeChat
      ? await Promise.all([
          db.messages.where('chatId').equals(activeChat.id).sortBy('order'),
          db.memorySnapshots.where('chatId').equals(activeChat.id).sortBy('anchorOrder'),
        ])
      : [[], []];

    set({
      initialized: true,
      characters,
      chats,
      messages,
      memorySnapshots,
      lorebooks,
      presets,
      personas,
      settings,
      activeCharacterId: activeCharacter?.id ?? null,
      activeChatId: activeChat?.id ?? null,
      memoryUpdateStatus: memorySnapshots.length > 0 ? 'synced' : 'idle',
      memoryUpdateError: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
  },

  reloadAllFromDatabase: async () => {
    if (get().isGenerating) get().stopGeneration();
    await get().init();
  },

  selectCharacter: async (characterId: string) => {
    if (get().isGenerating) get().stopGeneration();
    const { chats } = get();
    const charChats = chats
      .filter((c) => c.characterId === characterId)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    let targetChat = charChats[0];
    if (!targetChat) {
      targetChat = await get().createChat(characterId);
      return;
    }

    const [messages, memorySnapshots] = await Promise.all([
      db.messages.where('chatId').equals(targetChat.id).sortBy('order'),
      db.memorySnapshots.where('chatId').equals(targetChat.id).sortBy('anchorOrder'),
    ]);
    set({
      activeCharacterId: characterId,
      activeChatId: targetChat.id,
      messages,
      memorySnapshots,
      memoryUpdateStatus: memorySnapshots.length > 0 ? 'synced' : 'idle',
      memoryUpdateError: null,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
  },

  saveCharacter: async (input: CharacterInput) => {
    const now = Date.now();
    const existing = input.id ? await db.characters.get(input.id) : undefined;
    const character: Character = {
      id: existing?.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      avatar: input.avatar,
      description: input.description,
      personality: input.personality,
      scenario: input.scenario,
      firstMes: input.firstMes,
      alternateGreetings: input.alternateGreetings.filter((g) => g.trim().length > 0),
      mesExample: input.mesExample,
      creatorNotes: input.creatorNotes,
      specVersion: input.specVersion ?? existing?.specVersion ?? 'manual',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await db.characters.put(character);
    const characters = await db.characters.orderBy('updatedAt').reverse().toArray();
    set({ characters });

    if (!existing) {
      await get().createChat(character.id);
    }
    return character;
  },

  deleteCharacter: async (characterId: string) => {
    if (get().isGenerating) get().stopGeneration();
    const prevActiveChat = get().chats.find((c) => c.id === get().activeChatId);
    const keepGroupActive = isGroupChat(prevActiveChat);

    // 僅刪除該角色的單人對話，完整保留引用過該角色的群組對話（由 UI 優雅降級）
    const charChats = await db.chats.where('characterId').equals(characterId).toArray();
    const chatIds = charChats.filter((c) => !isGroupChat(c)).map((c) => c.id);

    await db.transaction(
      'rw',
      [db.characters, db.chats, db.messages, db.memorySnapshots],
      async () => {
        await db.characters.delete(characterId);
        if (chatIds.length > 0) {
          await db.chats.bulkDelete(chatIds);
          await db.messages.where('chatId').anyOf(chatIds).delete();
          await db.memorySnapshots.where('chatId').anyOf(chatIds).delete();
        }
      },
    );

    const [characters, chats] = await Promise.all([
      db.characters.orderBy('updatedAt').reverse().toArray(),
      db.chats.orderBy('updatedAt').reverse().toArray(),
    ]);

    if (keepGroupActive) {
      set({ characters, chats });
      return;
    }

    const nextChar = characters[0] ?? null;
    const nextChat = nextChar
      ? chats.find((c) => c.characterId === nextChar.id && !isGroupChat(c)) ?? null
      : chats.find((c) => isGroupChat(c)) ?? null;
    const [messages, memorySnapshots] = nextChat
      ? await Promise.all([
          db.messages.where('chatId').equals(nextChat.id).sortBy('order'),
          db.memorySnapshots.where('chatId').equals(nextChat.id).sortBy('anchorOrder'),
        ])
      : [[], []];

    set({
      characters,
      chats,
      activeCharacterId: nextChat ? nextChat.characterId : (nextChar?.id ?? null),
      activeChatId: nextChat?.id ?? null,
      messages,
      memorySnapshots,
      memoryUpdateStatus: memorySnapshots.length > 0 ? 'synced' : 'idle',
      memoryUpdateError: null,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
  },

  selectChat: async (chatId: string) => {
    if (get().isGenerating) get().stopGeneration();
    const chat = get().chats.find((c) => c.id === chatId);
    if (!chat) return;
    const [messages, memorySnapshots] = await Promise.all([
      db.messages.where('chatId').equals(chatId).sortBy('order'),
      db.memorySnapshots.where('chatId').equals(chatId).sortBy('anchorOrder'),
    ]);
    set({
      activeCharacterId: chat.characterId,
      activeChatId: chat.id,
      messages,
      memorySnapshots,
      memoryUpdateStatus: memorySnapshots.length > 0 ? 'synced' : 'idle',
      memoryUpdateError: null,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
  },

  createChat: async (characterId: string, title?: string) => {
    if (get().isGenerating) get().stopGeneration();
    const character = get().characters.find((c) => c.id === characterId) ?? (await db.characters.get(characterId));
    const now = Date.now();
    const count = get().chats.filter((c) => c.characterId === characterId).length;
    const chat: Chat = {
      id: crypto.randomUUID(),
      characterId,
      title: title?.trim() || `新對話 ${count + 1}`,
      createdAt: now,
      updatedAt: now,
    };

    const messages: Message[] = [];
    const openingSwipes = character ? buildOpeningSwipes(character) : [];
    if (openingSwipes.length > 0) {
      messages.push({
        id: crypto.randomUUID(),
        chatId: chat.id,
        role: 'assistant',
        swipes: openingSwipes,
        activeSwipeIndex: 0,
        createdAt: now,
        order: 0,
      });
    }

    await db.transaction('rw', [db.chats, db.messages], async () => {
      await db.chats.add(chat);
      if (messages.length > 0) {
        await db.messages.bulkAdd(messages);
      }
    });

    const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
    set({
      chats,
      activeCharacterId: characterId,
      activeChatId: chat.id,
      messages,
      memorySnapshots: [],
      memoryUpdateStatus: 'idle',
      memoryUpdateError: null,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
    return chat;
  },

  renameChat: async (chatId: string, title: string) => {
    const clean = title.trim();
    if (!clean) return;
    await db.chats.update(chatId, { title: clean, updatedAt: Date.now() });
    const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
    set({ chats });
  },

  deleteChat: async (chatId: string) => {
    if (get().isGenerating && get().activeChatId === chatId) {
      get().stopGeneration();
    }
    const target = get().chats.find((c) => c.id === chatId);
    await db.transaction('rw', [db.chats, db.messages, db.memorySnapshots], async () => {
      await db.chats.delete(chatId);
      await db.messages.where('chatId').equals(chatId).delete();
      await db.memorySnapshots.where('chatId').equals(chatId).delete();
    });

    const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
    const { activeChatId, activeCharacterId } = get();
    if (activeChatId !== chatId) {
      set({ chats });
      return;
    }

    const charId = target?.characterId ?? activeCharacterId;
    const isDeletedGroup = isGroupChat(target);
    const sibling = isDeletedGroup
      ? (chats.find((c) => isGroupChat(c)) ?? chats[0] ?? null)
      : charId
        ? (chats.find((c) => c.characterId === charId && !isGroupChat(c)) ?? null)
        : null;
    if (sibling) {
      const [messages, memorySnapshots] = await Promise.all([
        db.messages.where('chatId').equals(sibling.id).sortBy('order'),
        db.memorySnapshots.where('chatId').equals(sibling.id).sortBy('anchorOrder'),
      ]);
      set({
        chats,
        activeCharacterId: sibling.characterId,
        activeChatId: sibling.id,
        messages,
        memorySnapshots,
        memoryUpdateStatus: memorySnapshots.length > 0 ? 'synced' : 'idle',
        memoryUpdateError: null,
        errorBanner: null,
        lastChatErrorDiagnostic: null,
        lastMemoryErrorDiagnostic: null,
        lastSemanticSelectedIds: [],
        lastTriggeredArchiveSources: {},
        lastSemanticFallbackReason: null,
      });
    } else if (!isDeletedGroup && charId && charId !== GROUP_CHAT_CHARACTER_ID) {
      set({
        chats,
        activeChatId: null,
        messages: [],
        memorySnapshots: [],
        memoryUpdateStatus: 'idle',
        memoryUpdateError: null,
        errorBanner: null,
        lastChatErrorDiagnostic: null,
        lastMemoryErrorDiagnostic: null,
      });
      await get().createChat(charId);
    } else {
      const fallbackChar = get().characters[0] ?? null;
      set({
        chats,
        activeCharacterId: fallbackChar?.id ?? null,
        activeChatId: null,
        messages: [],
        memorySnapshots: [],
        memoryUpdateStatus: 'idle',
        memoryUpdateError: null,
        errorBanner: null,
        lastChatErrorDiagnostic: null,
        lastMemoryErrorDiagnostic: null,
        lastSemanticSelectedIds: [],
        lastTriggeredArchiveSources: {},
        lastSemanticFallbackReason: null,
      });
    }
  },

  createGroupChat: async (input: CreateGroupChatInput) => {
    if (get().isGenerating) get().stopGeneration();
    const now = Date.now();
    const normalizedMembers: GroupMemberConfig[] = input.members
      .slice(0, 4)
      .map((m, idx) => ({
        characterId: m.characterId,
        castRole: m.castRole,
        order: idx,
        muted: m.muted ? true : undefined,
      }));

    const groupConfig: GroupChatConfig = {
      members: normalizedMembers,
      presetMode: input.presetMode,
      relationshipNote: input.relationshipNote.trim(),
      replyMode: input.replyMode,
      ensembleMode: Boolean(input.ensembleMode),
    };

    const existingGroupCount = get().chats.filter((c) => isGroupChat(c)).length;
    const chat: Chat = {
      id: crypto.randomUUID(),
      characterId: GROUP_CHAT_CHARACTER_ID,
      title: input.title.trim() || `群組劇場 ${existingGroupCount + 1}`,
      isGroup: true,
      groupConfig,
      createdAt: now,
      updatedAt: now,
    };

    const messages: Message[] = [];
    const opening = input.openingMessage?.trim();
    if (opening) {
      messages.push({
        id: crypto.randomUUID(),
        chatId: chat.id,
        role: 'assistant',
        swipes: [opening],
        activeSwipeIndex: 0,
        createdAt: now,
        order: 0,
        isEnsembleReply: true,
      });
    }

    await db.transaction('rw', [db.chats, db.messages], async () => {
      await db.chats.add(chat);
      if (messages.length > 0) {
        await db.messages.bulkAdd(messages);
      }
    });

    const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
    set({
      chats,
      activeCharacterId: GROUP_CHAT_CHARACTER_ID,
      activeChatId: chat.id,
      messages,
      memorySnapshots: [],
      memoryUpdateStatus: 'idle',
      memoryUpdateError: null,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
    return chat;
  },

  updateGroupChatConfig: async (chatId, updates) => {
    const existing = get().chats.find((c) => c.id === chatId) ?? (await db.chats.get(chatId));
    if (!existing || !isGroupChat(existing)) return;

    const nextConfig: GroupChatConfig = {
      ...cloneGroupChatConfig(existing.groupConfig),
      ...(updates.groupConfig ?? {}),
    };
    if (updates.groupConfig?.members) {
      nextConfig.members = updates.groupConfig.members.slice(0, 4).map((m, idx) => ({
        characterId: m.characterId,
        castRole: m.castRole,
        order: idx,
        muted: m.muted ? true : undefined,
      }));
    }

    const patch: Partial<Chat> = {
      groupConfig: nextConfig,
      updatedAt: Date.now(),
    };
    if (typeof updates.title === 'string' && updates.title.trim()) {
      patch.title = updates.title.trim();
    }

    await db.chats.update(chatId, patch);
    const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
    set({ chats });
  },

  toggleGroupEnsembleMode: async (chatId) => {
    const targetId = chatId ?? get().activeChatId;
    if (!targetId) return;
    const chat = get().chats.find((c) => c.id === targetId);
    if (!isGroupChat(chat)) return;
    await get().updateGroupChatConfig(targetId, {
      groupConfig: { ensembleMode: !chat.groupConfig.ensembleMode },
    });
  },

  setGroupReplyMode: async (replyMode, chatId) => {
    const targetId = chatId ?? get().activeChatId;
    if (!targetId) return;
    const chat = get().chats.find((c) => c.id === targetId);
    if (!isGroupChat(chat)) return;
    await get().updateGroupChatConfig(targetId, {
      groupConfig: { replyMode },
    });
  },

  toggleGroupMemberMute: async (characterId, chatId) => {
    const targetId = chatId ?? get().activeChatId;
    if (!targetId) return;
    const chat = get().chats.find((c) => c.id === targetId);
    if (!isGroupChat(chat)) return;
    const nextMembers = chat.groupConfig.members.map((m) =>
      m.characterId === characterId ? { ...m, muted: !m.muted || undefined } : m,
    );
    await get().updateGroupChatConfig(targetId, {
      groupConfig: { members: nextMembers },
    });
  },

  triggerGroupCharacterReply: async (characterId: string) => {
    const state = get();
    if (state.isGenerating || !state.activeChatId) return;
    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    if (!isGroupChat(activeChat)) return;
    const preset = state.presets.find((p) => p.id === state.settings.activePresetId) ?? state.presets[0];
    const persona = state.personas.find((p) => p.id === state.settings.activePersonaId) ?? state.personas[0];
    if (!preset || !persona) return;

    await runGroupReplySequence({
      chat: activeChat,
      preset,
      persona,
      targetCharacterId: characterId,
    });
  },

  triggerGroupEnsembleReply: async () => {
    const state = get();
    if (state.isGenerating || !state.activeChatId) return;
    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    if (!isGroupChat(activeChat)) return;
    const preset = state.presets.find((p) => p.id === state.settings.activePresetId) ?? state.presets[0];
    const persona = state.personas.find((p) => p.id === state.settings.activePersonaId) ?? state.personas[0];
    if (!preset || !persona) return;

    await runGroupReplySequence({
      chat: activeChat,
      preset,
      persona,
      forceEnsemble: true,
    });
  },

  sendMessage: async (content: string, options?: { targetCharacterId?: string }) => {
    const clean = content.trim();
    const state = get();
    if (!clean || state.isGenerating || !state.activeChatId) return;

    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    const preset = state.presets.find((p) => p.id === state.settings.activePresetId) ?? state.presets[0];
    const persona = state.personas.find((p) => p.id === state.settings.activePersonaId) ?? state.personas[0];
    if (!activeChat || !preset || !persona) return;

    const now = Date.now();
    const lastOrder = state.messages.length > 0 ? state.messages[state.messages.length - 1].order : -1;

    const userMsg: Message = {
      id: crypto.randomUUID(),
      chatId: state.activeChatId,
      role: 'user',
      swipes: [clean],
      activeSwipeIndex: 0,
      createdAt: now,
      order: lastOrder + 1,
    };

    if (isGroupChat(activeChat)) {
      await db.transaction('rw', [db.messages, db.chats], async () => {
        await db.messages.add(userMsg);
        await db.chats.update(activeChat.id, { updatedAt: now });
      });
      const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
      set({
        chats,
        messages: [...state.messages, userMsg],
        errorBanner: null,
        lastChatErrorDiagnostic: null,
      });

      await runGroupReplySequence({
        chat: activeChat,
        preset,
        persona,
        latestUserText: clean,
        targetCharacterId: options?.targetCharacterId,
      });
      return;
    }

    if (!state.activeCharacterId) return;
    const character = state.characters.find((c) => c.id === state.activeCharacterId);
    if (!character) return;

    const assistantMsg: Message = {
      id: crypto.randomUUID(),
      chatId: state.activeChatId,
      role: 'assistant',
      swipes: [''],
      swipeThoughts: [undefined],
      activeSwipeIndex: 0,
      createdAt: now + 1,
      order: lastOrder + 2,
    };

    await db.transaction('rw', [db.messages, db.chats], async () => {
      await db.messages.bulkAdd([userMsg, assistantMsg]);
      await db.chats.update(state.activeChatId!, { updatedAt: now });
    });

    await streamNewAssistantReply({
      chatId: state.activeChatId,
      character,
      preset,
      persona,
      historyBeforeReply: [...state.messages, userMsg],
      assistantMsg,
    });
  },

  stopGeneration: () => {
    const controller = get().abortController;
    if (controller) {
      controller.abort();
    }
  },

  regenerateSwipe: async (messageId: string) => {
    const state = get();
    if (state.isGenerating || !state.activeChatId) return;

    const targetIndex = state.messages.findIndex((m) => m.id === messageId);
    if (targetIndex < 0) return;
    const targetMsg = state.messages[targetIndex];
    if (targetMsg.role !== 'assistant') return;

    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    const preset = state.presets.find((p) => p.id === state.settings.activePresetId) ?? state.presets[0];
    const persona = state.personas.find((p) => p.id === state.settings.activePersonaId) ?? state.personas[0];
    if (!activeChat || !preset || !persona) return;

    let character: Character | undefined;
    let group: GroupPromptContext | undefined;

    if (isGroupChat(activeChat)) {
      const isEnsemble = Boolean(targetMsg.isEnsembleReply || !targetMsg.speakerCharacterId);
      if (isEnsemble) {
        if (getActiveGroupMembers(activeChat.groupConfig, state.characters).length === 0) {
          set({ errorBanner: '群組內目前沒有活躍成員，無法重骰同台合演氣泡。' });
          return;
        }
        group = {
          config: activeChat.groupConfig,
          characters: state.characters,
          targetCharacter: null,
          ensembleMode: true,
        };
      } else {
        const speaker = state.characters.find((c) => c.id === targetMsg.speakerCharacterId);
        if (!speaker) {
          set({ errorBanner: '該氣泡的發言角色已被刪除，無法重新生成此版本。' });
          return;
        }
        group = {
          config: activeChat.groupConfig,
          characters: state.characters,
          targetCharacter: speaker,
          ensembleMode: false,
        };
      }
    } else {
      character = state.characters.find((c) => c.id === state.activeCharacterId);
      if (!character) return;
    }

    const historyBefore = state.messages.slice(0, targetIndex);
    const prevSwipes = [...targetMsg.swipes];
    const prevThoughts: Array<string | undefined> = Array.from(
      { length: prevSwipes.length },
      (_, idx) => targetMsg.swipeThoughts?.[idx],
    );
    const prevIndex = targetMsg.activeSwipeIndex;
    const newSwipeIndex = prevSwipes.length;
    const controller = new AbortController();

    set((curr) => ({
      messages: curr.messages.map((m) =>
        m.id === messageId
          ? {
              ...m,
              swipes: [...prevSwipes, ''],
              swipeThoughts: [...prevThoughts, undefined],
              activeSwipeIndex: newSwipeIndex,
            }
          : m,
      ),
      isGenerating: true,
      generatingStage: 'streaming',
      generatingMessageId: messageId,
      abortController: controller,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
    }));

    const memoryEnabled = state.isMemoryEnabledForActiveChat();
    const activeMemorySnap = memoryEnabled
      ? resolveActiveMemorySnapshot(historyBefore, state.memorySnapshots)
      : null;

    let prompt: BuiltPrompt | null = null;
    let streamed = '';
    let streamedThought = '';
    try {
      const semanticSelectedIds = await resolveTurnArchiveSelection({
        character,
        groupContext: group ? { config: group.config, characters: group.characters } : undefined,
        persona,
        memoryEnabled,
        activeMemorySnap,
        historyMessages: historyBefore,
        signal: controller.signal,
      });

      prompt = buildPrompt({
        preset,
        character,
        group,
        persona,
        messages: historyBefore,
        dynamicMemoryState: activeMemorySnap?.state ?? null,
        lorebookEntries: state.lorebooks,
        lorebookTriggerWindow: state.settings.lorebookTriggerWindow,
        memoryOptions: {
          archiveTriggerWindow: state.settings.memory.archiveTriggerWindow,
          maxTriggeredArchives: state.settings.memory.maxTriggeredArchives,
          semanticSelectedIds,
          resolvedGuardrailPrompt: state.settings.memory.resolvedGuardrailPrompt,
          archiveGuardrailPrompt: state.settings.memory.archiveGuardrailPrompt,
        },
        localOptions: {
          useSystemRoleForPhi: state.settings.local.useSystemRoleForPhi,
          strictAlternatingRoles: state.settings.local.strictAlternatingRoles,
        },
      });

      await generateStreamWithActiveProvider({
        settings: state.settings,
        preset,
        prompt,
        signal: controller.signal,
        onThoughtChunk: (deltaThought) => {
          streamedThought += deltaThought;
          set((curr) => ({
            messages: curr.messages.map((m) => {
              if (m.id !== messageId) return m;
              return {
                ...m,
                swipeThoughts: [...prevThoughts, streamedThought],
                activeSwipeIndex: newSwipeIndex,
              };
            }),
          }));
        },
        onChunk: (delta) => {
          streamed += delta;
          set((curr) => ({
            messages: curr.messages.map((m) => {
              if (m.id !== messageId) return m;
              const nextSwipes = [...prevSwipes, streamed];
              return { ...m, swipes: nextSwipes, activeSwipeIndex: newSwipeIndex };
            }),
          }));
        },
      });

      const finalSwipes = [...prevSwipes, streamed];
      const finalThoughts = [...prevThoughts, streamedThought.trim() ? streamedThought : undefined];
      const hasAnyThought = finalThoughts.some(Boolean);
      await db.messages.update(messageId, {
        swipes: finalSwipes,
        swipeThoughts: hasAnyThought ? finalThoughts : undefined,
        activeSwipeIndex: newSwipeIndex,
      });
      await db.chats.update(state.activeChatId, { updatedAt: Date.now() });

      set({
        isGenerating: false,
        generatingStage: 'idle',
        generatingMessageId: null,
        abortController: null,
      });
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (streamed.trim() || streamedThought.trim()) {
        const finalSwipes = [...prevSwipes, streamed];
        const finalThoughts = [
          ...prevThoughts,
          streamedThought.trim() ? streamedThought : undefined,
        ];
        await db.messages.update(messageId, {
          swipes: finalSwipes,
          swipeThoughts: finalThoughts.some(Boolean) ? finalThoughts : undefined,
          activeSwipeIndex: newSwipeIndex,
        });
      } else {
        set((curr) => ({
          messages: curr.messages.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  swipes: prevSwipes,
                  swipeThoughts: targetMsg.swipeThoughts,
                  activeSwipeIndex: prevIndex,
                }
              : m,
          ),
        }));
      }

      const errMsg = err instanceof Error ? err.message : '重新生成失敗';
      const diagnostic =
        isAbort || !prompt
          ? null
          : buildChatErrorDiagnosticReport({
              settings: state.settings,
              preset,
              prompt,
              errorMessage: errMsg,
              rawResponseExcerpt: streamed.trim() || undefined,
            });

      set({
        isGenerating: false,
        generatingStage: 'idle',
        generatingMessageId: null,
        abortController: null,
        errorBanner: isAbort ? null : diagnostic?.errorMessage ?? errMsg,
        lastChatErrorDiagnostic: diagnostic,
      });
    }
  },

  switchSwipe: async (messageId: string, delta: -1 | 1) => {
    const msg = get().messages.find((m) => m.id === messageId);
    if (!msg || msg.swipes.length <= 1) return;
    const nextIndex = (msg.activeSwipeIndex + delta + msg.swipes.length) % msg.swipes.length;
    await db.messages.update(messageId, { activeSwipeIndex: nextIndex });
    set((curr) => ({
      messages: curr.messages.map((m) =>
        m.id === messageId ? { ...m, activeSwipeIndex: nextIndex } : m,
      ),
    }));
  },

  editMessage: async (messageId: string, newContent: string) => {
    const msg = get().messages.find((m) => m.id === messageId);
    if (!msg) return;
    const nextSwipes = [...msg.swipes];
    nextSwipes[msg.activeSwipeIndex] = newContent;
    await db.messages.update(messageId, { swipes: nextSwipes });
    set((curr) => ({
      messages: curr.messages.map((m) =>
        m.id === messageId ? { ...m, swipes: nextSwipes } : m,
      ),
    }));
  },

  editAndResendUserMessage: async (messageId: string, newContent: string) => {
    const clean = newContent.trim();
    const state = get();
    if (!clean || state.isGenerating || !state.activeChatId) return;

    const targetMsg = state.messages.find((m) => m.id === messageId);
    if (!targetMsg || targetMsg.role !== 'user') return;

    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    const preset = state.presets.find((p) => p.id === state.settings.activePresetId) ?? state.presets[0];
    const persona = state.personas.find((p) => p.id === state.settings.activePersonaId) ?? state.personas[0];
    if (!activeChat || !preset || !persona) return;

    const nextSwipes = [...targetMsg.swipes];
    nextSwipes[targetMsg.activeSwipeIndex] = clean;

    const trailingIds = state.messages
      .filter((m) => m.order > targetMsg.order)
      .map((m) => m.id);
    const trailingSet = new Set(trailingIds);

    const historyBeforeReply = state.messages
      .filter((m) => m.order <= targetMsg.order)
      .map((m) => (m.id === messageId ? { ...m, swipes: nextSwipes } : m));
    const remainingSnapshots = state.memorySnapshots.filter(
      (s) => !trailingSet.has(s.anchorMessageId),
    );

    const now = Date.now();

    if (isGroupChat(activeChat)) {
      await db.transaction('rw', [db.messages, db.memorySnapshots, db.chats], async () => {
        await db.messages.update(messageId, { swipes: nextSwipes });
        if (trailingIds.length > 0) {
          await db.messages.bulkDelete(trailingIds);
          await db.memorySnapshots.where('anchorMessageId').anyOf(trailingIds).delete();
        }
        await db.chats.update(activeChat.id, { updatedAt: now });
      });

      // 遞增競態版本號，確保任何進行中的舊背景記憶提取自動作廢
      set((curr) => ({
        messages: historyBeforeReply,
        memorySnapshots: remainingSnapshots,
        memoryRaceVersion: curr.memoryRaceVersion + 1,
        memoryUpdateStatus: remainingSnapshots.length > 0 ? 'synced' : 'idle',
        memoryUpdateError: null,
      }));

      await runGroupReplySequence({
        chat: activeChat,
        preset,
        persona,
        latestUserText: clean,
      });
      return;
    }

    const character = state.characters.find((c) => c.id === state.activeCharacterId);
    if (!character) return;

    const assistantMsg: Message = {
      id: crypto.randomUUID(),
      chatId: state.activeChatId,
      role: 'assistant',
      swipes: [''],
      swipeThoughts: [undefined],
      activeSwipeIndex: 0,
      createdAt: now + 1,
      order: targetMsg.order + 1,
    };

    await db.transaction('rw', [db.messages, db.memorySnapshots, db.chats], async () => {
      await db.messages.update(messageId, { swipes: nextSwipes });
      if (trailingIds.length > 0) {
        await db.messages.bulkDelete(trailingIds);
        await db.memorySnapshots.where('anchorMessageId').anyOf(trailingIds).delete();
      }
      await db.messages.add(assistantMsg);
      await db.chats.update(state.activeChatId!, { updatedAt: now });
    });

    // 遞增競態版本號，確保任何進行中的舊背景記憶提取自動作廢
    set((curr) => ({
      messages: historyBeforeReply,
      memorySnapshots: remainingSnapshots,
      memoryRaceVersion: curr.memoryRaceVersion + 1,
      memoryUpdateStatus: remainingSnapshots.length > 0 ? 'synced' : 'idle',
      memoryUpdateError: null,
    }));

    await streamNewAssistantReply({
      chatId: state.activeChatId,
      character,
      preset,
      persona,
      historyBeforeReply,
      assistantMsg,
    });
  },

  deleteMessage: async (messageId: string) => {
    if (get().isGenerating) return;
    await db.transaction('rw', [db.messages, db.memorySnapshots], async () => {
      await db.messages.delete(messageId);
      await db.memorySnapshots.where('anchorMessageId').equals(messageId).delete();
    });
    set((curr) => ({
      messages: curr.messages.filter((m) => m.id !== messageId),
      memorySnapshots: curr.memorySnapshots.filter((s) => s.anchorMessageId !== messageId),
      memoryRaceVersion: curr.memoryRaceVersion + 1,
    }));
  },

  truncateFromMessage: async (messageId: string) => {
    if (get().isGenerating) return;
    const { messages } = get();
    const target = messages.find((m) => m.id === messageId);
    if (!target) return;
    const toDelete = messages.filter((m) => m.order >= target.order).map((m) => m.id);
    const toDeleteSet = new Set(toDelete);
    await db.transaction('rw', [db.messages, db.memorySnapshots], async () => {
      await db.messages.bulkDelete(toDelete);
      await db.memorySnapshots.where('anchorMessageId').anyOf(toDelete).delete();
    });
    set((curr) => ({
      messages: curr.messages.filter((m) => m.order < target.order),
      memorySnapshots: curr.memorySnapshots.filter((s) => !toDeleteSet.has(s.anchorMessageId)),
      memoryRaceVersion: curr.memoryRaceVersion + 1,
    }));
  },

  branchFromMessage: async (messageId: string) => {
    if (get().isGenerating) return null;
    const { activeChatId, activeCharacterId, chats, messages, memorySnapshots } = get();
    if (!activeChatId || !activeCharacterId) return null;

    const currentChat = chats.find((c) => c.id === activeChatId);
    const target = messages.find((m) => m.id === messageId);
    if (!currentChat || !target) return null;

    const now = Date.now();
    const branchChat: Chat = {
      id: crypto.randomUUID(),
      characterId: currentChat.characterId,
      title: `${currentChat.title} (分支)`,
      memoryEnabled: currentChat.memoryEnabled,
      isGroup: currentChat.isGroup,
      groupConfig: currentChat.groupConfig ? cloneGroupChatConfig(currentChat.groupConfig) : undefined,
      createdAt: now,
      updatedAt: now,
    };

    const oldToNewMessageId = new Map<string, string>();
    const clonedMessages: Message[] = messages
      .filter((m) => m.order <= target.order)
      .map((m, idx) => {
        const newId = crypto.randomUUID();
        oldToNewMessageId.set(m.id, newId);
        return {
          id: newId,
          chatId: branchChat.id,
          role: m.role,
          swipes: [...m.swipes],
          swipeThoughts: m.swipeThoughts ? [...m.swipeThoughts] : undefined,
          activeSwipeIndex: m.activeSwipeIndex,
          createdAt: m.createdAt,
          order: idx,
          memorySnapshotId: m.memorySnapshotId,
          speakerCharacterId: m.speakerCharacterId,
          isEnsembleReply: m.isEnsembleReply,
        };
      });

    const clonedSnapshots = cloneSnapshotsForBranch(
      memorySnapshots,
      oldToNewMessageId,
      branchChat.id,
    );

    await db.transaction('rw', [db.chats, db.messages, db.memorySnapshots], async () => {
      await db.chats.add(branchChat);
      if (clonedMessages.length > 0) {
        await db.messages.bulkAdd(clonedMessages);
      }
      if (clonedSnapshots.length > 0) {
        await db.memorySnapshots.bulkAdd(clonedSnapshots);
      }
    });

    const nextChats = await db.chats.orderBy('updatedAt').reverse().toArray();
    set({
      chats: nextChats,
      activeChatId: branchChat.id,
      messages: clonedMessages,
      memorySnapshots: clonedSnapshots,
      memoryUpdateStatus: clonedSnapshots.length > 0 ? 'synced' : 'idle',
      memoryUpdateError: null,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
    return branchChat;
  },

  savePreset: async (input) => {
    const now = Date.now();
    const existing = input.id ? await db.presets.get(input.id) : undefined;
    const preset: Preset = {
      ...input,
      id: existing?.id ?? crypto.randomUUID(),
      name: input.name.trim() || '未命名預設集',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.presets.put(preset);
    const presets = await db.presets.orderBy('updatedAt').reverse().toArray();
    set({ presets });
    return preset;
  },

  deletePreset: async (presetId: string) => {
    if (get().presets.length <= 1) return;
    await db.presets.delete(presetId);
    const presets = await db.presets.orderBy('updatedAt').reverse().toArray();
    const { settings } = get();
    if (settings.activePresetId === presetId && presets[0]) {
      const nextSettings: AppSettings = { ...settings, activePresetId: presets[0].id };
      await db.settings.put(nextSettings);
      set({ presets, settings: nextSettings });
    } else {
      set({ presets });
    }
  },

  savePersona: async (input) => {
    const now = Date.now();
    const existing = input.id ? await db.personas.get(input.id) : undefined;
    const persona: UserPersona = {
      ...input,
      id: existing?.id ?? crypto.randomUUID(),
      name: input.name.trim() || '旅人',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.personas.put(persona);
    const personas = await db.personas.orderBy('updatedAt').reverse().toArray();
    set({ personas });
    return persona;
  },

  deletePersona: async (personaId: string) => {
    if (get().personas.length <= 1) return;
    await db.personas.delete(personaId);
    const personas = await db.personas.orderBy('updatedAt').reverse().toArray();
    const { settings } = get();
    if (settings.activePersonaId === personaId && personas[0]) {
      const nextSettings: AppSettings = { ...settings, activePersonaId: personas[0].id };
      await db.settings.put(nextSettings);
      set({ personas, settings: nextSettings });
    } else {
      set({ personas });
    }
  },

  updateSettings: async (partial) => {
    const next: AppSettings = {
      ...get().settings,
      ...partial,
      id: 'app',
    };
    set({ settings: next });
    await db.settings.put(next);
  },

  resetAllSettingsAndPrompts: async (options) => {
    if (get().isGenerating) get().stopGeneration();

    const clearApiKeys = options?.clearApiKeys === true;
    const { settings: current, personas } = get();
    const fresh = createDefaultAppSettings();

    // 確保 activePersonaId 指向仍存在的人設（完整保留 personas 不刪除）
    const activePersonaId = personas.some((p) => p.id === current.activePersonaId)
      ? current.activePersonaId
      : (personas[0]?.id ?? fresh.activePersonaId);

    const rawNextSettings: AppSettings = clearApiKeys
      ? {
          ...fresh,
          activePresetId: DEFAULT_PRESET_ID,
          activePersonaId,
        }
      : {
          ...fresh,
          activeProvider: current.activeProvider,
          activePresetId: DEFAULT_PRESET_ID,
          activePersonaId,
          gemini: {
            ...fresh.gemini,
            apiKey: current.gemini.apiKey,
            model: current.gemini.model,
            cachedModels: [...current.gemini.cachedModels],
          },
          vertex: {
            ...fresh.vertex,
            apiKey: current.vertex.apiKey,
            projectId: current.vertex.projectId,
            region: current.vertex.region,
            model: current.vertex.model,
            cachedModels: [...current.vertex.cachedModels],
            customModels: [...current.vertex.customModels],
          },
          openai: {
            ...fresh.openai,
            apiKey: current.openai.apiKey,
            baseUrl: current.openai.baseUrl,
            model: current.openai.model,
            cachedModels: [...current.openai.cachedModels],
          },
          claude: {
            ...fresh.claude,
            apiKey: current.claude.apiKey,
            baseUrl: current.claude.baseUrl,
            model: current.claude.model,
            cachedModels: [...current.claude.cachedModels],
          },
          grok: {
            ...fresh.grok,
            apiKey: current.grok.apiKey,
            baseUrl: current.grok.baseUrl,
            model: current.grok.model,
            cachedModels: [...current.grok.cachedModels],
          },
          local: {
            ...fresh.local,
            baseUrl: current.local.baseUrl,
            apiKey: current.local.apiKey,
            model: current.local.model,
            cachedModels: [...current.local.cachedModels],
          },
        };

    // 經由 normalizeAppSettings 確保 Android 原生環境不保留 local 引擎
    const nextSettings = normalizeAppSettings(rawNextSettings);

    const now = Date.now();
    const existingDefault = await db.presets.get(DEFAULT_PRESET_ID);
    const defaultPreset: Preset = {
      ...createDefaultPreset(now),
      createdAt: existingDefault?.createdAt ?? now,
      updatedAt: now,
    };

    // 僅重設 settings 與系統預設集 preset-default-rp，絕不更動角色、對話、記憶、世界書、人設及其他自訂預設集
    await db.transaction('rw', [db.settings, db.presets], async () => {
      await db.presets.put(defaultPreset);
      await db.settings.put(nextSettings);
    });

    const presets = await db.presets.orderBy('updatedAt').reverse().toArray();
    set({
      settings: nextSettings,
      presets,
      errorBanner: null,
      lastChatErrorDiagnostic: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
  },

  isMemoryEnabledForActiveChat: () => {
    const { activeChatId, chats, settings } = get();
    const chat = chats.find((c) => c.id === activeChatId);
    if (chat && typeof chat.memoryEnabled === 'boolean') {
      return chat.memoryEnabled;
    }
    return settings.memory.enabled;
  },

  getActiveMemorySnapshot: () => {
    const { messages, memorySnapshots } = get();
    return resolveActiveMemorySnapshot(messages, memorySnapshots);
  },

  setChatMemoryEnabled: async (chatId: string, enabled: boolean | undefined) => {
    await db.chats.update(chatId, { memoryEnabled: enabled, updatedAt: Date.now() });
    const chats = await db.chats.orderBy('updatedAt').reverse().toArray();
    set({ chats });
  },

  saveManualMemoryState: async (nextState: DynamicMemoryState) => {
    const { activeChatId, messages, memorySnapshots } = get();
    if (!activeChatId) return null;

    const sorted = [...messages].sort((a, b) => a.order - b.order);
    const lastMsg = sorted[sorted.length - 1];
    const anchorMessageId = lastMsg ? lastMsg.id : '';
    const anchorSwipeIndex = lastMsg ? getMessageAnchorSwipeIndex(lastMsg) : 0;
    const anchorOrder = lastMsg ? lastMsg.order : -1;
    const now = Date.now();

    const existing = memorySnapshots.find(
      (s) => s.anchorMessageId === anchorMessageId && s.anchorSwipeIndex === anchorSwipeIndex,
    );

    const snapshot: MemorySnapshot = {
      id: existing?.id ?? crypto.randomUUID(),
      chatId: activeChatId,
      anchorMessageId,
      anchorSwipeIndex,
      anchorOrder,
      source: 'manual',
      state: cloneMemoryState(nextState),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await db.transaction('rw', [db.memorySnapshots, db.messages], async () => {
      await db.memorySnapshots.put(snapshot);
      if (lastMsg) {
        await db.messages.update(lastMsg.id, { memorySnapshotId: snapshot.id });
      }
    });

    const refreshed = await db.memorySnapshots
      .where('chatId')
      .equals(activeChatId)
      .sortBy('anchorOrder');

    set({
      memorySnapshots: refreshed,
      memoryUpdateStatus: 'synced',
      memoryUpdateError: null,
    });
    return snapshot;
  },

  clearChatMemory: async () => {
    const { activeChatId } = get();
    if (!activeChatId) return;
    await db.memorySnapshots.where('chatId').equals(activeChatId).delete();
    set({
      memorySnapshots: [],
      memoryUpdateStatus: 'idle',
      memoryUpdateError: null,
      lastMemoryErrorDiagnostic: null,
      lastSemanticSelectedIds: [],
      lastTriggeredArchiveSources: {},
      lastSemanticFallbackReason: null,
    });
  },

  triggerMemoryUpdate: async (mode: 'auto' | 'manual' = 'manual') => {
    const startState = get();
    if (!startState.activeChatId) return;
    if (startState.memoryUpdateStatus === 'updating') return;

    const activeChat = startState.chats.find((c) => c.id === startState.activeChatId);
    const persona =
      startState.personas.find((p) => p.id === startState.settings.activePersonaId) ??
      startState.personas[0];
    if (!activeChat || !persona) return;

    const groupContext: GroupMemoryContext | undefined = isGroupChat(activeChat)
      ? { config: activeChat.groupConfig, characters: startState.characters }
      : undefined;
    const character = groupContext
      ? undefined
      : startState.characters.find((c) => c.id === startState.activeCharacterId);
    if (!groupContext && !character) return;

    const sortedMessages = [...startState.messages].sort((a, b) => a.order - b.order);
    const anchorMsg = sortedMessages[sortedMessages.length - 1];
    if (!anchorMsg) {
      if (mode === 'manual') {
        set({
          memoryUpdateStatus: 'error',
          memoryUpdateError: '目前尚無對話內容可供提取記憶。',
        });
      }
      return;
    }

    const activeSnapshot = resolveActiveMemorySnapshot(sortedMessages, startState.memorySnapshots);
    const anchorOrderCutoff = activeSnapshot ? activeSnapshot.anchorOrder : -1;
    let incrementalMessages = sortedMessages.filter((m) => m.order > anchorOrderCutoff);

    // 若使用者手動點擊「立即更新」但目前錨點已是最新訊息，改送最近 4 則重新校正記憶
    if (incrementalMessages.length === 0) {
      if (mode === 'auto') return;
      incrementalMessages = sortedMessages.slice(-4);
    }

    // 記錄發起更新時的目標節點與競態版本號，供非同步完成後執行競態保護驗證
    const targetChatId = startState.activeChatId;
    const targetAnchorId = anchorMsg.id;
    const targetAnchorSwipe = getMessageAnchorSwipeIndex(anchorMsg);
    const targetAnchorOrder = anchorMsg.order;
    const startRaceVersion = startState.memoryRaceVersion;

    set({
      memoryUpdateStatus: 'updating',
      memoryUpdateError: null,
      lastMemoryErrorDiagnostic: null,
    });

    try {
      const nextMemoryState = await runBackgroundMemoryUpdate({
        settings: startState.settings,
        character,
        groupContext,
        persona,
        previousState: activeSnapshot?.state ?? null,
        incrementalMessages,
      });

      // 競態保護：檢查更新期間是否切換對話、重發截斷（版本號變動）、刪除目標訊息或切換了 Swipe
      const currentState = get();
      if (
        currentState.activeChatId !== targetChatId ||
        currentState.memoryRaceVersion !== startRaceVersion
      ) {
        return;
      }
      const currentAnchor = currentState.messages.find((m) => m.id === targetAnchorId);
      if (!currentAnchor || getMessageAnchorSwipeIndex(currentAnchor) !== targetAnchorSwipe) {
        set({ memoryUpdateStatus: currentState.memorySnapshots.length > 0 ? 'synced' : 'idle' });
        return;
      }

      const now = Date.now();
      const existing = currentState.memorySnapshots.find(
        (s) => s.anchorMessageId === targetAnchorId && s.anchorSwipeIndex === targetAnchorSwipe,
      );

      const snapshot: MemorySnapshot = {
        id: existing?.id ?? crypto.randomUUID(),
        chatId: targetChatId,
        anchorMessageId: targetAnchorId,
        anchorSwipeIndex: targetAnchorSwipe,
        anchorOrder: targetAnchorOrder,
        source: 'auto',
        state: nextMemoryState,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      await db.transaction('rw', [db.memorySnapshots, db.messages], async () => {
        await db.memorySnapshots.put(snapshot);
        await db.messages.update(targetAnchorId, { memorySnapshotId: snapshot.id });
      });

      const refreshed = await db.memorySnapshots
        .where('chatId')
        .equals(targetChatId)
        .sortBy('anchorOrder');

      // 寫入後再次確認未被切換對話或截斷
      const afterState = get();
      if (
        afterState.activeChatId === targetChatId &&
        afterState.memoryRaceVersion === startRaceVersion
      ) {
        set({
          memorySnapshots: refreshed,
          memoryUpdateStatus: 'synced',
          memoryUpdateError: null,
          lastMemoryErrorDiagnostic: null,
        });
      }
    } catch (err) {
      const curr = get();
      if (curr.activeChatId !== targetChatId || curr.memoryRaceVersion !== startRaceVersion) return;
      const errMsg = err instanceof Error ? err.message : '記憶更新失敗，請稍後重試';
      let diagnostic: ErrorDiagnosticReport;
      if (err instanceof MemoryUpdateError) {
        diagnostic = err.diagnostic;
      } else {
        const { provider, model } = resolveMemoryProviderConfig(startState.settings);
        const charName = groupContext
          ? getGroupCastNamesSummary(groupContext.config, groupContext.characters, true)
          : character?.name.trim() || '角色';
        const userName = persona.name.trim() || '旅人';
        const baseState = activeSnapshot?.state ?? createEmptyMemoryState();
        diagnostic = sanitizeErrorDiagnosticReport(
          {
            scope: 'memory',
            timestamp: Date.now(),
            provider,
            model,
            errorMessage: errMsg,
            params: { temperature: 0.2 },
            systemPrompt: resolveEffectivePrompt(
              startState.settings.memory.updaterSystemPrompt,
              DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
            ),
            dynamicContext: JSON.stringify(baseState, null, 2),
            messages: incrementalMessages.map((m) => ({
              order: m.order,
              role: m.role,
              content: groupContext
                ? formatGroupMessageForHistory(
                    m,
                    getActiveMessageText(m),
                    groupContext.characters,
                    userName,
                    charName,
                  )
                : replaceMacros(getActiveMessageText(m), charName, userName).trim(),
            })),
          },
          collectSettingsSecrets(startState.settings),
        );
      }
      set({
        memoryUpdateStatus: 'error',
        memoryUpdateError: diagnostic.errorMessage,
        lastMemoryErrorDiagnostic: diagnostic,
      });
    }
  },

  saveLorebookEntry: async (input) => {
    const now = Date.now();
    const existing = input.id ? await db.lorebooks.get(input.id) : undefined;
    const entry: LorebookEntry = {
      ...input,
      id: existing?.id ?? crypto.randomUUID(),
      title: input.title.trim() || '未命名條目',
      content: input.content,
      keywords: input.keywords.map((k) => k.trim()).filter(Boolean),
      characterIds: input.scope === 'character' ? input.characterIds : [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.lorebooks.put(entry);
    const lorebooks = await db.lorebooks.orderBy('order').toArray();
    set({ lorebooks });
    return entry;
  },

  toggleLorebookEntry: async (entryId: string, enabled: boolean) => {
    await db.lorebooks.update(entryId, { enabled, updatedAt: Date.now() });
    const lorebooks = await db.lorebooks.orderBy('order').toArray();
    set({ lorebooks });
  },

  deleteLorebookEntry: async (entryId: string) => {
    await db.lorebooks.delete(entryId);
    const lorebooks = await db.lorebooks.orderBy('order').toArray();
    set({ lorebooks });
  },

  importLorebookEntries: async (entries: LorebookEntry[]) => {
    if (entries.length === 0) return;
    await db.lorebooks.bulkPut(entries);
    const lorebooks = await db.lorebooks.orderBy('order').toArray();
    set({ lorebooks });
  },

  getCurrentBuiltPrompt: () => {
    const state = get();
    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    const preset = state.presets.find((p) => p.id === state.settings.activePresetId) ?? state.presets[0];
    const persona = state.personas.find((p) => p.id === state.settings.activePersonaId) ?? state.personas[0];
    if (!preset || !persona) return null;

    const memoryEnabled = state.isMemoryEnabledForActiveChat();
    const activeMemorySnap = memoryEnabled
      ? resolveActiveMemorySnapshot(state.messages, state.memorySnapshots)
      : null;

    if (isGroupChat(activeChat)) {
      const latestUserMsg = [...state.messages]
        .reverse()
        .find((m) => m.role === 'user');
      const latestUserText = latestUserMsg ? getActiveMessageText(latestUserMsg) : '';
      const previewTarget = activeChat.groupConfig.ensembleMode
        ? null
        : (pickNextGroupSpeakers({
            config: activeChat.groupConfig,
            characters: state.characters,
            messages: state.messages,
            latestUserText,
            replyModeOverride: 'single_auto',
          })[0] ??
          getActiveGroupMembers(activeChat.groupConfig, state.characters)[0]?.character ??
          null);

      return buildPrompt({
        preset,
        group: {
          config: activeChat.groupConfig,
          characters: state.characters,
          targetCharacter: previewTarget,
          ensembleMode: activeChat.groupConfig.ensembleMode,
        },
        persona,
        messages: state.messages,
        dynamicMemoryState: activeMemorySnap?.state ?? null,
        lorebookEntries: state.lorebooks,
        lorebookTriggerWindow: state.settings.lorebookTriggerWindow,
        memoryOptions: {
          archiveTriggerWindow: state.settings.memory.archiveTriggerWindow,
          maxTriggeredArchives: state.settings.memory.maxTriggeredArchives,
          semanticSelectedIds: state.lastSemanticSelectedIds,
          resolvedGuardrailPrompt: state.settings.memory.resolvedGuardrailPrompt,
          archiveGuardrailPrompt: state.settings.memory.archiveGuardrailPrompt,
        },
        localOptions: {
          useSystemRoleForPhi: state.settings.local.useSystemRoleForPhi,
          strictAlternatingRoles: state.settings.local.strictAlternatingRoles,
        },
      });
    }

    const character = state.characters.find((c) => c.id === state.activeCharacterId);
    if (!character) return null;

    return buildPrompt({
      preset,
      character,
      persona,
      messages: state.messages,
      dynamicMemoryState: activeMemorySnap?.state ?? null,
      lorebookEntries: state.lorebooks,
      lorebookTriggerWindow: state.settings.lorebookTriggerWindow,
      memoryOptions: {
        archiveTriggerWindow: state.settings.memory.archiveTriggerWindow,
        maxTriggeredArchives: state.settings.memory.maxTriggeredArchives,
        semanticSelectedIds: state.lastSemanticSelectedIds,
        resolvedGuardrailPrompt: state.settings.memory.resolvedGuardrailPrompt,
        archiveGuardrailPrompt: state.settings.memory.archiveGuardrailPrompt,
      },
      localOptions: {
        useSystemRoleForPhi: state.settings.local.useSystemRoleForPhi,
        strictAlternatingRoles: state.settings.local.strictAlternatingRoles,
      },
    });
  },
  };
});
