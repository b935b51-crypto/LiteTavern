import { Check, Copy } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  getActiveGroupMembers,
  GROUP_MEMBER_ROLE_LABELS,
  GROUP_PRESET_MODE_LABELS,
  isGroupChat,
  pickNextGroupSpeakers,
} from '../services/groupChatService';
import { getActiveMessageText } from '../services/promptBuilder';
import { buildClaudeMessagesFromPrompt } from '../services/providers';
import { useTavernStore } from '../store/useTavernStore';
import type { ArchiveTriggerSource, ProviderType } from '../types';
import { ModalDialog } from './ModalDialog';

const ARCHIVE_SOURCE_LABELS: Record<ArchiveTriggerSource, string> = {
  pinned: '📌 釘選',
  keyword: '🔑 關鍵字',
  semantic: '🧠 語意喚起',
};

const INSPECTOR_PROVIDER_LABELS: Record<ProviderType, string> = {
  gemini: 'Gemini API（Google 格式）',
  vertex: 'Vertex AI（Google 格式）',
  openai: 'OpenAI（OpenAI 格式）',
  claude: 'Claude（Anthropic Messages 格式）',
  grok: 'Grok / xAI（OpenAI 相容格式）',
  local: '本地 LLM（OpenAI 相容格式）',
};

interface PromptInspectorModalProps {
  open: boolean;
  onClose: () => void;
}

type InspectView = 'sections' | 'google' | 'openai' | 'claude';

