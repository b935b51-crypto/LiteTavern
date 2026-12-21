import {
  BookOpen,
  Check,
  Download,
  Edit3,
  MessageSquarePlus,
  PanelLeftClose,
  Pencil,
  Plus,
  Settings,
  Trash2,
  Upload,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { type ChangeEvent, useRef, useState } from 'react';
import {
  exportCharacterToV2Json,
  parseCharacterJson,
  parseCharacterPng,
} from '../services/characterCard';
import {
  GROUP_CHAT_CHARACTER_ID,
  isGroupChat,
  resolveGroupMembers,
} from '../services/groupChatService';
import { useTavernStore } from '../store/useTavernStore';
import type { Character, Chat, ProviderType } from '../types';

interface SidebarProps {
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseDesktop: () => void;
  onCloseMobile: () => void;
  onOpenNewCharacter: () => void;
  onEditCharacter: (character: Character) => void;
  onOpenNewGroup: () => void;
  onEditGroup: (chat: Chat) => void;
  onOpenLorebook: () => void;
  onOpenSettings: (tab?: 'provider' | 'preset' | 'persona' | 'memory' | 'backup') => void;
}

const PROVIDER_LABELS: Record<ProviderType, string> = {
  gemini: 'Gemini API',
  vertex: 'Vertex AI',
  openai: 'OpenAI',
  claude: 'Claude',
  grok: 'Grok',
  local: '本地 LLM',
};

export function Sidebar({
  desktopOpen,
  mobileOpen,
  onCloseDesktop,
  onCloseMobile,
  onOpenNewCharacter,
  onEditCharacter,
  onOpenNewGroup,
  onEditGroup,
  onOpenLorebook,
  onOpenSettings,
}: SidebarProps) {
  const {
    characters,
    chats,
    lorebooks,
    personas,
    settings,
    activeCharacterId,
    activeChatId,
    selectCharacter,
    saveCharacter,
    deleteCharacter,
    selectChat,
    createChat,
    renameChat,
    deleteChat,
  } = useTavernStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editingChatTitle, setEditingChatTitle] = useState('');

  const activePersona = personas.find((p) => p.id === settings.activePersonaId) ?? personas[0];
  const groupChats = chats.filter((c) => isGroupChat(c));
  const isViewingGroup = activeCharacterId === GROUP_CHAT_CHARACTER_ID;
  const activeCharChats = isViewingGroup
    ? []
    : chats.filter((c) => c.characterId === activeCharacterId && !isGroupChat(c));

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);

    try {
      const lower = file.name.toLowerCase();
      const parsed = lower.endsWith('.json')
        ? parseCharacterJson(await file.text())
        : parseCharacterPng(await file.arrayBuffer());

      await saveCharacter({
        name: parsed.name,
        avatar: parsed.avatar,
        description: parsed.description,
        personality: parsed.personality,
        scenario: parsed.scenario,
        firstMes: parsed.firstMes,
        alternateGreetings: parsed.alternateGreetings,
        mesExample: parsed.mesExample,
        creatorNotes: parsed.creatorNotes,
        specVersion: parsed.specVersion,
      });
      onCloseMobile();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '匯入角色卡失敗');
    }
  };

  const handleExportJson = (character: Character) => {
    const json = exportCharacterToV2Json(character);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${character.name.replace(/[\\/:*?"<>|]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const commitRename = async (chatId: string) => {
    if (editingChatTitle.trim()) {
      await renameChat(chatId, editingChatTitle);
    }
    setEditingChatId(null);
  };

  const renderSidebarContent = (mode: 'desktop' | 'mobile') => (
    <aside className="flex h-full w-72 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
      {/* 品牌抬頭 */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <span className="font-serif-tavern text-xl font-semibold tracking-tight text-[var(--text-primary)]">
          LiteTavern
        </span>
        <button
          type="button"
          onClick={mode === 'desktop' ? onCloseDesktop : onCloseMobile}
          title={mode === 'desktop' ? '收合左側欄' : '關閉側邊欄'}
          aria-label={mode === 'desktop' ? '收合左側欄' : '關閉側邊欄'}
          className="tavern-transition inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          {mode === 'desktop' ? (
            <PanelLeftClose className="h-4.5 w-4.5" aria-hidden="true" />
          ) : (
            <X className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* 群組劇場 + 角色列表 + 對話紀錄區塊 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 群組劇場區 */}
        <div className="shrink-0 border-b border-[var(--border-subtle)] pb-2">
          <div className="flex items-center justify-between px-4 pt-3 pb-1.5">
            <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-secondary)]">
              <Users className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>群組劇場</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                onOpenNewGroup();
                onCloseMobile();
              }}
              title="建立多角色群組劇場"
              aria-label="建立群組"
              className="tavern-transition inline-flex h-7 items-center gap-1 rounded-md bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>建群</span>
            </button>
          </div>

          {groupChats.length > 0 ? (
            <div className="tavern-scroll max-h-36 space-y-1 overflow-y-auto px-2">
              {groupChats.map((gChat) => {
                const isActive = gChat.id === activeChatId;
                const resolved = resolveGroupMembers(gChat.groupConfig, characters);
                const leadCount = resolved.filter((m) => m.config.castRole === 'lead').length;
                const modeShort =
                  gChat.groupConfig.presetMode === 'dual_leads' || leadCount >= 2
                    ? '雙女主'
                    : gChat.groupConfig.presetMode === 'lead_and_secondary'
                      ? '主+二'
                      : '群戲';

                return (
                  <div
                    key={gChat.id}
                    className={`tavern-transition group flex items-center gap-2 rounded-lg px-2 py-1.5 ${
                      isActive
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/70 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        void selectChat(gChat.id);
                        onCloseMobile();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <div className="flex shrink-0 -space-x-2">
                        {resolved.slice(0, 3).map((m) =>
                          m.character?.avatar ? (
                            <img
                              key={m.config.characterId}
                              src={m.character.avatar}
                              alt={m.displayName}
                              className="h-7 w-7 rounded-full object-cover ring-2 ring-[var(--bg-sidebar)]"
                            />
                          ) : (
                            <span
                              key={m.config.characterId}
                              className="font-serif-tavern flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-surface-hover)] text-[11px] font-semibold text-[var(--accent)] ring-2 ring-[var(--bg-sidebar)]"
                            >
                              {m.displayName.slice(0, 1)}
                            </span>
                          ),
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{gChat.title}</div>
                        <div className="truncate text-[11px] text-[var(--text-secondary)]">
                          {resolved.length}人 · {modeShort}
                          {gChat.groupConfig.ensembleMode ? ' · 合演' : ''}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => {
                          onEditGroup(gChat);
                          onCloseMobile();
                        }}
                        title="編輯群組設定"
                        aria-label={`編輯群組 ${gChat.title}`}
                        className="tavern-transition rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`確定要刪除群組對話「${gChat.title}」嗎？`)) {
                            void deleteChat(gChat.id);
                          }
                        }}
                        title="刪除群組對話"
                        aria-label={`刪除群組 ${gChat.title}`}
                        className="tavern-transition rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="px-4 pb-1 text-xs text-[var(--text-secondary)]">
              尚未建立群組，點擊「+ 建群」開啟多角互動。
            </p>
          )}
        </div>

        <div className="flex items-center justify-between px-4 pt-3 pb-2">
          <h2 className="text-sm font-medium text-[var(--text-secondary)]">角色列表</h2>
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".png,.json,image/png,application/json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="匯入 PNG (V2/V3) 或 JSON 角色卡"
              aria-label="匯入角色卡"
              className="tavern-transition inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>匯入</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenNewCharacter();
                onCloseMobile();
              }}
              title="手動建立角色卡"
              aria-label="新增角色"
              className="tavern-transition inline-flex h-8 items-center gap-1 rounded-md bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>新增</span>
            </button>
          </div>
        </div>

        {importError && (
          <div className="mx-3 mb-2 flex items-start justify-between gap-2 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-2.5 py-2 text-xs text-[var(--danger)]">
            <span>{importError}</span>
            <button
              type="button"
              onClick={() => setImportError(null)}
              aria-label="關閉錯誤提示"
              className="shrink-0 hover:opacity-80"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="tavern-scroll max-h-[34%] space-y-1 overflow-y-auto px-2 pb-3">
          {characters.map((char) => {
            const isActive = !isViewingGroup && char.id === activeCharacterId;
            return (
              <div
                key={char.id}
                className={`tavern-transition group flex items-center gap-2.5 rounded-lg px-2.5 py-2 ${
                  isActive
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/70 hover:text-[var(--text-primary)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    void selectCharacter(char.id);
                    onCloseMobile();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  {char.avatar ? (
                    <img
                      src={char.avatar}
                      alt={char.name}
                      className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-[var(--border-subtle)]"
                    />
                  ) : (
                    <div className="font-serif-tavern flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface-hover)] text-sm font-semibold text-[var(--accent)] ring-1 ring-[var(--border-subtle)]">
                      {char.name.slice(0, 1)}
                    </div>
                  )}
                  <span className="truncate text-sm font-medium">{char.name}</span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                  <button
                    type="button"
                    onClick={() => onEditCharacter(char)}
                    title="編輯角色"
                    aria-label={`編輯 ${char.name}`}
                    className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportJson(char)}
                    title="匯出 JSON 角色卡"
                    aria-label={`匯出 ${char.name}`}
                    className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`確定要刪除角色「${char.name}」與其全部對話紀錄嗎？`)) {
                        void deleteCharacter(char.id);
                      }
                    }}
                    title="刪除角色"
                    aria-label={`刪除 ${char.name}`}
                    className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
          {characters.length === 0 && (
            <p className="px-2 py-4 text-center text-sm text-[var(--text-secondary)]">
              尚未建立角色，請點擊「新增」或「匯入」。
            </p>
          )}
        </div>

        {/* 對話紀錄列表 */}
        <div className="flex min-h-0 flex-1 flex-col border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between px-4 pt-3 pb-2">
            <h2 className="text-sm font-medium text-[var(--text-secondary)]">對話紀錄</h2>
            {activeCharacterId && !isViewingGroup && (
              <button
                type="button"
                onClick={() => {
                  void createChat(activeCharacterId);
                  onCloseMobile();
                }}
                aria-label="開啟新對話"
                className="tavern-transition inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>新對話</span>
              </button>
            )}
          </div>

          <div className="tavern-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
            {isViewingGroup && (
              <p className="px-2 py-2 text-xs text-[var(--text-secondary)]">
                目前位於群組劇場，所有群組與分支皆顯示於上方「群組劇場」清單。
              </p>
            )}
            {activeCharChats.map((chat) => {
              const isActive = chat.id === activeChatId;
              const isEditing = editingChatId === chat.id;
              return (
                <div
                  key={chat.id}
                  className={`tavern-transition group flex items-center gap-1.5 rounded-lg px-2.5 py-2 ${
                    isActive
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/70 hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex flex-1 items-center gap-1">
                      <input
                        type="text"
                        value={editingChatTitle}
                        onChange={(e) => setEditingChatTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename(chat.id);
                          if (e.key === 'Escape') setEditingChatId(null);
                        }}
                        autoFocus
                        className="w-full rounded bg-[var(--bg-canvas)] px-2 py-1 text-sm text-[var(--text-primary)] ring-1 ring-[var(--accent)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void commitRename(chat.id)}
                        aria-label="確認重新命名"
                        className="rounded p-1 text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void selectChat(chat.id);
                          onCloseMobile();
                        }}
                        className="min-w-0 flex-1 truncate text-left text-sm"
                      >
                        {chat.title}
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingChatId(chat.id);
                            setEditingChatTitle(chat.title);
                          }}
                          title="重新命名對話"
                          aria-label={`重新命名 ${chat.title}`}
                          className="tavern-transition rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`確定要刪除對話「${chat.title}」嗎？`)) {
                              void deleteChat(chat.id);
                            }
                          }}
                          title="刪除對話"
                          aria-label={`刪除 ${chat.title}`}
                          className="tavern-transition rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 底部世界書、人設與引擎快捷列 */}
      <div className="shrink-0 space-y-1 border-t border-[var(--border-subtle)] p-2.5">
        <button
          type="button"
          onClick={() => {
            onOpenLorebook();
            onCloseMobile();
          }}
          className="tavern-transition flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span>世界書管理</span>
          </span>
          <span className="tabular-nums text-xs text-[var(--text-secondary)]">
            {lorebooks.filter((e) => e.enabled).length} 啟用
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenSettings('persona');
            onCloseMobile();
          }}
          className="tavern-transition flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <UserRound className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span className="truncate">人設：{activePersona?.name ?? '旅人'}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenSettings('provider');
            onCloseMobile();
          }}
          className="tavern-transition flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>引擎與預設設定</span>
          </span>
          <span className="text-xs text-[var(--accent)]">
            {PROVIDER_LABELS[settings.activeProvider]}
          </span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div
        aria-hidden={!desktopOpen}
        inert={!desktopOpen ? true : undefined}
        className={`hidden h-full shrink-0 overflow-hidden transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none lg:block ${
          desktopOpen ? 'w-72 opacity-100' : 'pointer-events-none w-0 opacity-0'
        }`}
      >
        {renderSidebarContent('desktop')}
      </div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="relative z-10 h-full">{renderSidebarContent('mobile')}</div>
          <button
            type="button"
            aria-label="關閉側邊欄遮罩"
            onClick={onCloseMobile}
            className="flex-1 bg-black/60 backdrop-blur-[2px]"
          />
        </div>
      )}
    </>
  );
}
