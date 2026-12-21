import {
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Pencil,
  RefreshCw,
  Scissors,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getGroupCastNamesSummary,
  GROUP_MEMBER_ROLE_BADGE_LABELS,
  isGroupChat,
  resolveGroupMembers,
} from '../services/groupChatService';
import {
  getActiveMessageText,
  getActiveMessageThought,
  replaceMacros,
} from '../services/promptBuilder';
import { useTavernStore } from '../store/useTavernStore';
import type { GroupMemberRole, Message } from '../types';
import { RoleplayMarkdown } from './RoleplayMarkdown';

const ROLE_BADGE_CLASS: Record<GroupMemberRole, string> = {
  lead: 'border-amber-400/35 bg-amber-500/15 text-amber-300',
  secondary: 'border-indigo-400/35 bg-indigo-400/15 text-indigo-300',
  support: 'border-zinc-400/30 bg-zinc-500/15 text-zinc-300',
};

export function MessageList() {
  const {
    characters,
    chats,
    personas,
    settings,
    messages,
    activeCharacterId,
    activeChatId,
    isGenerating,
    generatingStage,
    generatingMessageId,
    switchSwipe,
    regenerateSwipe,
    editMessage,
    editAndResendUserMessage,
    deleteMessage,
    truncateFromMessage,
    branchFromMessage,
  } = useTavernStore();

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeGroupChat = isGroupChat(activeChat) ? activeChat : null;
  const character = activeGroupChat
    ? undefined
    : characters.find((c) => c.id === activeCharacterId);
  const persona = personas.find((p) => p.id === settings.activePersonaId) ?? personas[0];
  const groupFallbackName = activeGroupChat
    ? getGroupCastNamesSummary(activeGroupChat.groupConfig, characters)
    : '角色';
  const charName = character?.name ?? groupFallbackName;
  const userName = persona?.name ?? '旅人';
  const resolvedGroupMembers = activeGroupChat
    ? resolveGroupMembers(activeGroupChat.groupConfig, characters)
    : [];

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 96;
  };

  useEffect(() => {
    if (stickToBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: isGenerating ? 'instant' : 'smooth' });
    }
  }, [messages, isGenerating]);

  const startEdit = (msg: Message) => {
    setEditingId(msg.id);
    setEditDraft(getActiveMessageText(msg));
  };

  const saveEdit = async (msgId: string) => {
    await editMessage(msgId, editDraft);
    setEditingId(null);
  };

  const handleEditAndResend = (msg: Message) => {
    if (isGenerating || !editDraft.trim()) return;
    const followingCount = messages.filter((m) => m.order > msg.order).length;
    if (
      followingCount >= 2 &&
      !window.confirm(
        `重新發出將清除此則之後的 ${followingCount} 則後續對話與其記憶快照，並立即重新生成回覆，確定要繼續嗎？`,
      )
    ) {
      return;
    }
    const content = editDraft;
    setEditingId(null);
    void editAndResendUserMessage(msg.id, content);
  };

  if (!character && !activeGroupChat) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <h2 className="font-serif-tavern text-xl font-semibold text-[var(--text-primary)]">
          尚未選擇角色或群組
        </h2>
        <p className="mt-2 max-w-md text-sm text-[var(--text-secondary)]">
          請從左側欄新增角色卡、建立群組劇場，或匯入 SillyTavern PNG（V2/V3）/ JSON 角色卡以開始對話。
        </p>
      </div>
    );
  }

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="tavern-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4"
    >
      <div
        className="mx-auto w-full space-y-3.5 sm:space-y-4"
        style={{ maxWidth: 'var(--rp-content-max-width, 820px)' }}
      >
        {messages.length === 0 && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 py-6 text-center">
            <p className="font-serif-tavern text-base text-[var(--text-primary)]">
              {activeGroupChat
                ? `群組劇場「${activeGroupChat.title}」已準備就緒`
                : `與 ${character?.name ?? '角色'} 的新對話已準備就緒`}
            </p>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              {activeGroupChat
                ? '在下方輸入訊息即可開始互動，或直接點擊輸入框上方的角色頭像讓該角色率先開口。'
                : '在下方輸入訊息即可開始互動。'}
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const isStreamingThis = isGenerating && generatingMessageId === msg.id;
          const isEditing = editingId === msg.id;
          const rawText = getActiveMessageText(msg);
          const rawThought = getActiveMessageThought(msg).trim();

          const isGroupMsg = Boolean(activeGroupChat && !isUser);
          const isEnsembleBubble = Boolean(
            isGroupMsg && (msg.isEnsembleReply || !msg.speakerCharacterId),
          );
          const speakerChar =
            isGroupMsg && !isEnsembleBubble
              ? characters.find((c) => c.id === msg.speakerCharacterId)
              : undefined;
          const speakerMemberCfg =
            isGroupMsg && !isEnsembleBubble && msg.speakerCharacterId
              ? activeGroupChat?.groupConfig.members.find(
                  (m) => m.characterId === msg.speakerCharacterId,
                )
              : undefined;
          const speakerDisplayName = isUser
            ? userName
            : isGroupMsg
              ? isEnsembleBubble
                ? activeGroupChat?.title || '同台互動'
                : speakerChar?.name ?? '已刪除角色'
              : charName;
          const macroCharName = isGroupMsg
            ? isEnsembleBubble
              ? groupFallbackName
              : speakerChar?.name ?? '角色'
            : charName;
          const renderedText = replaceMacros(rawText, macroCharName, userName);
          const swipeCount = msg.swipes.length;

          return (
            <article
              key={msg.id}
              className={`group relative rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 ${
                isUser
                  ? 'ml-auto max-w-[92%] border border-[var(--border-subtle)] bg-[var(--bg-user-turn)] sm:max-w-[82%]'
                  : 'border border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/70'
              }`}
            >
              {/* 訊息標頭與操作列 */}
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {!isUser && isEnsembleBubble ? (
                    <div className="flex shrink-0 -space-x-2">
                      {resolvedGroupMembers
                        .filter((m) => !m.config.muted)
                        .slice(0, 3)
                        .map((m) =>
                          m.character?.avatar ? (
                            <img
                              key={m.config.characterId}
                              src={m.character.avatar}
                              alt={m.displayName}
                              className="h-6.5 w-6.5 rounded-full object-cover ring-2 ring-[var(--bg-sidebar)]"
                            />
                          ) : (
                            <div
                              key={m.config.characterId}
                              className="font-serif-tavern flex h-6.5 w-6.5 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--accent)] ring-2 ring-[var(--bg-sidebar)]"
                            >
                              {m.displayName.slice(0, 1)}
                            </div>
                          ),
                        )}
                    </div>
                  ) : !isUser && isGroupMsg ? (
                    speakerChar?.avatar ? (
                      <img
                        src={speakerChar.avatar}
                        alt={speakerChar.name}
                        className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-[var(--border-subtle)]"
                      />
                    ) : (
                      <div className="font-serif-tavern flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-xs font-semibold text-[var(--accent)]">
                        {speakerChar ? speakerChar.name.slice(0, 1) : '?'}
                      </div>
                    )
                  ) : !isUser && character ? (
                    character.avatar ? (
                      <img
                        src={character.avatar}
                        alt={character.name}
                        className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-[var(--border-subtle)]"
                      />
                    ) : (
                      <div className="font-serif-tavern flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-xs font-semibold text-[var(--accent)]">
                        {character.name.slice(0, 1)}
                      </div>
                    )
                  ) : null}

                  <span
                    className={`truncate text-sm font-medium ${
                      isUser ? 'text-[var(--accent)]' : 'font-serif-tavern text-[var(--text-primary)]'
                    }`}
                  >
                    {speakerDisplayName}
                  </span>

                  {isEnsembleBubble && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/12 px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      <span>同台合演</span>
                    </span>
                  )}

                  {isGroupMsg && !isEnsembleBubble && speakerMemberCfg && (
                    <span
                      className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${ROLE_BADGE_CLASS[speakerMemberCfg.castRole]}`}
                    >
                      {GROUP_MEMBER_ROLE_BADGE_LABELS[speakerMemberCfg.castRole]}
                    </span>
                  )}
                </div>

                {!isStreamingThis && !isEditing && (
                  <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                    {!isUser && (
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => void regenerateSwipe(msg.id)}
                        title="重新生成新版本（重骰）"
                        aria-label="重新生成此回覆"
                        className="tavern-transition rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] disabled:opacity-40"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => startEdit(msg)}
                      title="編輯訊息"
                      aria-label="編輯此訊息"
                      className="tavern-transition rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => void branchFromMessage(msg.id)}
                      title="從此則訊息建立對話分支"
                      aria-label="建立對話分支"
                      className="tavern-transition rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        if (window.confirm('確定要刪除此則與其後的所有訊息嗎？')) {
                          void truncateFromMessage(msg.id);
                        }
                      }}
                      title="從此處往後截斷刪除"
                      aria-label="從此處往後截斷刪除"
                      className="tavern-transition rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)] disabled:opacity-40"
                    >
                      <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        if (window.confirm('確定要刪除這則訊息嗎？')) {
                          void deleteMessage(msg.id);
                        }
                      }}
                      title="刪除此則訊息"
                      aria-label="刪除此則訊息"
                      className="tavern-transition rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)] disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              {/* 內容或行內編輯器 */}
              {isEditing ? (
                <div className="space-y-2.5">
                  <textarea
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={Math.min(14, Math.max(4, editDraft.split('\n').length + 1))}
                    className="tavern-scroll w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>取消</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveEdit(msg.id)}
                      className={`tavern-transition inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium ${
                        isUser
                          ? 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                          : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
                      }`}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>儲存</span>
                    </button>
                    {isUser && (
                      <button
                        type="button"
                        disabled={isGenerating || !editDraft.trim()}
                        onClick={() => handleEditAndResend(msg)}
                        className="tavern-transition inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <SendHorizontal className="h-4 w-4" aria-hidden="true" />
                        <span>重新發出</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {!isUser && rawThought && (
                    <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-3.5 py-2.5 text-sm">
                      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-medium text-[var(--text-secondary)] select-none hover:text-[var(--text-primary)]">
                        <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                        <span>
                          {isStreamingThis && !renderedText ? '正在思考中…（點擊展開）' : '思考過程'}
                        </span>
                      </summary>
                      <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2.5 whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-secondary)]">
                        {rawThought}
                      </div>
                    </details>
                  )}

                  <div className="tavern-prose">
                    {renderedText ? (
                      <RoleplayMarkdown
                        content={renderedText}
                        highlightEnabled={settings.display.enableRoleplayHighlight}
                        hideDelimiters={settings.display.hideHighlightDelimiters}
                        actionColor={settings.display.actionTextColor}
                        emphasisColor={settings.display.emphasisTextColor}
                      />
                    ) : isStreamingThis ? (
                      <span className="text-sm text-[var(--text-secondary)]">
                        {generatingStage === 'selecting_memory'
                          ? '檢索相關記憶中…'
                          : rawThought
                            ? '正在整理回覆…'
                            : '正在構思回應…'}
                      </span>
                    ) : (
                      <span className="text-sm text-[var(--text-secondary)]">（空白訊息）</span>
                    )}
                    {isStreamingThis && (
                      <span
                        aria-hidden="true"
                        className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-[var(--accent)] align-middle"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* 多版本 Swipe 切換列（含開場白備選切換） */}
              {!isUser && !isEditing && (swipeCount > 1 || (!isStreamingThis && swipeCount >= 1)) && (
                <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)]/60 pt-2">
                  {swipeCount > 1 ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => void switchSwipe(msg.id, -1)}
                        aria-label="切換至上一個回覆版本"
                        className="tavern-transition inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="tabular-nums min-w-[3.2rem] text-center text-[13px] text-[var(--text-secondary)]">
                        {msg.activeSwipeIndex + 1} / {swipeCount}
                      </span>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => void switchSwipe(msg.id, 1)}
                        aria-label="切換至下一個回覆版本"
                        className="tavern-transition inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div />
                  )}

                  {!isStreamingThis && (
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => void regenerateSwipe(msg.id)}
                      className="tavern-transition inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] disabled:opacity-40"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>重骰</span>
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