export function PromptInspectorModal({ open, onClose }: PromptInspectorModalProps) {
  const getCurrentBuiltPrompt = useTavernStore((s) => s.getCurrentBuiltPrompt);
  const getActiveMemorySnapshot = useTavernStore((s) => s.getActiveMemorySnapshot);
  const activeProvider = useTavernStore((s) => s.settings.activeProvider);
  const activeChatId = useTavernStore((s) => s.activeChatId);
  const chats = useTavernStore((s) => s.chats);
  const characters = useTavernStore((s) => s.characters);
  const messages = useTavernStore((s) => s.messages);
  const lastTriggeredArchiveSources = useTavernStore((s) => s.lastTriggeredArchiveSources);
  const lastSemanticFallbackReason = useTavernStore((s) => s.lastSemanticFallbackReason);
  const [view, setView] = useState<InspectView>('sections');
  const [copied, setCopied] = useState(false);

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeGroupChat = isGroupChat(activeChat) ? activeChat : null;

  const groupPreviewLabel = useMemo(() => {
    if (!activeGroupChat) return null;
    const cfg = activeGroupChat.groupConfig;
    const modeTitle = GROUP_PRESET_MODE_LABELS[cfg.presetMode];
    if (cfg.ensembleMode) {
      return `群組劇場（${modeTitle}）· 本回合模式：同台合演`;
    }
    const latestUser = [...messages].reverse().find((m) => m.role === 'user');
    const previewSpeaker =
      pickNextGroupSpeakers({
        config: cfg,
        characters,
        messages,
        latestUserText: latestUser ? getActiveMessageText(latestUser) : '',
        replyModeOverride: 'single_auto',
      })[0] ?? getActiveGroupMembers(cfg, characters)[0]?.character;
    const speakerRole = previewSpeaker
      ? cfg.members.find((m) => m.characterId === previewSpeaker.id)?.castRole
      : undefined;
    return `群組劇場（${modeTitle}）· 本回合模式：獨立氣泡${
      previewSpeaker
        ? `（預覽目標：${previewSpeaker.name}${speakerRole ? `【${GROUP_MEMBER_ROLE_LABELS[speakerRole]}】` : ''}）`
        : ''
    }`;
  }, [activeGroupChat, characters, messages]);

  const built = useMemo(
    () => (open ? getCurrentBuiltPrompt() : null),
    [open, getCurrentBuiltPrompt, activeChatId, chats, characters, messages],
  );
  const triggeredArchiveSummary = useMemo(() => {
    if (!open) return [];
    const entries = Object.entries(lastTriggeredArchiveSources);
    if (entries.length === 0) return [];
    const snap = getActiveMemorySnapshot();
    const titleById = new Map((snap?.state.archive ?? []).map((e) => [e.id, e.title.trim() || e.id]));
    return entries.map(([id, source]) => ({
      id,
      title: titleById.get(id) ?? id,
      source,
    }));
  }, [open, lastTriggeredArchiveSources, getActiveMemorySnapshot]);

  const jsonPreview = useMemo(() => {
    if (!built) return '';
    if (view === 'google') return JSON.stringify(built.google, null, 2);
    if (view === 'openai') return JSON.stringify(built.openai, null, 2);
    if (view === 'claude') return JSON.stringify(buildClaudeMessagesFromPrompt(built), null, 2);
    return JSON.stringify(built.sections, null, 2);
  }, [built, view]);

  const handleCopy = async () => {
    if (!jsonPreview) return;
    await navigator.clipboard.writeText(jsonPreview).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <ModalDialog open={open} title="檢視最終組裝 Prompt" onClose={onClose} maxWidthClass="max-w-[840px]">
      {!built ? (
        <p className="text-sm text-[var(--text-secondary)]">目前沒有可檢視的對話內容。</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Prompt 檢視模式"
              className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1"
            >
              {(
                [
                  ['sections', '4 區塊管線'],
                  ['google', 'Gemini / Vertex'],
                  ['openai', 'OpenAI / Grok / 本地'],
                  ['claude', 'Claude'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={view === id}
                  onClick={() => setView(id)}
                  className={`tavern-transition rounded-md px-3 py-1.5 text-sm ${
                    view === id
                      ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="tavern-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-[var(--success)]" />
                  <span>已複製</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>複製 JSON</span>
                </>
              )}
            </button>
          </div>

          <p className="text-[13px] text-[var(--text-secondary)]">
            當前啟用引擎：{INSPECTOR_PROVIDER_LABELS[activeProvider]}，已完成 {'{{char}}'} 與 {'{{user}}'} 巨集替換。
          </p>

          {groupPreviewLabel && (
            <div className="rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-3 py-2 text-xs text-[var(--text-primary)]">
              {groupPreviewLabel}
            </div>
          )}

          {view === 'sections' ? (
            <div className="space-y-4">
              <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <h2 className="mb-2 text-sm font-semibold text-[var(--accent)]">
                  區塊一：靜態前綴區（Main Prompt + 角色卡 + 使用者人設 + 常駐世界書）
                </h2>
                <pre className="tavern-scroll max-h-60 overflow-auto whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-primary)]">
                  {built.sections.staticPrefix || '（空白）'}
                </pre>
              </section>

              <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <h2 className="mb-1.5 text-sm font-semibold text-[var(--accent)]">
                  區塊二：動態脈絡區（觸發世界書 + 三層動態記憶與關鍵事實卡）
                </h2>
                {(triggeredArchiveSummary.length > 0 || lastSemanticFallbackReason) && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
                    {triggeredArchiveSummary.map((item) => (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-0.5 text-[var(--text-secondary)]"
                      >
                        <span>{ARCHIVE_SOURCE_LABELS[item.source]}</span>
                        <span className="text-[var(--text-primary)]">{item.title}</span>
                      </span>
                    ))}
                    {lastSemanticFallbackReason && (
                      <span className="text-[var(--text-secondary)]">
                        （上次語意挑卡降級：{lastSemanticFallbackReason}）
                      </span>
                    )}
                  </div>
                )}
                {built.sections.dynamicContext ? (
                  <pre className="tavern-scroll max-h-60 overflow-auto whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-primary)]">
                    {built.sections.dynamicContext}
                  </pre>
                ) : (
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    （目前無生效的動態記憶，或本對話已停用動態記憶，不注入任何多餘字元）
                  </p>
                )}
              </section>

              <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <h2 className="tabular-nums mb-2 text-sm font-semibold text-[var(--accent)]">
                  區塊三：短期對話區（共 {built.sections.history.length} 則訊息）
                </h2>
                <div className="tavern-scroll max-h-64 space-y-2 overflow-auto text-[13px]">
                  {built.sections.history.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5"
                    >
                      <div className="mb-1 font-medium text-[var(--text-secondary)]">
                        {item.role === 'user' ? 'USER' : 'ASSISTANT'}
                      </div>
                      <div className="whitespace-pre-wrap text-[var(--text-primary)]">
                        {item.content}
                      </div>
                    </div>
                  ))}
                  {built.sections.history.length === 0 && (
                    <p className="text-[var(--text-secondary)]">（尚無歷史訊息）</p>
                  )}
                </div>
              </section>

              <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <h2 className="mb-2 text-sm font-semibold text-[var(--accent)]">
                  區塊四：尾端高權重區（Post-History Instructions）
                </h2>
                <pre className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-primary)]">
                  {built.sections.postHistoryInstructions || '（未設定）'}
                </pre>
              </section>
            </div>
          ) : (
            <pre className="tavern-scroll max-h-[62dvh] overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
              {jsonPreview}
            </pre>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
