import {
  Brain,
  Code2,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { useState } from 'react';
import {
  DEFAULT_CLAUDE_MODELS,
  DEFAULT_GEMINI_MODELS,
  DEFAULT_GROK_MODELS,
  DEFAULT_OPENAI_MODELS,
} from '../db';
import {
  GROUP_MEMBER_ROLE_BADGE_LABELS,
  GROUP_REPLY_MODE_SHORT_LABELS,
  isGroupChat,
  resolveGroupMembers,
} from '../services/groupChatService';
import {
  fetchClaudeModels,
  fetchGeminiModels,
  fetchGrokModels,
  fetchLocalModels,
  fetchOpenAIModels,
  fetchVertexModels,
  getDefaultVertexModelOptions,
} from '../services/providers';
import { useTavernStore } from '../store/useTavernStore';
import type { Chat, GroupReplyMode, ModelOption } from '../types';
import { ReadingStylePopover } from './ReadingStylePopover';

interface ChatHeaderProps {
  desktopSidebarOpen: boolean;
  mobileSidebarOpen: boolean;
  memoryDrawerOpen: boolean;
  onToggleDesktopSidebar: () => void;
  onToggleMobileSidebar: () => void;
  onToggleMemoryDrawer: () => void;
  onOpenPromptInspector: () => void;
  onOpenSettings: () => void;
  onEditGroup: (chat: Chat) => void;
}

export function ChatHeader({
  desktopSidebarOpen,
  mobileSidebarOpen,
  memoryDrawerOpen,
  onToggleDesktopSidebar,
  onToggleMobileSidebar,
  onToggleMemoryDrawer,
  onOpenPromptInspector,
  onOpenSettings,
  onEditGroup,
}: ChatHeaderProps) {
  const {
    characters,
    chats,
    presets,
    settings,
    activeCharacterId,
    activeChatId,
    memoryUpdateStatus,
    updateSettings,
    setGroupReplyMode,
  } = useTavernStore();

  const [refreshingModels, setRefreshingModels] = useState(false);

  const chat = chats.find((c) => c.id === activeChatId);
  const activeGroupChat = isGroupChat(chat) ? chat : null;
  const character = activeGroupChat
    ? undefined
    : characters.find((c) => c.id === activeCharacterId);
  const hasActiveSession = Boolean(activeGroupChat || character);
  const resolvedGroupMembers = activeGroupChat
    ? resolveGroupMembers(activeGroupChat.groupConfig, characters)
    : [];
  const groupMemberSummary = resolvedGroupMembers
    .map(
      (m) =>
        `${GROUP_MEMBER_ROLE_BADGE_LABELS[m.config.castRole]}·${m.displayName}${
          m.config.muted ? '(離場)' : ''
        }`,
    )
    .join(' / ');

  const activeProvider = settings.activeProvider;
  const activeModel =
    activeProvider === 'gemini'
      ? settings.gemini.model
      : activeProvider === 'vertex'
        ? settings.vertex.model
        : activeProvider === 'openai'
          ? settings.openai.model
          : activeProvider === 'claude'
            ? settings.claude.model
            : activeProvider === 'grok'
              ? settings.grok.model
              : settings.local.model;

  const quickModels: ModelOption[] =
    activeProvider === 'gemini'
      ? settings.gemini.cachedModels.length > 0
        ? settings.gemini.cachedModels
        : DEFAULT_GEMINI_MODELS.map((id) => ({ id, displayName: id }))
      : activeProvider === 'vertex'
        ? settings.vertex.cachedModels.length > 0
          ? settings.vertex.cachedModels
          : getDefaultVertexModelOptions(settings.vertex.customModels)
        : activeProvider === 'openai'
          ? settings.openai.cachedModels.length > 0
            ? settings.openai.cachedModels
            : DEFAULT_OPENAI_MODELS.map((id) => ({ id, displayName: id }))
          : activeProvider === 'claude'
            ? settings.claude.cachedModels.length > 0
              ? settings.claude.cachedModels
              : DEFAULT_CLAUDE_MODELS.map((id) => ({ id, displayName: id }))
            : activeProvider === 'grok'
              ? settings.grok.cachedModels.length > 0
                ? settings.grok.cachedModels
                : DEFAULT_GROK_MODELS.map((id) => ({ id, displayName: id }))
              : settings.local.cachedModels;

  const handleQuickModelChange = (nextModel: string) => {
    if (!nextModel) return;
    if (activeProvider === 'gemini') {
      void updateSettings({ gemini: { ...settings.gemini, model: nextModel } });
    } else if (activeProvider === 'vertex') {
      void updateSettings({ vertex: { ...settings.vertex, model: nextModel } });
    } else if (activeProvider === 'openai') {
      void updateSettings({ openai: { ...settings.openai, model: nextModel } });
    } else if (activeProvider === 'claude') {
      void updateSettings({ claude: { ...settings.claude, model: nextModel } });
    } else if (activeProvider === 'grok') {
      void updateSettings({ grok: { ...settings.grok, model: nextModel } });
    } else {
      void updateSettings({ local: { ...settings.local, model: nextModel } });
    }
  };

  const handleQuickRefreshModels = async () => {
    setRefreshingModels(true);
    try {
      if (activeProvider === 'gemini') {
        const res = await fetchGeminiModels(settings.gemini.apiKey);
        if (res.models.length > 0) {
          await updateSettings({ gemini: { ...settings.gemini, cachedModels: res.models } });
        }
      } else if (activeProvider === 'vertex') {
        const res = await fetchVertexModels({
          apiKey: settings.vertex.apiKey,
          projectId: settings.vertex.projectId,
          region: settings.vertex.region,
          customModels: settings.vertex.customModels,
        });
        await updateSettings({ vertex: { ...settings.vertex, cachedModels: res.models } });
      } else if (activeProvider === 'openai') {
        const res = await fetchOpenAIModels(settings.openai.apiKey, settings.openai.baseUrl);
        if (res.ok && res.models.length > 0) {
          await updateSettings({ openai: { ...settings.openai, cachedModels: res.models } });
        }
      } else if (activeProvider === 'claude') {
        const res = await fetchClaudeModels(settings.claude.apiKey, settings.claude.baseUrl);
        if (res.ok && res.models.length > 0) {
          await updateSettings({ claude: { ...settings.claude, cachedModels: res.models } });
        }
      } else if (activeProvider === 'grok') {
        const res = await fetchGrokModels(settings.grok.apiKey, settings.grok.baseUrl);
        if (res.ok && res.models.length > 0) {
          await updateSettings({ grok: { ...settings.grok, cachedModels: res.models } });
        }
      } else {
        const res = await fetchLocalModels(settings.local.baseUrl, settings.local.apiKey);
        if (res.ok) {
          await updateSettings({
            local: {
              ...settings.local,
              cachedModels: res.models,
              model: settings.local.model.trim() || res.models[0]?.id || '',
            },
          });
        }
      }
    } finally {
      setRefreshingModels(false);
    }
  };

  return (
    <header className="@container flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 px-2.5 sm:gap-2 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* 行動端 / 窄螢幕（< lg）：切換滑出抽屜 */}
        <button
          type="button"
          onClick={onToggleMobileSidebar}
          aria-expanded={mobileSidebarOpen}
          aria-label={mobileSidebarOpen ? '收合左側欄' : '展開左側欄'}
          title={mobileSidebarOpen ? '收合左側欄' : '展開左側欄'}
          className="tavern-transition inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] lg:hidden"
        >
          {mobileSidebarOpen ? (
            <PanelLeftClose className="h-4.5 w-4.5" aria-hidden="true" />
          ) : (
            <PanelLeftOpen className="h-4.5 w-4.5" aria-hidden="true" />
          )}
        </button>

        {/* 桌機 / 寬螢幕（>= lg）：收合或展開固定左側欄 */}
        <button
          type="button"
          onClick={onToggleDesktopSidebar}
          aria-expanded={desktopSidebarOpen}
          aria-label={desktopSidebarOpen ? '收合左側欄' : '展開左側欄'}
          title={desktopSidebarOpen ? '收合左側欄' : '展開左側欄'}
          className="tavern-transition hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] lg:inline-flex"
        >
          {desktopSidebarOpen ? (
            <PanelLeftClose className="h-4.5 w-4.5" aria-hidden="true" />
          ) : (
            <PanelLeftOpen className="h-4.5 w-4.5" aria-hidden="true" />
          )}
        </button>

        {activeGroupChat ? (
          <div className="flex min-w-0 items-center gap-2">
            <div className="hidden shrink-0 -space-x-2 @[440px]:flex">
              {resolvedGroupMembers.slice(0, 3).map((m) =>
                m.character?.avatar ? (
                  <img
                    key={m.config.characterId}
                    src={m.character.avatar}
                    alt={m.displayName}
                    className="h-7 w-7 rounded-full object-cover ring-2 ring-[var(--bg-canvas)]"
                  />
                ) : (
                  <div
                    key={m.config.characterId}
                    className="font-serif-tavern flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--accent)] ring-2 ring-[var(--bg-canvas)]"
                  >
                    {m.displayName.slice(0, 1)}
                  </div>
                ),
              )}
            </div>
            <div className="min-w-0">
              <div
                title={activeGroupChat.title}
                className="font-serif-tavern truncate text-[15px] leading-tight font-semibold text-[var(--text-primary)]"
              >
                {activeGroupChat.title}
              </div>
              <div
                title={groupMemberSummary}
                className="truncate text-[11px] leading-tight text-[var(--text-secondary)]"
              >
                {groupMemberSummary}
              </div>
            </div>
          </div>
        ) : character ? (
          <div className="flex min-w-0 items-center gap-2">
            {character.avatar ? (
              <img
                src={character.avatar}
                alt={character.name}
                className="h-7.5 w-7.5 shrink-0 rounded-full object-cover ring-1 ring-[var(--border-subtle)]"
              />
            ) : (
              <div className="font-serif-tavern flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-xs font-semibold text-[var(--accent)] ring-1 ring-[var(--border-subtle)]">
                {character.name.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0">
              <div className="font-serif-tavern truncate text-[15px] leading-tight font-semibold text-[var(--text-primary)]">
                {character.name}
              </div>
              {chat && (
                <div className="truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                  {chat.title}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="font-serif-tavern text-[15px] font-semibold text-[var(--text-primary)]">
            LiteTavern
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        {/* 群組專屬精簡控制項：僅保留回覆節奏下拉與編輯群組圖示鈕（同台合演統一收歸底部點名列） */}
        {activeGroupChat && (
          <>
            <label className="sr-only" htmlFor="group-reply-mode-select">
              群組回覆節奏
            </label>
            <select
              id="group-reply-mode-select"
              value={activeGroupChat.groupConfig.replyMode}
              onChange={(e) =>
                void setGroupReplyMode(e.target.value as GroupReplyMode, activeGroupChat.id)
              }
              title="切換群組回覆節奏"
              className="h-8 max-w-[82px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)] sm:max-w-none sm:px-2"
            >
              <option value="single_auto">{GROUP_REPLY_MODE_SHORT_LABELS.single_auto}</option>
              <option value="dual_relay">{GROUP_REPLY_MODE_SHORT_LABELS.dual_relay}</option>
              <option value="manual">{GROUP_REPLY_MODE_SHORT_LABELS.manual}</option>
            </select>

            <button
              type="button"
              onClick={() => onEditGroup(activeGroupChat)}
              title="編輯群組陣容與設定"
              aria-label="編輯群組"
              className="tavern-transition inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}

        {/* 快速模型切換（依 Header 實際可用寬度自適應顯示，避免展開記憶面板時擠壓） */}
        <div className="hidden items-center gap-1 @[920px]:flex">
          <label className="sr-only" htmlFor="header-model-select">
            快速切換模型
          </label>
          <select
            id="header-model-select"
            value={activeModel}
            onChange={(e) => handleQuickModelChange(e.target.value)}
            className="h-8 max-w-[175px] truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            {!quickModels.some((m) => m.id === activeModel) && (
              <option value={activeModel}>{activeModel || '（未選擇模型）'}</option>
            )}
            {quickModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName && m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={refreshingModels}
            onClick={() => void handleQuickRefreshModels()}
            title="刷新當前引擎模型清單"
            aria-label="刷新當前引擎模型清單"
            className="tavern-transition inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] disabled:opacity-50"
          >
            {refreshingModels ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <label className="sr-only" htmlFor="header-preset-select">
          選擇對話預設集
        </label>
        <select
          id="header-preset-select"
          value={settings.activePresetId}
          onChange={(e) => void updateSettings({ activePresetId: e.target.value })}
          className="hidden h-8 max-w-[155px] truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)] @[720px]:block"
        >
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={onToggleMemoryDrawer}
          disabled={!hasActiveSession}
          aria-pressed={memoryDrawerOpen}
          title="開啟或收合動態記憶面板"
          className={`tavern-transition inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs whitespace-nowrap disabled:opacity-40 sm:px-2.5 ${
            memoryDrawerOpen
              ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          {memoryUpdateStatus === 'updating' ? (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
          ) : (
            <Brain
              className={`h-4 w-4 ${
                memoryUpdateStatus === 'error'
                  ? 'text-[var(--danger)]'
                  : memoryUpdateStatus === 'synced'
                    ? 'text-[var(--success)]'
                    : 'text-[var(--accent)]'
              }`}
              aria-hidden="true"
            />
          )}
          <span className="hidden @[540px]:inline">
            {memoryUpdateStatus === 'updating'
              ? '記憶更新中…'
              : memoryUpdateStatus === 'error'
                ? '記憶更新失敗'
                : memoryUpdateStatus === 'synced'
                  ? '記憶已同步'
                  : '動態記憶'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenPromptInspector}
          disabled={!hasActiveSession}
          title="檢視最終組裝 Prompt"
          aria-label="檢視最終組裝 Prompt"
          className="tavern-transition inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs whitespace-nowrap text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 sm:px-2.5"
        >
          <Code2 className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          <span className="hidden @[600px]:inline">檢視最終 Prompt</span>
        </button>

        <ReadingStylePopover />

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="開啟設定"
          title="設定"
          className="tavern-transition inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
