import { BookOpen, Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useMemo, useRef, useState } from 'react';
import { isGroupChat } from '../services/groupChatService';
import {
  exportLorebookToJson,
  parseLorebookJson,
  resolveLorebookForPrompt,
} from '../services/lorebookService';
import { useTavernStore } from '../store/useTavernStore';
import type { LorebookEntry } from '../types';
import { ModalDialog } from './ModalDialog';

interface LorebookModalProps {
  open: boolean;
  onClose: () => void;
}

type ScopeFilter = 'all' | 'global' | 'current_character';

interface LoreFormState {
  id?: string;
  title: string;
  content: string;
  mode: 'constant' | 'keyword';
  keywordsText: string;
  enabled: boolean;
  scope: 'global' | 'character';
  characterIds: string[];
  order: number;
}

function emptyLoreForm(defaultOrder: number, activeCharId: string | null): LoreFormState {
  return {
    title: '',
    content: '',
    mode: 'keyword',
    keywordsText: '',
    enabled: true,
    scope: 'global',
    characterIds: activeCharId ? [activeCharId] : [],
    order: defaultOrder,
  };
}

export function LorebookModal({ open, onClose }: LorebookModalProps) {
  const {
    lorebooks,
    characters,
    chats,
    messages,
    settings,
    activeCharacterId,
    activeChatId,
    saveLorebookEntry,
    toggleLorebookEntry,
    deleteLorebookEntry,
    importLorebookEntries,
    updateSettings,
  } = useTavernStore();

  const [filter, setFilter] = useState<ScopeFilter>('all');
  const [editing, setEditing] = useState<LoreFormState | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeGroupChat = isGroupChat(activeChat) ? activeChat : null;
  const activeChar = activeGroupChat
    ? undefined
    : characters.find((c) => c.id === activeCharacterId);
  const targetCharacterIds = useMemo(
    () =>
      activeGroupChat
        ? activeGroupChat.groupConfig.members.map((m) => m.characterId)
        : activeCharacterId
          ? [activeCharacterId]
          : [],
    [activeGroupChat, activeCharacterId],
  );

  const triggeredIds = useMemo(() => {
    if (targetCharacterIds.length === 0) return new Set<string>();
    return resolveLorebookForPrompt(
      lorebooks,
      targetCharacterIds,
      messages,
      settings.lorebookTriggerWindow,
    ).triggeredIds;
  }, [lorebooks, targetCharacterIds, messages, settings.lorebookTriggerWindow]);

  const filteredEntries = useMemo(() => {
    return lorebooks.filter((entry) => {
      if (filter === 'global') return entry.scope === 'global';
      if (filter === 'current_character') {
        return (
          entry.scope === 'global' ||
          entry.characterIds.some((id) => targetCharacterIds.includes(id))
        );
      }
      return true;
    });
  }, [lorebooks, filter, targetCharacterIds]);

  const openEditorFor = (entry?: LorebookEntry) => {
    setNotice(null);
    if (entry) {
      setEditing({
        id: entry.id,
        title: entry.title,
        content: entry.content,
        mode: entry.mode,
        keywordsText: entry.keywords.join('、'),
        enabled: entry.enabled,
        scope: entry.scope,
        characterIds: [...entry.characterIds],
        order: entry.order,
      });
    } else {
      const nextOrder =
        lorebooks.length > 0 ? Math.max(...lorebooks.map((e) => e.order)) + 10 : 10;
      setEditing(emptyLoreForm(nextOrder, activeCharacterId));
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.content.trim()) {
      setNotice({ ok: false, text: '請填寫世界書條目內容' });
      return;
    }
    const keywords = editing.keywordsText
      .split(/[,，、\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    await saveLorebookEntry({
      id: editing.id,
      title: editing.title.trim() || keywords[0] || '未命名條目',
      content: editing.content.trim(),
      mode: editing.mode,
      keywords,
      enabled: editing.enabled,
      scope: editing.scope,
      characterIds: editing.scope === 'character' ? editing.characterIds : [],
      order: Number.isFinite(editing.order) ? editing.order : 10,
    });
    setEditing(null);
    setNotice({ ok: true, text: '已儲存世界書條目' });
  };

  const handleImportJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    try {
      const parsed = parseLorebookJson(await file.text(), { scope: 'global' });
      await importLorebookEntries(parsed);
      setNotice({ ok: true, text: `已成功匯入 ${parsed.length} 筆世界書條目（支援 SillyTavern 格式）` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : '匯入世界書失敗' });
    }
  };

  const handleExportJson = () => {
    const json = exportLorebookToJson(lorebooks);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'LiteTavern-lorebook.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ModalDialog open={open} title="世界書管理（Lorebook）" onClose={onClose} maxWidthClass="max-w-[820px]">
      <div className="space-y-4">
        {/* 頂部篩選與匯入匯出列 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="世界書範圍篩選"
            className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1"
          >
            {(
              [
                ['all', `全部 (${lorebooks.length})`],
                ['global', '全域'],
                [
                  'current_character',
                  activeGroupChat
                    ? '當前群組可用'
                    : activeChar
                      ? `${activeChar.name} 可用`
                      : '當前角色',
                ],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={filter === id}
                onClick={() => setFilter(id)}
                className={`tavern-transition rounded-md px-3 py-1.5 text-sm ${
                  filter === id
                    ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportJson(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>匯入 JSON</span>
            </button>
            <button
              type="button"
              disabled={lorebooks.length === 0}
              onClick={handleExportJson}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>匯出 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => openEditorFor()}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>新增條目</span>
            </button>
          </div>
        </div>

        {/* 關鍵字掃描則數設定 */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-3.5 py-2 text-[13px] text-[var(--text-secondary)]">
          <span>
            常駐型條目注入「區域 1 靜態前綴」（不破壞快取）；關鍵字觸發型注入「區域 2 動態脈絡」，皆支援 {'{{char}}'} / {'{{user}}'}。
          </span>
          <label className="inline-flex shrink-0 items-center gap-1.5 text-[var(--text-primary)]">
            <span>關鍵字掃描最近</span>
            <input
              type="number"
              min={1}
              max={20}
              value={settings.lorebookTriggerWindow}
              onChange={(e) =>
                void updateSettings({
                  lorebookTriggerWindow: Math.min(20, Math.max(1, Number(e.target.value) || 4)),
                })
              }
              className="tabular-nums w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-0.5 text-center text-sm outline-none focus:border-[var(--accent)]"
            />
            <span>則訊息</span>
          </label>
        </div>

        {notice && (
          <div
            className={`rounded-lg border px-3 py-2 text-sm ${
              notice.ok
                ? 'border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]'
                : 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* 編輯表單 */}
        {editing && (
          <form
            onSubmit={(e) => void handleSave(e)}
            className="space-y-3 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-canvas)] p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {editing.id ? '編輯世界書條目' : '新增世界書條目'}
              </h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={editing.enabled}
                  onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })}
                  className="h-4 w-4 rounded"
                />
                <span>啟用此條目</span>
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor="lore-title" className="mb-1 block text-xs text-[var(--text-secondary)]">
                  條目標題
                </label>
                <input
                  id="lore-title"
                  type="text"
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  placeholder="例如：琥珀酒館背景設定"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label htmlFor="lore-order" className="mb-1 block text-xs text-[var(--text-secondary)]">
                  注入排序權重（小優先）
                </label>
                <input
                  id="lore-order"
                  type="number"
                  value={editing.order}
                  onChange={(e) => setEditing({ ...editing, order: Number(e.target.value) || 0 })}
                  className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="lore-mode" className="mb-1 block text-xs text-[var(--text-secondary)]">
                  注入模式
                </label>
                <select
                  id="lore-mode"
                  value={editing.mode}
                  onChange={(e) =>
                    setEditing({ ...editing, mode: e.target.value as 'constant' | 'keyword' })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                >
                  <option value="constant">常駐型（區域 1 靜態前綴）</option>
                  <option value="keyword">關鍵字觸發型（區域 2 動態脈絡）</option>
                </select>
              </div>
              <div>
                <label htmlFor="lore-scope" className="mb-1 block text-xs text-[var(--text-secondary)]">
                  套用範圍
                </label>
                <select
                  id="lore-scope"
                  value={editing.scope}
                  onChange={(e) =>
                    setEditing({ ...editing, scope: e.target.value as 'global' | 'character' })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                >
                  <option value="global">全域（所有角色皆生效）</option>
                  <option value="character">僅綁定指定角色</option>
                </select>
              </div>
            </div>

            {editing.mode === 'keyword' && (
              <div>
                <label htmlFor="lore-keywords" className="mb-1 block text-xs text-[var(--text-secondary)]">
                  觸發關鍵字（以逗號分隔，不分大小寫子字串比對）
                </label>
                <input
                  id="lore-keywords"
                  type="text"
                  value={editing.keywordsText}
                  onChange={(e) => setEditing({ ...editing, keywordsText: e.target.value })}
                  placeholder="例如：北境、霜月城、古老懷錶"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
            )}

            {editing.scope === 'character' && (
              <div>
                <span className="mb-1.5 block text-xs text-[var(--text-secondary)]">
                  勾選綁定角色
                </span>
                <div className="flex flex-wrap gap-2">
                  {characters.map((c) => {
                    const checked = editing.characterIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextIds = e.target.checked
                              ? [...editing.characterIds, c.id]
                              : editing.characterIds.filter((id) => id !== c.id);
                            setEditing({ ...editing, characterIds: nextIds });
                          }}
                          className="h-3.5 w-3.5 rounded"
                        />
                        <span>{c.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="lore-content" className="mb-1 block text-xs text-[var(--text-secondary)]">
                條目內容（支援 {'{{char}}'} 與 {'{{user}}'}）
              </label>
              <textarea
                id="lore-content"
                rows={4}
                required
                value={editing.content}
                onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                placeholder="輸入世界觀規則、地點設定或背景知識…"
                className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="tavern-transition rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="tavern-transition rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                儲存條目
              </button>
            </div>
          </form>
        )}

        {/* 世界書條目列表 */}
        {filteredEntries.length === 0 ? (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 px-5 py-8 text-center">
            <BookOpen className="mx-auto mb-2 h-6 w-6 text-[var(--text-secondary)]" aria-hidden="true" />
            <p className="text-sm text-[var(--text-secondary)]">
              尚未建立符合條件的世界書條目，可點擊「新增條目」或匯入 SillyTavern JSON。
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredEntries.map((entry) => {
              const isHit = triggeredIds.has(entry.id);
              const boundNames =
                entry.scope === 'character'
                  ? entry.characterIds
                      .map((id) => characters.find((c) => c.id === id)?.name)
                      .filter(Boolean)
                      .join('、') || '未指定角色'
                  : '全域';

              return (
                <div
                  key={entry.id}
                  className={`rounded-lg border p-3.5 ${
                    isHit
                      ? 'border-[var(--accent)]/60 bg-[var(--accent)]/8'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={entry.enabled}
                            onChange={(e) => void toggleLorebookEntry(entry.id, e.target.checked)}
                            aria-label={`啟用 ${entry.title}`}
                            className="h-4 w-4 rounded"
                          />
                          <span className="font-medium text-[var(--text-primary)]">{entry.title}</span>
                        </label>
                        <span className="text-xs text-[var(--accent)]">
                          {entry.mode === 'constant' ? '常駐 · 區域 1' : '關鍵字 · 區域 2'}
                        </span>
                        <span className="tabular-nums text-xs text-[var(--text-secondary)]">
                          排序 {entry.order} · {boundNames}
                        </span>
                        {isHit && (
                          <span className="text-xs font-medium text-[var(--success)]">
                            本輪已觸發
                          </span>
                        )}
                      </div>

                      {entry.mode === 'keyword' && entry.keywords.length > 0 && (
                        <div className="mt-1 text-xs text-[var(--text-secondary)]">
                          關鍵字：{entry.keywords.join('、')}
                        </div>
                      )}

                      <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap text-[13px] text-[var(--text-secondary)]">
                        {entry.content}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditorFor(entry)}
                        aria-label={`編輯 ${entry.title}`}
                        className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`確定要刪除世界書條目「${entry.title}」嗎？`)) {
                            void deleteLorebookEntry(entry.id);
                          }
                        }}
                        aria-label={`刪除 ${entry.title}`}
                        className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
