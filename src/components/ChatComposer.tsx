import {
  ChevronDown,
  ChevronUp,
  SendHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import {
  GROUP_MEMBER_ROLE_SHORT_LABELS,
  isGroupChat,
  resolveGroupMembers,
} from '../services/groupChatService';
import { useTavernStore } from '../store/useTavernStore';

const COMPOSER_TOOLBAR_COLLAPSED_KEY = 'litetavern.composerToolbarCollapsed';

function readInitialToolbarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COMPOSER_TOOLBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export type QuickSymbolItem =
  | {
      id: string;
      label: string;
      title: string;
      kind: 'pair';
      left: string;
      right: string;
      semantic?: 'action' | 'emphasis';
    }
  | {
      id: string;
      label: string;
      title: string;
      kind: 'single';
      text: string;
    };

export interface InsertSymbolResult {
  value: string;
  cursor: number;
}

const PAIRED_SYMBOLS: readonly QuickSymbolItem[] = [
  {
    id: 'pair-paren',
    label: '（）',
    title: '動作 / 神態括號（無選取時游標置中，反白文字可直接包覆）',
    kind: 'pair',
    left: '（',
    right: '）',
    semantic: 'action',
  },
  {
    id: 'pair-quote',
    label: '""',
    title: '話中強調雙引號（無選取時游標置中，反白文字可直接包覆）',
    kind: 'pair',
    left: '"',
    right: '"',
    semantic: 'emphasis',
  },
  {
    id: 'pair-corner',
    label: '「」',
    title: '對話引號「」（無選取時游標置中，反白文字可直接包覆）',
    kind: 'pair',
    left: '「',
    right: '」',
  },
];

const SINGLE_SYMBOLS: readonly QuickSymbolItem[] = [
  { id: 'single-comma', label: '，', title: '插入全形逗號', kind: 'single', text: '，' },
  { id: 'single-period', label: '。', title: '插入全形句號', kind: 'single', text: '。' },
  { id: 'single-pause', label: '、', title: '插入頓號', kind: 'single', text: '、' },
  { id: 'single-ellipsis', label: '……', title: '插入刪節號', kind: 'single', text: '……' },
  { id: 'single-question', label: '？', title: '插入問號', kind: 'single', text: '？' },
  { id: 'single-exclaim', label: '！', title: '插入驚嘆號', kind: 'single', text: '！' },
  { id: 'single-tilde', label: '～', title: '插入波浪號', kind: 'single', text: '～' },
];

/**
 * 依據輸入框游標／反白選取位置智慧插入單一標點或成對符號：
 * - 成對符號無選取文字：插入 left + right 並將游標置中於符號內部
 * - 成對符號有選取文字：以 left + selected + right 包覆，游標移至右符號後方
 * - 單一標點：於游標位置插入（或取代選取文字），游標移至符號後方
 */
export function insertSymbolAtSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  symbol: { left: string; right: string } | { text: string },
): InsertSymbolResult {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  const before = value.slice(0, start);
  const selected = value.slice(start, end);
  const after = value.slice(end);

  if ('left' in symbol) {
    if (selected.length > 0) {
      const wrapped = `${symbol.left}${selected}${symbol.right}`;
      return {
        value: `${before}${wrapped}${after}`,
        cursor: start + wrapped.length,
      };
    }
    return {
      value: `${before}${symbol.left}${symbol.right}${after}`,
      cursor: start + symbol.left.length,
    };
  }

  return {
    value: `${before}${symbol.text}${after}`,
    cursor: start + symbol.text.length,
  };
}

