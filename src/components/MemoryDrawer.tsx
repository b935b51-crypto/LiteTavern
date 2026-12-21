import {
  AlertCircle,
  Archive,
  Brain,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { isGroupChat } from '../services/groupChatService';
import {
  cloneMemoryState,
  createEmptyMemoryState,
  resolveActiveMemorySnapshot,
  resolveTriggeredArchives,
} from '../services/memoryService';
import { useTavernStore } from '../store/useTavernStore';
import type {
  ActivePlotArc,
  CharacterDynamicProfile,
  DynamicMemoryState,
  EpisodicArchiveEntry,
  ResolvedMilestone,
} from '../types';
import { DiagnosticActions } from './DiagnosticActions';

interface MemoryDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenMemoryPrompts: () => void;
}

type MemoryTab = 'live' | 'milestones' | 'archive' | 'snapshots';

function shortId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function MemoryDrawer({ open, onClose, onOpenMemoryPrompts }: MemoryDrawerProps) {
  const {
    chats,
    messages,
    memorySnapshots,
    settings,
    activeChatId,
    memoryUpdateStatus,
    memoryUpdateError,
    lastMemoryErrorDiagnostic,
    lastSemanticSelectedIds,
    lastTriggeredArchiveSources,
    lastSemanticFallbackReason,
    isMemoryEnabledForActiveChat,
    setChatMemoryEnabled,
    saveManualMemoryState,
    clearChatMemory,
    triggerMemoryUpdate,
  } = useTavernStore();

  const [tab, setTab] = useState<MemoryTab>('live');
  const [draft, setDraft] = useState<DynamicMemoryState>(createEmptyMemoryState);
  const [dirty, setDirty] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const activeChat = chats.find((c) => c.id === activeChatId);
  const memoryEnabled = isMemoryEnabledForActiveChat();

  const activeSnapshot = useMemo(
    () => resolveActiveMemorySnapshot(messages, memorySnapshots),
    [messages, memorySnapshots],
  );

  // 同步生效快照到編輯草稿（切換對話、Swipe 倒帶或背景更新完成時自動反映）
  useEffect(() => {
    setDraft(activeSnapshot ? cloneMemoryState(activeSnapshot.state) : createEmptyMemoryState());
    setDirty(false);
  }, [activeChatId, activeSnapshot?.id, activeSnapshot?.updatedAt]);

  const triggeredArchiveInfo = useMemo(
    () =>
      resolveTriggeredArchives(draft.archive, messages, {
        archiveTriggerWindow: settings.memory.archiveTriggerWindow,
        maxTriggeredArchives: settings.memory.maxTriggeredArchives,
        semanticSelectedIds: lastSemanticSelectedIds,
      }),
    [
      draft.archive,
      messages,
      settings.memory.archiveTriggerWindow,
      settings.memory.maxTriggeredArchives,
      lastSemanticSelectedIds,
    ],
  );

  const commitState = async (next: DynamicMemoryState) => {
    setDraft(next);
    setDirty(false);
    await saveManualMemoryState(next);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1500);
  };

  const updateDraft = (updater: (prev: DynamicMemoryState) => DynamicMemoryState) => {
    setDraft((prev) => updater(prev));
    setDirty(true);
  };

  const handleSaveManual = async () => {
    await commitState(draft);
  };

  const handleRevertDraft = () => {
    setDraft(activeSnapshot ? cloneMemoryState(activeSnapshot.state) : createEmptyMemoryState());
    setDirty(false);
  };

  const handleSettleArc = async (arc: ActivePlotArc) => {
    const newMilestone: ResolvedMilestone = {
      id: shortId('ms'),
      summary: arc.title.trim() || '已完成事件',
      impact: arc.status.trim() || '此事已告一段落並成為既定背景。',
    };
    const next: DynamicMemoryState = {
      ...draft,
      activeArcs: draft.activeArcs.filter((a) => a.id !== arc.id),
      resolvedMilestones: [...draft.resolvedMilestones, newMilestone],
    };
    await commitState(next);
  };

  const handleDemoteMilestone = async (ms: ResolvedMilestone) => {
    const lastOrder = messages.length > 0 ? messages[messages.length - 1].order : 0;
    const rawKeywords = ms.summary
      .split(/[\s，。、：；！？,.:;!?「」『』（）()]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 3);

    const newArchive: EpisodicArchiveEntry = {
      id: shortId('arch'),
      title: ms.summary.slice(0, 18) || '歷史歸檔事件',
      keywords: rawKeywords.length > 0 ? rawKeywords : [ms.summary.slice(0, 6) || '往事'],
      summary: [ms.summary, ms.impact].filter(Boolean).join('；'),
      createdAtOrder: lastOrder,
    };
    const next: DynamicMemoryState = {
      ...draft,
      resolvedMilestones: draft.resolvedMilestones.filter((m) => m.id !== ms.id),
      archive: [...draft.archive, newArchive],
    };
    await commitState(next);
  };

  const anchorLabel = useMemo(() => {
    if (!activeSnapshot) return '尚未建立記憶快照';
    const src = activeSnapshot.source === 'manual' ? '手動編輯' : '自動提取';
    if (activeSnapshot.anchorOrder < 0) return `${src} · 對話起點`;
    return `${src} · 錨定第 ${activeSnapshot.anchorOrder + 1} 則訊息`;
  }, [activeSnapshot]);

  const sortedSnapshots = useMemo(
    () => [...memorySnapshots].sort((a, b) => b.updatedAt - a.updatedAt),
    [memorySnapshots],
  );

  if (!open) return null;

  const panelBody = (
    <aside
      aria-label="動態記憶面板"
      className="flex h-full w-[min(92vw,400px)] flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] xl:w-[392px]"
    >
      {/* 面板頂部列 */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Brain className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <h2 className="font-serif-tavern truncate text-base font-semibold text-[var(--text-primary)]">
            動態長期記憶
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="關閉動態記憶面板"
          className="tavern-transition inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* 狀態與操作控制列 */}
      <div className="shrink-0 space-y-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 px-4 py-3">
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span className="tabular-nums truncate text-[var(--text-secondary)]">{anchorLabel}</span>
          {activeChat && (
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={memoryEnabled}
                onChange={(e) => void setChatMemoryEnabled(activeChat.id, e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span>本對話啟用</span>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!activeChatId || memoryUpdateStatus === 'updating'}
            onClick={() => void triggerMemoryUpdate('manual')}
            className="tavern-transition inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
          >
            {memoryUpdateStatus === 'updating' ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" aria-hidden="true" />
                <span>更新中…</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>立即更新記憶</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenMemoryPrompts}
            title="檢視或編輯動態記憶系統提示詞"
            className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>記憶提示詞</span>
          </button>

          {dirty && (
            <>
              <button
                type="button"
                onClick={handleRevertDraft}
                title="還原未儲存變更"
                className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void handleSaveManual()}
                className="tavern-transition inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>儲存</span>
              </button>
            </>
          )}
        </div>

        {savedNotice && !dirty && (
          <div className="flex items-center gap-1.5 text-[13px] text-[var(--success)]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>已儲存為手動快照</span>
          </div>
        )}

        {memoryUpdateStatus === 'error' && memoryUpdateError && (
          <div className="space-y-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-2.5 py-2 text-[13px] text-[var(--danger)]">
            <div className="flex items-start gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{memoryUpdateError}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void triggerMemoryUpdate('manual')}
                className="tavern-transition shrink-0 rounded bg-[var(--danger)]/20 px-2 py-0.5 text-xs font-medium hover:bg-[var(--danger)]/30"
              >
                重試
              </button>
              {lastMemoryErrorDiagnostic && (
                <DiagnosticActions report={lastMemoryErrorDiagnostic} compact />
              )}
            </div>
          </div>
        )}
      </div>

      {/* 4 分頁切換 */}
      <div
        role="tablist"
        aria-label="動態記憶分頁"
        className="grid shrink-0 grid-cols-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/30 px-2 pt-2"
      >
        {(
          [
            ['live', '即時狀態'],
            ['milestones', `里程碑(${draft.resolvedMilestones.length})`],
            ['archive', `事實與歸檔(${draft.archive.length})`],
            ['snapshots', `快照(${memorySnapshots.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`tavern-transition tabular-nums whitespace-nowrap border-b-2 px-1 pb-2 text-xs font-medium sm:text-[13px] ${
              tab === id
                ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 分頁內容區 */}
      <div className="tavern-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {/* 分頁 1：即時狀態 */}
        {tab === 'live' && (
          <div className="space-y-5">
            {/* 當前場景 */}
            <section className="space-y-2.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">當前場景</h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="mem-scene-time" className="mb-1 block text-[13px] text-[var(--text-secondary)]">
                    故事時間
                  </label>
                  <input
                    id="mem-scene-time"
                    type="text"
                    value={draft.currentScene.time}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        currentScene: { ...p.currentScene, time: e.target.value },
                      }))
                    }
                    placeholder="例如：深夜雨停後"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label htmlFor="mem-scene-loc" className="mb-1 block text-[13px] text-[var(--text-secondary)]">
                    當前地點
                  </label>
                  <input
                    id="mem-scene-loc"
                    type="text"
                    value={draft.currentScene.location}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        currentScene: { ...p.currentScene, location: e.target.value },
                      }))
                    }
                    placeholder="例如：琥珀酒館吧檯"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="mem-scene-sit" className="mb-1 block text-[13px] text-[var(--text-secondary)]">
                  當前情境與氛圍
                </label>
                <textarea
                  id="mem-scene-sit"
                  rows={2}
                  value={draft.currentScene.situation}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      currentScene: { ...p.currentScene, situation: e.target.value },
                    }))
                  }
                  placeholder="此刻正在進行的活動或對話氛圍…"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
                />
              </div>
            </section>

            {/* 角色動態檔案 */}
            <section className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">角色動態狀態</h3>
                <button
                  type="button"
                  onClick={() => {
                    const newChar: CharacterDynamicProfile = {
                      name: '新角色',
                      relationshipToUser: '',
                      personalityEvolution: '',
                      currentEmotionalState: '',
                      knownFactsAboutUser: '',
                    };
                    updateDraft((p) => ({ ...p, characters: [...p.characters, newChar] }));
                  }}
                  className="tavern-transition inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>新增角色</span>
                </button>
              </div>

              {draft.characters.length === 0 && (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  尚未記錄角色動態，點擊「立即更新記憶」或手動新增。
                </p>
              )}

              <div className="space-y-3">
                {draft.characters.map((c, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3"
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        aria-label="角色名稱"
                        value={c.name}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.characters];
                            next[idx] = { ...next[idx], name: e.target.value };
                            return { ...p, characters: next };
                          })
                        }
                        className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-sm font-semibold text-[var(--text-primary)] outline-none focus:bg-[var(--bg-sidebar)]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextChars = draft.characters.map((item, i) =>
                            i === idx ? { ...item, locked: !item.locked || undefined } : item,
                          );
                          void commitState({ ...draft, characters: nextChars });
                        }}
                        title={c.locked ? '已鎖定（背景更新不會覆寫）' : '點擊鎖定此角色狀態'}
                        aria-label={c.locked ? '解除鎖定角色狀態' : '鎖定角色狀態'}
                        className={`tavern-transition rounded p-1.5 ${
                          c.locked
                            ? 'text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                        }`}
                      >
                        {c.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextChars = draft.characters.filter((_, i) => i !== idx);
                          void commitState({ ...draft, characters: nextChars });
                        }}
                        aria-label="刪除此角色狀態"
                        className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {(
                      [
                        ['relationshipToUser', '對使用者關係'],
                        ...(isGroupChat(activeChat) || c.relationshipsWithOthers
                          ? ([['relationshipsWithOthers', '對同組角色關係']] as const)
                          : []),
                        ['personalityEvolution', '性格與心境演變'],
                        ['currentEmotionalState', '當下即時情緒'],
                        ['knownFactsAboutUser', '對使用者核心認知'],
                      ] as const
                    ).map(([field, placeholder]) => (
                      <input
                        key={field}
                        type="text"
                        aria-label={placeholder}
                        value={c[field] ?? ''}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.characters];
                            next[idx] = { ...next[idx], [field]: e.target.value };
                            return { ...p, characters: next };
                          })
                        }
                        placeholder={placeholder}
                        className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      />
                    ))}
                  </div>
                ))}
              </div>
            </section>

            {/* 進行中事件 Active Arcs */}
            <section className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  進行中事件（Active Arcs）
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    updateDraft((p) => ({
                      ...p,
                      activeArcs: [
                        ...p.activeArcs,
                        { id: shortId('arc'), title: '', status: '' },
                      ],
                    }))
                  }
                  className="tavern-transition inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>新增事件</span>
                </button>
              </div>

              {draft.activeArcs.length === 0 && (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  目前沒有進行中的未完事件或約定。
                </p>
              )}

              <div className="space-y-2.5">
                {draft.activeArcs.map((arc, idx) => (
                  <div
                    key={arc.id}
                    className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3"
                  >
                    <input
                      type="text"
                      aria-label="進行中事件標題"
                      value={arc.title}
                      onChange={(e) =>
                        updateDraft((p) => {
                          const next = [...p.activeArcs];
                          next[idx] = { ...next[idx], title: e.target.value };
                          return { ...p, activeArcs: next };
                        })
                      }
                      placeholder="事件目標 / 未解衝突 / 約定"
                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-sm font-medium outline-none focus:border-[var(--accent)]"
                    />
                    <input
                      type="text"
                      aria-label="事件進度"
                      value={arc.status}
                      onChange={(e) =>
                        updateDraft((p) => {
                          const next = [...p.activeArcs];
                          next[idx] = { ...next[idx], status: e.target.value };
                          return { ...p, activeArcs: next };
                        })
                      }
                      placeholder="目前進度…"
                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-[13px] text-[var(--text-secondary)] outline-none focus:border-[var(--accent)]"
                    />
                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSettleArc(arc)}
                        className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--success)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>標記結案 → 里程碑</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextArcs = draft.activeArcs.map((item) =>
                              item.id === arc.id
                                ? { ...item, locked: !item.locked || undefined }
                                : item,
                            );
                            void commitState({ ...draft, activeArcs: nextArcs });
                          }}
                          title={arc.locked ? '已鎖定' : '鎖定事件'}
                          aria-label={arc.locked ? '解除鎖定事件' : '鎖定事件'}
                          className={`rounded p-1.5 ${
                            arc.locked ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                          } hover:bg-[var(--bg-surface-hover)]`}
                        >
                          {arc.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void commitState({
                              ...draft,
                              activeArcs: draft.activeArcs.filter((a) => a.id !== arc.id),
                            })
                          }
                          aria-label="刪除進行中事件"
                          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* 分頁 2：已結案里程碑 */}
        {tab === 'milestones' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[13px] text-[var(--text-secondary)]">
                僅記錄極簡結果與持久影響；若 AI 仍偶爾重提，可一鍵降級歸檔。
              </p>
              <button
                type="button"
                onClick={() =>
                  updateDraft((p) => ({
                    ...p,
                    resolvedMilestones: [
                      ...p.resolvedMilestones,
                      { id: shortId('ms'), summary: '', impact: '' },
                    ],
                  }))
                }
                className="tavern-transition inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>新增</span>
              </button>
            </div>

            {draft.resolvedMilestones.length === 0 && (
              <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">
                尚無已結案的重大里程碑。
              </p>
            )}

            <div className="space-y-2.5">
              {draft.resolvedMilestones.map((ms, idx) => (
                <div
                  key={ms.id}
                  className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3"
                >
                  <textarea
                    rows={2}
                    aria-label="里程碑極簡結果"
                    value={ms.summary}
                    onChange={(e) =>
                      updateDraft((p) => {
                        const next = [...p.resolvedMilestones];
                        next[idx] = { ...next[idx], summary: e.target.value };
                        return { ...p, resolvedMilestones: next };
                      })
                    }
                    placeholder="極簡最終結果（勿寫衝突細節與台詞）"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2 text-sm outline-none focus:border-[var(--accent)]"
                  />
                  <input
                    type="text"
                    aria-label="持久影響"
                    value={ms.impact}
                    onChange={(e) =>
                      updateDraft((p) => {
                        const next = [...p.resolvedMilestones];
                        next[idx] = { ...next[idx], impact: e.target.value };
                        return { ...p, resolvedMilestones: next };
                      })
                    }
                    placeholder="對角色關係、性格或世界觀造成的持久影響"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-[13px] text-[var(--text-secondary)] outline-none focus:border-[var(--accent)]"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => void handleDemoteMilestone(ms)}
                      className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <Archive className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>降級歸檔</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          const nextList = draft.resolvedMilestones.map((item) =>
                            item.id === ms.id
                              ? { ...item, locked: !item.locked || undefined }
                              : item,
                          );
                          void commitState({ ...draft, resolvedMilestones: nextList });
                        }}
                        title={ms.locked ? '已鎖定' : '鎖定里程碑'}
                        aria-label={ms.locked ? '解除鎖定里程碑' : '鎖定里程碑'}
                        className={`rounded p-1.5 ${
                          ms.locked ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                        } hover:bg-[var(--bg-surface-hover)]`}
                      >
                        {ms.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void commitState({
                            ...draft,
                            resolvedMilestones: draft.resolvedMilestones.filter((m) => m.id !== ms.id),
                          })
                        }
                        aria-label="刪除里程碑"
                        className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 分頁 3：關鍵事實與歸檔庫（第三層） */}
        {tab === 'archive' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] text-[var(--text-secondary)]">
                記錄對外說詞、人物資訊差、約定條件與遠期歷史；依釘選、關鍵字或 AI 語意按需喚起。
              </p>
              <button
                type="button"
                onClick={() =>
                  updateDraft((p) => ({
                    ...p,
                    archive: [
                      ...p.archive,
                      {
                        id: shortId('arch'),
                        title: '',
                        keywords: [],
                        summary: '',
                        createdAtOrder: messages.length > 0 ? messages[messages.length - 1].order : 0,
                      },
                    ],
                  }))
                }
                className="tavern-transition inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>新增</span>
              </button>
            </div>

            {lastSemanticFallbackReason && (
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
                最近一次語意挑卡已自動降級為關鍵字比對（{lastSemanticFallbackReason}）
              </div>
            )}

            {draft.archive.length === 0 && (
              <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">
                尚無關鍵事實卡或歸檔記憶。
              </p>
            )}

            <div className="space-y-2.5">
              {draft.archive.map((entry, idx) => {
                const isPinned = Boolean(entry.pinned);
                const isKeywordHit = triggeredArchiveInfo.keywordMatchedIds.has(entry.id);
                const isSemanticHit =
                  triggeredArchiveInfo.semanticMatchedIds.has(entry.id) ||
                  lastTriggeredArchiveSources[entry.id] === 'semantic';
                const isInjected = triggeredArchiveInfo.entries.some((e) => e.id === entry.id);

                return (
                  <div
                    key={entry.id}
                    className={`space-y-2 rounded-lg border p-3 ${
                      isInjected
                        ? 'border-[var(--accent)]/60 bg-[var(--accent)]/8'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        aria-label="事實或歸檔標題"
                        value={entry.title}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.archive];
                            next[idx] = { ...next[idx], title: e.target.value };
                            return { ...p, archive: next };
                          })
                        }
                        placeholder="關鍵事實 / 歸檔標題"
                        className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-sm font-medium text-[var(--text-primary)] outline-none focus:bg-[var(--bg-sidebar)]"
                      />
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextList = draft.archive.map((item) =>
                              item.id === entry.id
                                ? { ...item, pinned: !item.pinned || undefined }
                                : item,
                            );
                            void commitState({ ...draft, archive: nextList });
                          }}
                          title={entry.pinned ? '已釘選常駐注入' : '釘選常駐注入'}
                          aria-label={entry.pinned ? '取消釘選歸檔' : '釘選歸檔'}
                          className={`rounded p-1.5 ${
                            entry.pinned ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                          } hover:bg-[var(--bg-surface-hover)]`}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextList = draft.archive.map((item) =>
                              item.id === entry.id
                                ? { ...item, locked: !item.locked || undefined }
                                : item,
                            );
                            void commitState({ ...draft, archive: nextList });
                          }}
                          title={entry.locked ? '已鎖定' : '鎖定歸檔'}
                          aria-label={entry.locked ? '解除鎖定歸檔' : '鎖定歸檔'}
                          className={`rounded p-1.5 ${
                            entry.locked ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                          } hover:bg-[var(--bg-surface-hover)]`}
                        >
                          {entry.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void commitState({
                              ...draft,
                              archive: draft.archive.filter((e) => e.id !== entry.id),
                            })
                          }
                          aria-label="刪除歸檔"
                          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {(isPinned || isKeywordHit || isSemanticHit) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isPinned && (
                          <span className="inline-flex items-center rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/12 px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                            📌 釘選
                          </span>
                        )}
                        {isKeywordHit && (
                          <span className="inline-flex items-center rounded-md border border-[var(--success)]/35 bg-[var(--success)]/12 px-1.5 py-0.5 text-[11px] font-medium text-[var(--success)]">
                            🔑 關鍵字
                          </span>
                        )}
                        {isSemanticHit && (
                          <span className="inline-flex items-center rounded-md border border-sky-400/35 bg-sky-400/12 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                            🧠 語意喚起
                          </span>
                        )}
                        {!isInjected && (
                          <span className="text-[11px] text-[var(--text-secondary)]">
                            （達單次喚起上限未注入）
                          </span>
                        )}
                      </div>
                    )}

                    <input
                      type="text"
                      aria-label="喚起關鍵字（以逗號分隔）"
                      value={entry.keywords.join('、')}
                      onChange={(e) => {
                        const kw = e.target.value
                          .split(/[,，、]+/)
                          .map((k) => k.trim())
                          .filter(Boolean);
                        updateDraft((p) => {
                          const next = [...p.archive];
                          next[idx] = { ...next[idx], keywords: kw };
                          return { ...p, archive: next };
                        });
                      }}
                      placeholder="喚起關鍵字（5～8 個口語與同義詞，以逗號分隔）"
                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-[13px] outline-none focus:border-[var(--accent)]"
                    />
                    <textarea
                      rows={2}
                      aria-label="關鍵事實與歸檔摘要"
                      value={entry.summary}
                      onChange={(e) =>
                        updateDraft((p) => {
                          const next = [...p.archive];
                          next[idx] = { ...next[idx], summary: e.target.value };
                          return { ...p, archive: next };
                        })
                      }
                      placeholder="精準記錄既定理由、人物資訊差、約定條件或過往摘要…"
                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2 text-[13px] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 分頁 4：快照時間軸 */}
        {tab === 'snapshots' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] text-[var(--text-secondary)]">
                切換 Swipe 或截斷訊息時會自動倒帶至對應節點的快照。
              </p>
            </div>

            {sortedSnapshots.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">
                尚無歷史記憶快照。
              </p>
            ) : (
              <div className="space-y-2">
                {sortedSnapshots.map((snap) => {
                  const isActive = snap.id === activeSnapshot?.id;
                  return (
                    <div
                      key={snap.id}
                      className={`rounded-lg border p-3 text-[13px] ${
                        isActive
                          ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--text-primary)]">
                          {snap.source === 'manual' ? '手動編輯' : '自動提取'}
                          {isActive ? ' · 目前生效中' : ''}
                        </span>
                        <span className="tabular-nums flex items-center gap-1 text-xs text-[var(--text-secondary)]">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatTime(snap.updatedAt)}
                        </span>
                      </div>
                      <div className="tabular-nums mt-1 text-xs text-[var(--text-secondary)]">
                        {snap.anchorOrder < 0
                          ? '錨定於對話起點'
                          : `錨定第 ${snap.anchorOrder + 1} 則訊息（Swipe #${snap.anchorSwipeIndex + 1}）`}
                      </div>
                      <div className="tabular-nums mt-1.5 text-xs text-[var(--text-secondary)]">
                        角色 {snap.state.characters.length} · 進行中 {snap.state.activeArcs.length} ·
                        里程碑 {snap.state.resolvedMilestones.length} · 歸檔{' '}
                        {snap.state.archive.length}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {memorySnapshots.length > 0 && (
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('確定要清空本對話的所有動態記憶與歷史快照嗎？此動作無法復原。')) {
                      void clearChatMemory();
                    }
                  }}
                  className="tavern-transition inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-sm text-[var(--danger)] hover:bg-[var(--danger)]/20"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>重置清空當前記憶</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full shrink-0 xl:flex">{panelBody}</div>
      <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
        <button
          type="button"
          aria-label="關閉動態記憶遮罩"
          onClick={onClose}
          className="flex-1 bg-black/60 backdrop-blur-[2px]"
        />
        <div className="relative z-10 h-full">{panelBody}</div>
      </div>
    </>
  );
}
