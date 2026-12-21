import {
  ArrowDown,
  ArrowUp,
  Check,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import {
  applyPresetRolesToMembers,
  GROUP_MEMBER_ROLE_LABELS,
  GROUP_REPLY_MODE_LABELS,
  isGroupChat,
  sortGroupMembers,
} from '../services/groupChatService';
import { useTavernStore } from '../store/useTavernStore';
import type {
  Chat,
  GroupMemberConfig,
  GroupMemberRole,
  GroupPresetMode,
  GroupReplyMode,
} from '../types';
import { ModalDialog } from './ModalDialog';

interface GroupChatModalProps {
  open: boolean;
  editingChat: Chat | null;
  onClose: () => void;
}

const PRESET_TEMPLATES: ReadonlyArray<{
  id: GroupPresetMode;
  label: string;
  desc: string;
}> = [
  { id: 'lead_and_secondary', label: '女主 ＋ 女二', desc: '主次分明，女二助攻或吃醋不搶戲' },
  { id: 'dual_leads', label: '雙女主', desc: '兩位核心女主平等互動、彼此拉扯' },
  { id: 'custom', label: '自訂（2–4人）', desc: '自由配置女主、女二與配角比例' },
];

const REPLY_MODES: ReadonlyArray<{
  id: GroupReplyMode;
  label: string;
  desc: string;
}> = [
  { id: 'single_auto', label: GROUP_REPLY_MODE_LABELS.single_auto, desc: '依點名或輪替由 1 位回覆' },
  { id: 'dual_relay', label: GROUP_REPLY_MODE_LABELS.dual_relay, desc: '連續由 2 位角色接力互動' },
  { id: 'manual', label: GROUP_REPLY_MODE_LABELS.manual, desc: '送出後手動點選角色接話' },
];

export function GroupChatModal({ open, editingChat, onClose }: GroupChatModalProps) {
  const { characters, createGroupChat, updateGroupChatConfig } = useTavernStore();

  const [title, setTitle] = useState('');
  const [presetMode, setPresetMode] = useState<GroupPresetMode>('lead_and_secondary');
  const [members, setMembers] = useState<GroupMemberConfig[]>([]);
  const [relationshipNote, setRelationshipNote] = useState('');
  const [openingMessage, setOpeningMessage] = useState('');
  const [replyMode, setReplyMode] = useState<GroupReplyMode>('single_auto');
  const [ensembleMode, setEnsembleMode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEdit = Boolean(editingChat && isGroupChat(editingChat));

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingChat && isGroupChat(editingChat)) {
      const cfg = editingChat.groupConfig;
      setTitle(editingChat.title);
      setPresetMode(cfg.presetMode);
      setMembers(sortGroupMembers(cfg.members).map((m, idx) => ({ ...m, order: idx })));
      setRelationshipNote(cfg.relationshipNote);
      setOpeningMessage('');
      setReplyMode(cfg.replyMode);
      setEnsembleMode(cfg.ensembleMode);
    } else {
      const initialMembers: GroupMemberConfig[] = characters.slice(0, 2).map((c, idx) => ({
        characterId: c.id,
        castRole: idx === 0 ? 'lead' : 'secondary',
        order: idx,
      }));
      setTitle(
        initialMembers.length >= 2
          ? `${characters[0].name} × ${characters[1].name}`
          : '',
      );
      setPresetMode('lead_and_secondary');
      setMembers(initialMembers);
      setRelationshipNote('');
      setOpeningMessage('');
      setReplyMode('single_auto');
      setEnsembleMode(false);
    }
  }, [open, editingChat, characters]);

  const handleSelectPreset = (nextPreset: GroupPresetMode) => {
    setPresetMode(nextPreset);
    setMembers((prev) => applyPresetRolesToMembers(prev, nextPreset));
  };

  const handleToggleCharacter = (characterId: string) => {
    setError(null);
    setMembers((prev) => {
      const exists = prev.some((m) => m.characterId === characterId);
      if (exists) {
        return prev
          .filter((m) => m.characterId !== characterId)
          .map((m, idx) => ({ ...m, order: idx }));
      }
      if (prev.length >= 4) {
        setError('每個群組最多可選擇 4 位角色');
        return prev;
      }
      const nextIndex = prev.length;
      let defaultRole: GroupMemberRole = 'support';
      if (presetMode === 'lead_and_secondary') {
        defaultRole = nextIndex === 0 ? 'lead' : nextIndex === 1 ? 'secondary' : 'support';
      } else if (presetMode === 'dual_leads') {
        defaultRole = nextIndex < 2 ? 'lead' : 'support';
      } else {
        defaultRole = nextIndex === 0 ? 'lead' : nextIndex === 1 ? 'secondary' : 'support';
      }
      return [...prev, { characterId, castRole: defaultRole, order: nextIndex }];
    });
  };

  const handleMoveMember = (index: number, delta: -1 | 1) => {
    setMembers((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next.map((m, idx) => ({ ...m, order: idx }));
    });
  };

  const handleRoleChange = (characterId: string, castRole: GroupMemberRole) => {
    setMembers((prev) =>
      prev.map((m) => (m.characterId === characterId ? { ...m, castRole } : m)),
    );
  };

  const handleToggleMute = (characterId: string) => {
    setMembers((prev) =>
      prev.map((m) =>
        m.characterId === characterId ? { ...m, muted: !m.muted || undefined } : m,
      ),
    );
  };

  const handleRemoveMember = (characterId: string) => {
    setMembers((prev) =>
      prev
        .filter((m) => m.characterId !== characterId)
        .map((m, idx) => ({ ...m, order: idx })),
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (members.length < 2) {
      setError('群組至少需要選擇 2 位角色卡');
      return;
    }
    if (members.length > 4) {
      setError('每個群組最多支援 4 位角色');
      return;
    }

    const fallbackTitle = members
      .slice(0, 2)
      .map((m) => characters.find((c) => c.id === m.characterId)?.name ?? '角色')
      .join(' × ');
    const finalTitle = title.trim() || fallbackTitle || '未命名群組劇場';

    if (editingChat && isGroupChat(editingChat)) {
      await updateGroupChatConfig(editingChat.id, {
        title: finalTitle,
        groupConfig: {
          members: members.map((m, idx) => ({ ...m, order: idx })),
          presetMode,
          relationshipNote: relationshipNote.trim(),
          replyMode,
          ensembleMode,
        },
      });
    } else {
      await createGroupChat({
        title: finalTitle,
        members: members.map((m, idx) => ({ ...m, order: idx })),
        presetMode,
        relationshipNote: relationshipNote.trim(),
        replyMode,
        ensembleMode,
        openingMessage: openingMessage.trim() || undefined,
      });
    }
    onClose();
  };

  const selectedIdSet = new Set(members.map((m) => m.characterId));

  return (
    <ModalDialog
      open={open}
      title={isEdit ? '編輯群組劇場設定' : '建立群組劇場'}
      onClose={onClose}
      maxWidthClass="max-w-[780px]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-sm text-[var(--danger)]"
          >
            {error}
          </div>
        )}

        {/* 群組名稱 */}
        <div>
          <label
            htmlFor="group-chat-title"
            className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
          >
            群組名稱
          </label>
          <input
            id="group-chat-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：琥珀酒館雙人夜談"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        {/* 快速陣容範本 */}
        <div>
          <span className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
            快速定位範本
          </span>
          <div className="grid gap-2 sm:grid-cols-3">
            {PRESET_TEMPLATES.map((tpl) => {
              const active = presetMode === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectPreset(tpl.id)}
                  className={`tavern-transition rounded-lg border px-3 py-2.5 text-left ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>{tpl.label}</span>
                    {active && <Check className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {tpl.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 從既有角色卡挑選 2–4 位 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-[var(--text-primary)]">
              挑選成員角色卡（2–4 位）
            </span>
            <span className="tabular-nums text-xs text-[var(--text-secondary)]">
              已選 {members.length} / 4 位
            </span>
          </div>

          {characters.length < 2 ? (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3 text-sm text-[var(--text-secondary)]">
              目前角色卡不足 2 位，請先於左側欄新增或匯入至少 2 位角色卡後再建立群組。
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {characters.map((char) => {
                const selected = selectedIdSet.has(char.id);
                return (
                  <button
                    key={char.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleToggleCharacter(char.id)}
                    className={`tavern-transition inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {char.avatar ? (
                      <img
                        src={char.avatar}
                        alt={char.name}
                        className="h-6 w-6 rounded-full object-cover"
                      />
                    ) : (
                      <span className="font-serif-tavern flex h-6 w-6 items-center justify-center rounded-full bg-[var(--bg-surface)] text-xs font-semibold text-[var(--accent)]">
                        {char.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="max-w-[140px] truncate">{char.name}</span>
                    {selected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}

          {/* 已選成員定位與排序清單 */}
          {members.length > 0 && (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                已選陣容排序與定位（上方角色在靜態前綴與預設主導中較優先）
              </div>
              {members.map((member, index) => {
                const char = characters.find((c) => c.id === member.characterId);
                const name = char?.name ?? '已刪除角色';
                return (
                  <div
                    key={member.characterId}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${
                      member.muted
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/40 opacity-65'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="tabular-nums text-xs text-[var(--text-secondary)]">
                        #{index + 1}
                      </span>
                      {char?.avatar ? (
                        <img
                          src={char.avatar}
                          alt={name}
                          className="h-7 w-7 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="font-serif-tavern flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-xs font-semibold text-[var(--accent)]">
                          {name.slice(0, 1)}
                        </span>
                      )}
                      <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {name}
                      </span>
                      {member.muted && (
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          暫離場
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`${name} 的群組定位`}
                        value={member.castRole}
                        onChange={(e) =>
                          handleRoleChange(member.characterId, e.target.value as GroupMemberRole)
                        }
                        className="h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      >
                        <option value="lead">{GROUP_MEMBER_ROLE_LABELS.lead}</option>
                        <option value="secondary">{GROUP_MEMBER_ROLE_LABELS.secondary}</option>
                        <option value="support">{GROUP_MEMBER_ROLE_LABELS.support}</option>
                      </select>

                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => handleMoveMember(index, -1)}
                        title="上移排序"
                        aria-label={`上移 ${name}`}
                        className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={index === members.length - 1}
                        onClick={() => handleMoveMember(index, 1)}
                        title="下移排序"
                        aria-label={`下移 ${name}`}
                        className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleMute(member.characterId)}
                        title={member.muted ? '恢復在場' : '設為暫離場（靜音）'}
                        aria-label={member.muted ? `恢復 ${name} 在場` : `暫離場 ${name}`}
                        className={`tavern-transition rounded p-1.5 ${
                          member.muted
                            ? 'text-[var(--danger)] hover:bg-[var(--danger)]/15'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {member.muted ? (
                          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(member.characterId)}
                        title="移出群組"
                        aria-label={`移出 ${name}`}
                        className="tavern-transition rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 回覆節奏與同台合演 */}
        <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5">
          <div>
            <span className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
              回覆節奏（對話內隨時可一鍵切換）
            </span>
            <div className="grid gap-2 sm:grid-cols-3">
              {REPLY_MODES.map((mode) => {
                const active = replyMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setReplyMode(mode.id)}
                    className={`tavern-transition rounded-lg border px-3 py-2 text-left ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="text-sm font-medium">{mode.label}</div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">{mode.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2.5">
            <input
              type="checkbox"
              checked={ensembleMode}
              onChange={(e) => setEnsembleMode(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded"
            />
            <div className="min-w-0 text-sm">
              <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>初始開啟「同台合演」模式</span>
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                開啟時改由單一氣泡描寫全體未離場角色自然互動；關閉時採各角色獨立氣泡防搶話。
              </p>
            </div>
          </label>
        </div>

        {/* 關係備註 */}
        <div>
          <label
            htmlFor="group-relationship-note"
            className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
          >
            群組初始關係與互動基調（選填）
          </label>
          <textarea
            id="group-relationship-note"
            rows={2}
            value={relationshipNote}
            onChange={(e) => setRelationshipNote(e.target.value)}
            placeholder="例如：兩人原本是多年摯友，但都對 {{user}} 抱有微妙好感，表面互損實則互相照應…"
            className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        {/* 自訂群組開場白（僅建立時顯示） */}
        {!isEdit && (
          <div>
            <label
              htmlFor="group-opening-message"
              className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
            >
              自訂群組開場白（選填）
            </label>
            <textarea
              id="group-opening-message"
              rows={3}
              value={openingMessage}
              onChange={(e) => setOpeningMessage(e.target.value)}
              placeholder="可留空直接開始對話，或寫一段群組開場情境（支援 {{user}} 巨集）…"
              className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="tavern-transition rounded-lg border border-[var(--border-subtle)] px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={members.length < 2}
            className="tavern-transition inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            <span>{isEdit ? '儲存群組設定' : '建立並進入群組'}</span>
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