export function ChatComposer() {
  const {
    characters,
    chats,
    activeCharacterId,
    activeChatId,
    settings,
    isGenerating,
    sendMessage,
    stopGeneration,
    toggleGroupEnsembleMode,
    toggleGroupMemberMute,
    triggerGroupCharacterReply,
  } = useTavernStore();
  const [input, setInput] = useState('');
  const [toolbarCollapsed, setToolbarCollapsed] = useState<boolean>(readInitialToolbarCollapsed);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const toolbarId = useId();

  useEffect(() => {
    try {
      window.localStorage.setItem(COMPOSER_TOOLBAR_COLLAPSED_KEY, String(toolbarCollapsed));
    } catch {
      // 忽略無痕模式或受限環境的 storage 寫入例外
    }
  }, [toolbarCollapsed]);

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeGroupChat = isGroupChat(activeChat) ? activeChat : null;
  const resolvedGroupMembers = activeGroupChat
    ? resolveGroupMembers(activeGroupChat.groupConfig, characters)
    : [];
  const canCompose = Boolean(activeGroupChat || activeCharacterId);

  const adjustHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
  };

  const handleInsertSymbol = (item: QuickSymbolItem) => {
    if (!canCompose) return;
    const el = textareaRef.current;
    const start = el?.selectionStart ?? input.length;
    const end = el?.selectionEnd ?? input.length;
    const next = insertSymbolAtSelection(
      input,
      start,
      end,
      item.kind === 'pair' ? { left: item.left, right: item.right } : { text: item.text },
    );

    setInput(next.value);
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(next.cursor, next.cursor);
      adjustHeight();
    });
  };

  const handleSend = (targetCharacterId?: string) => {
    if (!input.trim() || isGenerating || !canCompose) return;
    const text = input;
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    void sendMessage(text, targetCharacterId ? { targetCharacterId } : undefined);
  };

  const handleClickGroupMember = (characterId: string) => {
    if (isGenerating || !activeGroupChat) return;
    if (input.trim()) {
      handleSend(characterId);
    } else {
      void triggerGroupCharacterReply(characterId);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const renderSymbolButton = (item: QuickSymbolItem) => {
    const dotColor =
      item.kind === 'pair' && item.semantic === 'action'
        ? settings.display.actionTextColor
        : item.kind === 'pair' && item.semantic === 'emphasis'
          ? settings.display.emphasisTextColor
          : null;

    return (
      <button
        key={item.id}
        type="button"
        disabled={!canCompose}
        title={item.title}
        aria-label={item.title}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => handleInsertSymbol(item)}
        className="tavern-transition inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {dotColor && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
        )}
        <span>{item.label}</span>
      </button>
    );
  };

  const placeholderText = !canCompose
    ? '請先選擇或建立一位角色'
    : activeGroupChat
      ? activeGroupChat.groupConfig.ensembleMode
        ? '輸入訊息（同台合演中；點角色可單獨插話）…'
        : activeGroupChat.groupConfig.replyMode === 'manual'
          ? '輸入訊息（全手動：送出後點角色接話）…'
          : activeGroupChat.groupConfig.replyMode === 'dual_relay'
            ? '輸入訊息（雙人接力；或點角色指定回覆）…'
            : '輸入訊息與群組互動（點名或點角色可指定回覆）…'
      : '輸入訊息與角色對話…';

  const renderGroupControls = () => {
    if (!activeGroupChat) return null;
    const ensembleOn = activeGroupChat.groupConfig.ensembleMode;
    return (
      <>
        <button
          type="button"
          aria-pressed={ensembleOn}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void toggleGroupEnsembleMode(activeGroupChat.id)}
          title={
            ensembleOn
              ? '同台合演已開啟（點擊切回獨立氣泡）；點右側角色仍可單獨插話'
              : '點擊開啟同台合演模式（單一氣泡描寫全體互動）'
          }
          className={`tavern-transition inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap ${
            ensembleOn
              ? 'border-[var(--accent)] bg-[var(--accent)]/18 text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          <span>同台合演</span>
        </button>

        {resolvedGroupMembers.map((member) => {
          const isMuted = Boolean(member.config.muted);
          const roleTagClass =
            member.config.castRole === 'lead'
              ? 'bg-amber-500/20 text-amber-300'
              : member.config.castRole === 'secondary'
                ? 'bg-indigo-400/20 text-indigo-300'
                : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]';

          return (
            <div
              key={member.config.characterId}
              className={`inline-flex h-7 shrink-0 items-center rounded-full border transition-colors ${
                isMuted || member.isMissing
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] opacity-55 grayscale'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/60'
              }`}
            >
              <button
                type="button"
                disabled={isGenerating || isMuted || member.isMissing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleClickGroupMember(member.config.characterId)}
                title={
                  member.isMissing
                    ? '該角色卡已被刪除'
                    : isMuted
                      ? `${member.displayName} 暫離場中，請點右側按鈕恢復`
                      : input.trim()
                        ? `送出訊息並指定 ${member.displayName} 回覆`
                        : `讓 ${member.displayName} 接著開口說話`
                }
                className="inline-flex h-full items-center gap-1 rounded-l-full pr-1.5 pl-1 text-xs text-[var(--text-primary)] disabled:cursor-not-allowed"
              >
                {member.character?.avatar ? (
                  <img
                    src={member.character.avatar}
                    alt={member.displayName}
                    className="h-4.5 w-4.5 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="font-serif-tavern flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-sidebar)] text-[10px] font-semibold text-[var(--accent)]">
                    {member.isMissing ? '?' : member.displayName.slice(0, 1)}
                  </span>
                )}
                <span className="max-w-[76px] truncate font-medium">{member.displayName}</span>
                <span className={`rounded px-1 text-[10px] font-semibold ${roleTagClass}`}>
                  {GROUP_MEMBER_ROLE_SHORT_LABELS[member.config.castRole]}
                </span>
                {isMuted && (
                  <span className="text-[10px] text-[var(--text-secondary)]">離場</span>
                )}
              </button>

              {!member.isMissing && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void toggleGroupMemberMute(member.config.characterId)}
                  title={
                    isMuted ? `讓 ${member.displayName} 回到現場` : `讓 ${member.displayName} 暫離場`
                  }
                  aria-label={
                    isMuted ? `恢復 ${member.displayName} 在場` : `暫離場 ${member.displayName}`
                  }
                  className="tavern-transition inline-flex h-full items-center justify-center rounded-r-full border-l border-[var(--border-subtle)]/70 px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  {isMuted ? (
                    <VolumeX className="h-3 w-3 text-[var(--danger)]" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
          );
        })}
      </>
    );
  };

  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 sm:px-5 sm:py-2">
      <div
        className="mx-auto w-full"
        style={{ maxWidth: 'var(--rp-content-max-width, 820px)' }}
      >
        {/* 快捷工具區：桌機（>= md）群組點名與標點合併成單一緊湊列；手機可一鍵收合釋放閱讀區 */}
        {!toolbarCollapsed && (
          <div
            id={toolbarId}
            className="mb-1.5 flex flex-col gap-1 md:flex-row md:items-center md:gap-1.5"
          >
            {activeGroupChat && (
              <>
                <div
                  role="toolbar"
                  aria-label="群組角色點名列"
                  className="tavern-no-scrollbar flex min-w-0 flex-nowrap items-center gap-1 overflow-x-auto md:shrink-0"
                >
                  {renderGroupControls()}
                </div>
                <span
                  aria-hidden="true"
                  className="hidden h-4 w-px shrink-0 bg-[var(--border-strong)] md:block"
                />
              </>
            )}

            <div
              role="toolbar"
              aria-label="快捷標點符號列"
              className="tavern-no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto"
            >
              {PAIRED_SYMBOLS.map(renderSymbolButton)}
              <span
                aria-hidden="true"
                className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]"
              />
              {SINGLE_SYMBOLS.map(renderSymbolButton)}
            </div>
          </div>
        )}

        <div className="flex items-end gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-sidebar)] p-1.5 focus-within:border-[var(--accent)]">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setToolbarCollapsed((v) => !v)}
            aria-expanded={!toolbarCollapsed}
            aria-controls={toolbarCollapsed ? undefined : toolbarId}
            aria-label={toolbarCollapsed ? '展開快捷工具列' : '收合快捷工具列'}
            title={toolbarCollapsed ? '展開快捷工具列' : '收合快捷工具列（釋放更多閱讀空間）'}
            className="tavern-transition inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            {toolbarCollapsed ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <label htmlFor="chat-composer-input" className="sr-only">
            輸入對話訊息
          </label>
          <textarea
            id="chat-composer-input"
            ref={textareaRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              adjustHeight();
            }}
            onKeyDown={handleKeyDown}
            disabled={!canCompose}
            rows={1}
            placeholder={placeholderText}
            className="tavern-scroll max-h-[160px] min-h-[38px] flex-1 resize-none overflow-y-hidden bg-transparent px-1.5 py-1.5 text-[15px] leading-[1.45] text-[var(--text-primary)] placeholder:truncate placeholder:text-[var(--text-secondary)] outline-none disabled:opacity-50"
          />

          {isGenerating ? (
            <button
              type="button"
              onClick={stopGeneration}
              aria-label="停止生成"
              className="tavern-transition inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--danger)] px-3 text-sm font-medium text-white hover:opacity-90"
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!input.trim() || !canCompose}
              aria-label="發送訊息"
              className="tavern-transition inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SendHorizontal className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">發送</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
