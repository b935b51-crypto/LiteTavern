import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ACTION_TEXT_COLOR,
  DEFAULT_CLAUDE_BASE_URL,
  DEFAULT_CLAUDE_MODELS,
  DEFAULT_EMPHASIS_TEXT_COLOR,
  DEFAULT_GEMINI_MODELS,
  DEFAULT_GROK_BASE_URL,
  DEFAULT_GROK_MODELS,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODELS,
  DEFAULT_PRESET_ID,
  DEFAULT_READING_CONTENT_MAX_WIDTH,
  DEFAULT_READING_FONT_FAMILY,
  DEFAULT_READING_FONT_SIZE,
  DEFAULT_READING_LINE_HEIGHT,
  DEFAULT_READING_PARAGRAPH_SPACING,
  DEFAULT_READING_THEME,
  READING_STYLE_LIMITS,
  ROLEPLAY_FORMAT_RULE_SNIPPET,
} from '../db';
import {
  READING_FONT_OPTIONS,
  READING_FONT_STACKS,
  READING_THEMES,
} from '../services/readingStyle';
import {
  type BackupSummary,
  exportDatabaseBackup,
  importDatabaseBackup,
  type LiteTavernBackupPayload,
  makeBackupFilename,
  parseBackupJson,
  saveBackupFile,
} from '../services/backupService';
import {
  DEFAULT_MEMORY_ARCHIVE_GUARDRAIL,
  DEFAULT_MEMORY_RESOLVED_GUARDRAIL,
} from '../services/memoryService';
import { DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT } from '../services/memoryUpdater';
import {
  buildVertexEndpoint,
  fetchClaudeModels,
  fetchGeminiModels,
  fetchGrokModels,
  fetchLocalModels,
  fetchOpenAIModels,
  fetchVertexModels,
  getDefaultVertexModelOptions,
  isClaudeSamplingRestrictedModel,
  isGemini25Model,
  isGemini3Or4Model,
  isMinimalThinkingUnsupportedModel,
  isOpenAIReasoningModel,
  testProviderConnection,
} from '../services/providers';
import { isAndroidNative } from '../services/transport';
import { useTavernStore } from '../store/useTavernStore';
import type {
  ClaudeThinkingMode,
  GoogleSafetyMode,
  GoogleThinkingLevel,
  GoogleThinkingMode,
  GrokReasoningEffort,
  LocalReasoningEffort,
  ModelOption,
  OpenAIReasoningEffort,
  Preset,
  ProviderType,
  UserPersona,
} from '../types';
import { ModalDialog } from './ModalDialog';
import { RoleplayMarkdown } from './RoleplayMarkdown';

export type SettingsTab = 'provider' | 'preset' | 'persona' | 'memory' | 'backup';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  focusMemoryPrompts?: boolean;
  onClose: () => void;
}

const THINKING_LEVEL_OPTIONS: Array<{ value: GoogleThinkingLevel; label: string }> = [
  { value: 'minimal', label: 'minimal（最低）' },
  { value: 'low', label: 'low（輕量）' },
  { value: 'medium', label: 'medium（平衡）' },
  { value: 'high', label: 'high（深度）' },
  { value: 'xhigh', label: 'xhigh（最高）' },
];

const BUDGET_QUICK_VALUES: Array<{ value: number; label: string }> = [
  { value: 0, label: '0 關閉' },
  { value: -1, label: '-1 動態' },
  { value: 1024, label: '1024' },
  { value: 4096, label: '4096' },
  { value: 8192, label: '8192' },
  { value: 16384, label: '16384' },
];

const LOCAL_REASONING_OPTIONS: Array<{ value: LocalReasoningEffort; label: string }> = [
  { value: 'default', label: '模型預設（不傳送 reasoning_effort）' },
  { value: 'none', label: 'none（關閉推理）' },
  { value: 'minimal', label: 'minimal（極簡）' },
  { value: 'low', label: 'low（輕量）' },
  { value: 'medium', label: 'medium（平衡）' },
  { value: 'high', label: 'high（深度）' },
];

const OPENAI_REASONING_OPTIONS: Array<{ value: OpenAIReasoningEffort; label: string }> = [
  { value: 'default', label: '模型預設（省略 reasoning_effort）' },
  { value: 'none', label: 'none（關閉推理）' },
  { value: 'low', label: 'low（輕量）' },
  { value: 'medium', label: 'medium（平衡）' },
  { value: 'high', label: 'high（深度）' },
  { value: 'xhigh', label: 'xhigh（極深）' },
  { value: 'max', label: 'max（最高）' },
];

const GROK_REASONING_OPTIONS: Array<{ value: GrokReasoningEffort; label: string }> = [
  { value: 'default', label: '模型預設（省略 reasoning_effort）' },
  { value: 'none', label: 'none（關閉推理）' },
  { value: 'low', label: 'low（輕量）' },
  { value: 'medium', label: 'medium（平衡）' },
  { value: 'high', label: 'high（深度）' },
];

const CLAUDE_BUDGET_QUICK_VALUES = [2048, 4096, 8192, 16384] as const;

interface GoogleThinkingSectionProps {
  idPrefix: string;
  model: string;
  thinkingMode: GoogleThinkingMode;
  thinkingLevel: GoogleThinkingLevel;
  thinkingBudget: number | null;
  includeThoughts: boolean;
  onChange: (patch: {
    thinkingMode?: GoogleThinkingMode;
    thinkingLevel?: GoogleThinkingLevel;
    thinkingBudget?: number | null;
    includeThoughts?: boolean;
  }) => void;
}

function GoogleThinkingSection({
  idPrefix,
  model,
  thinkingMode,
  thinkingLevel,
  thinkingBudget,
  includeThoughts,
  onChange,
}: GoogleThinkingSectionProps) {
  const is25 = isGemini25Model(model);
  const is34 = isGemini3Or4Model(model);
  const minimalUnsupported = isMinimalThinkingUnsupportedModel(model);

  return (
    <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-[var(--text-primary)]">
          思考強度設定（Thinking Config）
        </span>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={includeThoughts}
            onChange={(e) => onChange({ includeThoughts: e.target.checked })}
            className="h-4 w-4 rounded"
          />
          <span>顯示思考過程（折疊顯示）</span>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`${idPrefix}-thinking-mode`}
            className="mb-1 block text-[13px] text-[var(--text-secondary)]"
          >
            思考模式
          </label>
          <select
            id={`${idPrefix}-thinking-mode`}
            value={thinkingMode}
            onChange={(e) => onChange({ thinkingMode: e.target.value as GoogleThinkingMode })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            <option value="default">模型預設（完全省略 thinkingConfig）</option>
            <option value="auto">自動依模型版本適配（推薦）</option>
            <option value="level">等級制 thinkingLevel（Gemini 3 / 4）</option>
            <option value="budget">預算制 thinkingBudget（Gemini 2.5）</option>
          </select>
        </div>

        {(thinkingMode === 'level' || thinkingMode === 'auto') && (
          <div>
            <label
              htmlFor={`${idPrefix}-thinking-level`}
              className="mb-1 block text-[13px] text-[var(--text-secondary)]"
            >
              {thinkingMode === 'auto' ? '目標思考強度（自動映射）' : '思考等級（thinkingLevel）'}
            </label>
            <select
              id={`${idPrefix}-thinking-level`}
              value={thinkingLevel}
              onChange={(e) => onChange({ thinkingLevel: e.target.value as GoogleThinkingLevel })}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {THINKING_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {thinkingMode === 'budget' && (
          <div>
            <label
              htmlFor={`${idPrefix}-thinking-budget`}
              className="mb-1 block text-[13px] text-[var(--text-secondary)]"
            >
              思考預算 Tokens（thinkingBudget）
            </label>
            <input
              id={`${idPrefix}-thinking-budget`}
              type="number"
              min={-1}
              step={128}
              value={thinkingBudget ?? ''}
              onChange={(e) => {
                const raw = e.target.value.trim();
                onChange({ thinkingBudget: raw === '' ? null : Number(raw) });
              }}
              placeholder="0 關閉、-1 動態或正整數"
              className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        )}
      </div>

      {thinkingMode === 'budget' && (
        <div className="flex flex-wrap gap-1.5">
          {BUDGET_QUICK_VALUES.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => onChange({ thinkingBudget: item.value })}
              className={`tavern-transition tabular-nums rounded-md border px-2.5 py-1 text-xs ${
                thinkingBudget === item.value
                  ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {thinkingMode === 'level' && is25 && (
        <div className="flex items-start gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2 text-[13px] text-[var(--accent)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            目前模型為 Gemini 2.5 系列，建議改選「預算制（thinkingBudget）」或「自動依模型版本適配」，避免 API 因不支援 thinkingLevel 回傳 400。
          </span>
        </div>
      )}

      {(thinkingMode === 'level' || thinkingMode === 'auto') &&
        thinkingLevel === 'minimal' &&
        minimalUnsupported && (
          <div className="flex items-start gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2 text-[13px] text-[var(--accent)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              此模型最低支援 low，選擇 minimal 可能回傳 HTTP 400，建議改選 low 或以上等級。
            </span>
          </div>
        )}

      {thinkingMode === 'budget' && is34 && (
        <div className="flex items-start gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2 text-[13px] text-[var(--accent)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            目前模型為 Gemini 3 / 4 系列，建議改選「等級制（thinkingLevel）」或「自動依模型版本適配」。
          </span>
        </div>
      )}
    </div>
  );
}

interface MemoryPromptEditorFieldProps {
  id: string;
  label: string;
  hint: string;
  customValue: string | undefined;
  defaultValue: string;
  rows?: number;
  onChange: (nextCustomValue: string) => void;
}

function MemoryPromptEditorField({
  id,
  label,
  hint,
  customValue,
  defaultValue,
  rows = 4,
  onChange,
}: MemoryPromptEditorFieldProps) {
  const isCustom = Boolean(customValue && customValue.trim().length > 0);
  const effectiveValue = isCustom ? customValue! : defaultValue;
  const [localDraft, setLocalDraft] = useState(effectiveValue);

  useEffect(() => {
    setLocalDraft(effectiveValue);
  }, [effectiveValue]);

  const handleReset = () => {
    setLocalDraft(defaultValue);
    onChange('');
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label htmlFor={id} className="text-sm font-medium text-[var(--text-primary)]">
            {label}
          </label>
          <span
            className={`text-xs font-medium ${
              isCustom ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {isCustom ? '已自訂' : '系統預設'}
          </span>
        </div>
        <button
          type="button"
          disabled={!isCustom}
          onClick={handleReset}
          className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          <span>恢復預設</span>
        </button>
      </div>
      <p className="text-xs text-[var(--text-secondary)]">{hint}</p>
      <textarea
        id={id}
        rows={rows}
        value={localDraft}
        onChange={(e) => {
          const val = e.target.value;
          setLocalDraft(val);
          if (val.trim() === defaultValue.trim()) {
            onChange('');
          } else if (val.trim().length > 0) {
            onChange(val);
          }
        }}
        onBlur={() => {
          if (localDraft.trim().length === 0 || localDraft.trim() === defaultValue.trim()) {
            setLocalDraft(defaultValue);
            onChange('');
          }
        }}
        className="tavern-scroll w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
      />
    </div>
  );
}

export function SettingsModal({
  open,
  initialTab = 'provider',
  focusMemoryPrompts = false,
  onClose,
}: SettingsModalProps) {
  const {
    settings,
    presets,
    personas,
    updateSettings,
    resetAllSettingsAndPrompts,
    savePreset,
    deletePreset,
    savePersona,
    deletePersona,
    reloadAllFromDatabase,
  } = useTavernStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [showKey, setShowKey] = useState(false);

  // 連線測試與模型抓取狀態
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelStatus, setModelStatus] = useState<{ ok: boolean; message: string; fallback?: boolean } | null>(
    null,
  );
  const [modelSearch, setModelSearch] = useState('');

  // Preset 編輯狀態
  const [editingPresetId, setEditingPresetId] = useState(settings.activePresetId);
  const [presetDraft, setPresetDraft] = useState<Preset | null>(null);
  const [stopSeqText, setStopSeqText] = useState('');
  const [presetSavedNotice, setPresetSavedNotice] = useState(false);

  // Persona 編輯狀態
  const [editingPersonaId, setEditingPersonaId] = useState(settings.activePersonaId);
  const [personaDraft, setPersonaDraft] = useState<UserPersona | null>(null);
  const [personaSavedNotice, setPersonaSavedNotice] = useState(false);

  // 備份與匯入狀態
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [backupNotice, setBackupNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{
    payload: LiteTavernBackupPayload;
    summary: BackupSummary;
  } | null>(null);
  const [importMode, setImportMode] = useState<'merge' | 'overwrite'>('merge');
  const [backupBusy, setBackupBusy] = useState(false);

  // 一鍵初始化確認狀態（兩段式防呆）
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetClearApiKeys, setResetClearApiKeys] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const resetSectionRef = useRef<HTMLElement>(null);

  const hideLocalProvider = isAndroidNative();
  const memoryPromptsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setTestResult(null);
      setModelStatus(null);
      setModelSearch('');
      setConfirmResetOpen(false);
      setResetClearApiKeys(false);
      setResetNotice(null);
      setEditingPresetId(useTavernStore.getState().settings.activePresetId);
      setEditingPersonaId(useTavernStore.getState().settings.activePersonaId);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (open && activeTab === 'memory' && focusMemoryPrompts) {
      const timer = setTimeout(() => {
        memoryPromptsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [open, activeTab, focusMemoryPrompts]);

  useEffect(() => {
    const found = presets.find((p) => p.id === editingPresetId) ?? presets[0];
    if (found) {
      setPresetDraft({ ...found });
      setStopSeqText(found.stopSequences.join('\n'));
    }
  }, [editingPresetId, presets]);

  useEffect(() => {
    const found = personas.find((p) => p.id === editingPersonaId) ?? personas[0];
    if (found) {
      setPersonaDraft({ ...found });
    }
  }, [editingPersonaId, personas]);

  const vertexEndpointPreview = useMemo(
    () =>
      buildVertexEndpoint({
        projectId: settings.vertex.projectId,
        region: settings.vertex.region,
        model: settings.vertex.model || '{model}',
        stream: true,
      }),
    [settings.vertex.projectId, settings.vertex.region, settings.vertex.model],
  );

  // 當前引擎可選模型清單（優先使用本機快取，缺省時提供合理預設清單）
  const activeModelOptions: ModelOption[] = useMemo(() => {
    const mergeDefaults = (cached: ModelOption[], defaults: readonly string[]): ModelOption[] => {
      if (cached.length === 0) return defaults.map((id) => ({ id, displayName: id }));
      const merged = new Map<string, ModelOption>();
      for (const m of cached) merged.set(m.id, m);
      for (const id of defaults) {
        if (!merged.has(id)) merged.set(id, { id, displayName: id });
      }
      return Array.from(merged.values());
    };

    if (settings.activeProvider === 'gemini') {
      if (settings.gemini.cachedModels.length > 0) return settings.gemini.cachedModels;
      return DEFAULT_GEMINI_MODELS.map((id) => ({ id, displayName: id }));
    }
    if (settings.activeProvider === 'vertex') {
      const defaults = getDefaultVertexModelOptions(settings.vertex.customModels);
      if (settings.vertex.cachedModels.length === 0) return defaults;
      const merged = new Map<string, ModelOption>();
      for (const m of settings.vertex.cachedModels) merged.set(m.id, m);
      for (const m of defaults) {
        if (!merged.has(m.id)) merged.set(m.id, m);
      }
      return Array.from(merged.values());
    }
    if (settings.activeProvider === 'openai') {
      return mergeDefaults(settings.openai.cachedModels, DEFAULT_OPENAI_MODELS);
    }
    if (settings.activeProvider === 'claude') {
      return mergeDefaults(settings.claude.cachedModels, DEFAULT_CLAUDE_MODELS);
    }
    if (settings.activeProvider === 'grok') {
      return mergeDefaults(settings.grok.cachedModels, DEFAULT_GROK_MODELS);
    }
    return settings.local.cachedModels;
  }, [
    settings.activeProvider,
    settings.gemini.cachedModels,
    settings.vertex.cachedModels,
    settings.vertex.customModels,
    settings.openai.cachedModels,
    settings.claude.cachedModels,
    settings.grok.cachedModels,
    settings.local.cachedModels,
  ]);

  const filteredModelOptions = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return activeModelOptions;
    return activeModelOptions.filter(
      (m) => m.id.toLowerCase().includes(q) || (m.displayName ?? '').toLowerCase().includes(q),
    );
  }, [activeModelOptions, modelSearch]);

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelStatus(null);
    try {
      if (settings.activeProvider === 'gemini') {
        const res = await fetchGeminiModels(settings.gemini.apiKey);
        setModelStatus({ ok: res.ok, message: res.message });
        if (res.ok && res.models.length > 0) {
          await updateSettings({
            gemini: { ...settings.gemini, cachedModels: res.models },
          });
        }
      } else if (settings.activeProvider === 'vertex') {
        const res = await fetchVertexModels({
          apiKey: settings.vertex.apiKey,
          projectId: settings.vertex.projectId,
          region: settings.vertex.region,
          customModels: settings.vertex.customModels,
        });
        setModelStatus({ ok: res.ok, message: res.message, fallback: res.fallbackUsed });
        await updateSettings({
          vertex: { ...settings.vertex, cachedModels: res.models },
        });
      } else if (settings.activeProvider === 'openai') {
        const res = await fetchOpenAIModels(settings.openai.apiKey, settings.openai.baseUrl);
        setModelStatus({ ok: res.ok, message: res.message });
        if (res.ok && res.models.length > 0) {
          await updateSettings({
            openai: { ...settings.openai, cachedModels: res.models },
          });
        }
      } else if (settings.activeProvider === 'claude') {
        const res = await fetchClaudeModels(settings.claude.apiKey, settings.claude.baseUrl);
        setModelStatus({ ok: res.ok, message: res.message });
        if (res.ok && res.models.length > 0) {
          await updateSettings({
            claude: { ...settings.claude, cachedModels: res.models },
          });
        }
      } else if (settings.activeProvider === 'grok') {
        const res = await fetchGrokModels(settings.grok.apiKey, settings.grok.baseUrl);
        setModelStatus({ ok: res.ok, message: res.message });
        if (res.ok && res.models.length > 0) {
          await updateSettings({
            grok: { ...settings.grok, cachedModels: res.models },
          });
        }
      } else {
        const res = await fetchLocalModels(settings.local.baseUrl, settings.local.apiKey);
        setModelStatus({ ok: res.ok, message: res.message });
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
      setFetchingModels(false);
    }
  };

  const handleAddVertexCustomModel = async () => {
    const clean = settings.vertex.model.trim();
    if (!clean) return;
    if (settings.vertex.customModels.includes(clean)) return;
    await updateSettings({
      vertex: {
        ...settings.vertex,
        customModels: [clean, ...settings.vertex.customModels],
      },
    });
    setModelStatus({ ok: true, message: `已將「${clean}」加入 Vertex 常用模型清單。` });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testProviderConnection(settings.activeProvider, settings);
    setTestResult(res);
    setTesting(false);
  };

  const handleExportBackup = async () => {
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const payload = await exportDatabaseBackup();
      const jsonText = JSON.stringify(payload, null, 2);
      const msg = await saveBackupFile(jsonText, makeBackupFilename());
      setBackupNotice({ ok: true, text: msg });
    } catch (err) {
      setBackupNotice({
        ok: false,
        text: err instanceof Error ? err.message : '匯出備份失敗',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSelectBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupNotice(null);
    setPendingBackup(null);
    try {
      const parsed = parseBackupJson(await file.text());
      setPendingBackup({ payload: parsed.backup, summary: parsed.summary });
    } catch (err) {
      setBackupNotice({
        ok: false,
        text: err instanceof Error ? err.message : '讀取備份檔失敗',
      });
    }
  };

  const handleConfirmImportBackup = async () => {
    if (!pendingBackup) return;
    if (
      importMode === 'overwrite' &&
      !window.confirm(
        '確定要執行「完整覆蓋匯入」嗎？這將清空本機現有的角色、對話、記憶與世界書（本機 API Key 與引擎連線設定會保留不受影響）。',
      )
    ) {
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      await importDatabaseBackup(pendingBackup.payload, importMode);
      await reloadAllFromDatabase();
      setPendingBackup(null);
      setBackupNotice({
        ok: true,
        text:
          importMode === 'overwrite'
            ? '已完成完整覆蓋匯入，本機 API Key 與連線設定已安全保留。'
            : '已完成安全合併匯入，所有角色、對話、記憶與世界書已同步載入。',
      });
    } catch (err) {
      setBackupNotice({
        ok: false,
        text: err instanceof Error ? err.message : '匯入備份失敗',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleConfirmResetAll = async () => {
    setResetBusy(true);
    setResetNotice(null);
    try {
      await resetAllSettingsAndPrompts({ clearApiKeys: resetClearApiKeys });
      setEditingPresetId(DEFAULT_PRESET_ID);
      setTestResult(null);
      setModelStatus(null);
      setModelSearch('');
      setConfirmResetOpen(false);
      setResetNotice({
        ok: true,
        text: resetClearApiKeys
          ? '已初始化全部設定與提示詞，並同步清除本機 API 金鑰與連線設定。'
          : '已初始化全部設定與提示詞（本機 API 金鑰、角色、對話、記憶與世界書已完整保留）。',
      });
      setResetClearApiKeys(false);
    } catch (err) {
      setResetNotice({
        ok: false,
        text: err instanceof Error ? err.message : '初始化設定失敗，請稍後重試',
      });
    } finally {
      setResetBusy(false);
    }
  };

  const openResetSectionFromTab = () => {
    setActiveTab('backup');
    setConfirmResetOpen(true);
    setResetClearApiKeys(false);
    setResetNotice(null);
    setTimeout(() => {
      resetSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleSavePreset = async () => {
    if (!presetDraft) return;
    const stopSequences = stopSeqText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const saved = await savePreset({
      ...presetDraft,
      stopSequences,
    });
    await updateSettings({ activePresetId: saved.id });
    setEditingPresetId(saved.id);
    setPresetSavedNotice(true);
    setTimeout(() => setPresetSavedNotice(false), 1800);
  };

  const handleCreatePreset = async () => {
    const created = await savePreset({
      name: `新預設集 ${presets.length + 1}`,
      mainPrompt: presetDraft?.mainPrompt ?? '',
      postHistoryInstructions: presetDraft?.postHistoryInstructions ?? '',
      temperature: 0.9,
      topP: 0.95,
      maxTokens: 8192,
      contextWindowMessages: 20,
      stopSequences: [],
    });
    await updateSettings({ activePresetId: created.id });
    setEditingPresetId(created.id);
  };

  const handleSavePersona = async () => {
    if (!personaDraft) return;
    const saved = await savePersona(personaDraft);
    await updateSettings({ activePersonaId: saved.id });
    setEditingPersonaId(saved.id);
    setPersonaSavedNotice(true);
    setTimeout(() => setPersonaSavedNotice(false), 1800);
  };

  const handleCreatePersona = async () => {
    const created = await savePersona({
      name: `旅人 ${personas.length + 1}`,
      description: '',
    });
    await updateSettings({ activePersonaId: created.id });
    setEditingPersonaId(created.id);
  };

  const providerOptions: Array<{ id: ProviderType; label: string }> = [
    { id: 'gemini', label: 'Gemini API' },
    { id: 'vertex', label: 'Vertex AI' },
    { id: 'openai', label: 'OpenAI' },
    { id: 'claude', label: 'Claude' },
    { id: 'grok', label: 'Grok (xAI)' },
    ...(hideLocalProvider ? [] : [{ id: 'local' as const, label: '本地 LLM' }]),
  ];

  const currentModelValue =
    settings.activeProvider === 'gemini'
      ? settings.gemini.model
      : settings.activeProvider === 'vertex'
        ? settings.vertex.model
        : settings.activeProvider === 'openai'
          ? settings.openai.model
          : settings.activeProvider === 'claude'
            ? settings.claude.model
            : settings.activeProvider === 'grok'
              ? settings.grok.model
              : settings.local.model;

  const setCurrentModelValue = (val: string) => {
    if (settings.activeProvider === 'gemini') {
      void updateSettings({ gemini: { ...settings.gemini, model: val } });
    } else if (settings.activeProvider === 'vertex') {
      void updateSettings({ vertex: { ...settings.vertex, model: val } });
    } else if (settings.activeProvider === 'openai') {
      void updateSettings({ openai: { ...settings.openai, model: val } });
    } else if (settings.activeProvider === 'claude') {
      void updateSettings({ claude: { ...settings.claude, model: val } });
    } else if (settings.activeProvider === 'grok') {
      void updateSettings({ grok: { ...settings.grok, model: val } });
    } else {
      void updateSettings({ local: { ...settings.local, model: val } });
    }
  };

  const modelPlaceholder =
    settings.activeProvider === 'openai'
      ? '例如：gpt-6.2-sol、gpt-6.3-astra、gpt-4.1'
      : settings.activeProvider === 'claude'
        ? '例如：claude-sonnet-5-5、claude-opus-5-5、claude-fable-5-2'
        : settings.activeProvider === 'grok'
          ? '例如：grok-4.6、grok-4.7、grok-4.5'
          : settings.activeProvider === 'local'
            ? '輸入或從下方清單選擇本地模型 ID'
            : '例如：gemini-2.5-flash、gemini-3-flash-preview';

  return (
    <ModalDialog open={open} title="酒館設定" onClose={onClose} maxWidthClass="max-w-[780px]">
      {/* 分頁切換 */}
      <div
        role="tablist"
        aria-label="設定分頁"
        className="mb-5 grid grid-cols-2 gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1 sm:grid-cols-5"
      >
        {(
          [
            ['provider', 'AI 引擎'],
            ['preset', '預設與顯示'],
            ['persona', '使用者人設'],
            ['memory', '動態記憶'],
            ['backup', '資料備份'],
          ] as const
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            role="tab"
            type="button"
            aria-selected={activeTab === tabId}
            onClick={() => setActiveTab(tabId)}
            className={`tavern-transition rounded-md px-3 py-2 text-sm font-medium ${
              activeTab === tabId
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 分頁 1：AI 引擎連線 */}
      {activeTab === 'provider' && (
        <div className="space-y-5">
          <div className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
            <span>
              所有 API Key 與 Project ID 僅儲存於本機 IndexedDB，並透過綁定 127.0.0.1 的本機代理轉發，絕不傳送至任何第三方伺服器。
            </span>
          </div>

          {/* 啟用引擎選擇 */}
          <div>
            <span className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
              啟用的 AI 引擎
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {providerOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setTestResult(null);
                    setModelStatus(null);
                    setModelSearch('');
                    void updateSettings({ activeProvider: opt.id });
                  }}
                  className={`tavern-transition rounded-lg border px-3 py-2 text-sm font-medium ${
                    settings.activeProvider === opt.id
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Gemini API 金鑰區 */}
          {settings.activeProvider === 'gemini' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="gemini-api-key"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Gemini API Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="gemini-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={settings.gemini.apiKey}
                    onChange={(e) =>
                      void updateSettings({
                        gemini: { ...settings.gemini, apiKey: e.target.value },
                      })
                    }
                    placeholder="AIza..."
                    autoComplete="off"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
                    className="tavern-transition inline-flex w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Vertex AI 金鑰與區域 */}
          {settings.activeProvider === 'vertex' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="vertex-api-key"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Vertex AI API Key（授權金鑰 / Express 金鑰）
                </label>
                <div className="flex gap-2">
                  <input
                    id="vertex-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={settings.vertex.apiKey}
                    onChange={(e) =>
                      void updateSettings({
                        vertex: { ...settings.vertex, apiKey: e.target.value },
                      })
                    }
                    placeholder="輸入 x-goog-api-key"
                    autoComplete="off"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
                    className="tavern-transition inline-flex w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="vertex-project"
                    className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                  >
                    Project ID（選填，留空為 Express Mode）
                  </label>
                  <input
                    id="vertex-project"
                    type="text"
                    value={settings.vertex.projectId}
                    onChange={(e) =>
                      void updateSettings({
                        vertex: { ...settings.vertex, projectId: e.target.value },
                      })
                    }
                    placeholder="例如：my-gcp-project"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vertex-region"
                    className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                  >
                    Region（預設 global）
                  </label>
                  <input
                    id="vertex-region"
                    type="text"
                    value={settings.vertex.region}
                    onChange={(e) =>
                      void updateSettings({
                        vertex: { ...settings.vertex, region: e.target.value },
                      })
                    }
                    placeholder="global 或 us-central1"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* OpenAI 連線設定 */}
          {settings.activeProvider === 'openai' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="openai-api-key"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  OpenAI API Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="openai-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={settings.openai.apiKey}
                    onChange={(e) =>
                      void updateSettings({
                        openai: { ...settings.openai, apiKey: e.target.value },
                      })
                    }
                    placeholder="sk-..."
                    autoComplete="off"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
                    className="tavern-transition inline-flex w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="openai-base-url"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Base URL（預設官方端點，可自訂相容端點）
                </label>
                <input
                  id="openai-base-url"
                  type="url"
                  value={settings.openai.baseUrl}
                  onChange={(e) =>
                    void updateSettings({
                      openai: { ...settings.openai, baseUrl: e.target.value },
                    })
                  }
                  placeholder={DEFAULT_OPENAI_BASE_URL}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          {/* Claude (Anthropic) 連線設定 */}
          {settings.activeProvider === 'claude' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="claude-api-key"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Claude (Anthropic) API Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="claude-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={settings.claude.apiKey}
                    onChange={(e) =>
                      void updateSettings({
                        claude: { ...settings.claude, apiKey: e.target.value },
                      })
                    }
                    placeholder="sk-ant-..."
                    autoComplete="off"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
                    className="tavern-transition inline-flex w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="claude-base-url"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Base URL（預設官方端點，自動處理結尾 / 與 /v1）
                </label>
                <input
                  id="claude-base-url"
                  type="url"
                  value={settings.claude.baseUrl}
                  onChange={(e) =>
                    void updateSettings({
                      claude: { ...settings.claude, baseUrl: e.target.value },
                    })
                  }
                  placeholder={DEFAULT_CLAUDE_BASE_URL}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          {/* Grok (xAI) 連線設定 */}
          {settings.activeProvider === 'grok' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="grok-api-key"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Grok (xAI) API Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="grok-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={settings.grok.apiKey}
                    onChange={(e) =>
                      void updateSettings({
                        grok: { ...settings.grok, apiKey: e.target.value },
                      })
                    }
                    placeholder="xai-..."
                    autoComplete="off"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
                    className="tavern-transition inline-flex w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="grok-base-url"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Base URL（預設 https://api.x.ai/v1，可自訂如 https://api.grok.com/v1）
                </label>
                <input
                  id="grok-base-url"
                  type="url"
                  value={settings.grok.baseUrl}
                  onChange={(e) =>
                    void updateSettings({
                      grok: { ...settings.grok, baseUrl: e.target.value },
                    })
                  }
                  placeholder={DEFAULT_GROK_BASE_URL}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          {/* 本地 LLM 連線設定 */}
          {settings.activeProvider === 'local' && !hideLocalProvider && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="local-base-url"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Base URL（OpenAI 相容端點）
                </label>
                <input
                  id="local-base-url"
                  type="url"
                  value={settings.local.baseUrl}
                  onChange={(e) =>
                    void updateSettings({
                      local: { ...settings.local, baseUrl: e.target.value },
                    })
                  }
                  placeholder="http://127.0.0.1:11434/v1"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor="local-api-key"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  API Key（選填）
                </label>
                <input
                  id="local-api-key"
                  type={showKey ? 'text' : 'password'}
                  value={settings.local.apiKey}
                  onChange={(e) =>
                    void updateSettings({
                      local: { ...settings.local, apiKey: e.target.value },
                    })
                  }
                  placeholder="若不需驗證可留空"
                  autoComplete="off"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          {/* 統一模型選擇與自動抓取區（支援一鍵抓取 + 搜尋下拉 + 手動輸入） */}
          <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="provider-model-input"
                className="text-sm font-medium text-[var(--text-primary)]"
              >
                Model ID（支援抓取選擇或手動輸入）
              </label>
              <div className="flex items-center gap-1.5">
                {settings.activeProvider === 'vertex' && currentModelValue.trim() && (
                  <button
                    type="button"
                    onClick={() => void handleAddVertexCustomModel()}
                    className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>加入常用</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => void handleFetchModels()}
                  className="tavern-transition inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                >
                  {fetchingModels ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>抓取可用模型</span>
                </button>
              </div>
            </div>

            <input
              id="provider-model-input"
              type="text"
              value={currentModelValue}
              onChange={(e) => setCurrentModelValue(e.target.value)}
              placeholder={modelPlaceholder}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />

            {activeModelOptions.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="篩選模型清單"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder={`篩選清單（共 ${activeModelOptions.length} 筆）…`}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-2 pr-3 pl-8 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <select
                  aria-label="從可用模型清單選擇"
                  value={
                    filteredModelOptions.some((m) => m.id === currentModelValue)
                      ? currentModelValue
                      : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) setCurrentModelValue(e.target.value);
                  }}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                >
                  <option value="">
                    {filteredModelOptions.length > 0
                      ? `從清單套用模型（顯示 ${filteredModelOptions.length} 筆）…`
                      : '無符合關鍵字的模型'}
                  </option>
                  {filteredModelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName && m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {modelStatus && (
              <p
                className={`text-[13px] ${
                  modelStatus.ok
                    ? 'text-[var(--success)]'
                    : modelStatus.fallback
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--danger)]'
                }`}
              >
                {modelStatus.message}
              </p>
            )}
          </div>

          {/* Gemini 安全過濾 + 思考設定 */}
          {settings.activeProvider === 'gemini' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="gemini-safety"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  安全過濾設定
                </label>
                <select
                  id="gemini-safety"
                  value={settings.gemini.safetyMode}
                  onChange={(e) =>
                    void updateSettings({
                      gemini: {
                        ...settings.gemini,
                        safetyMode: e.target.value as GoogleSafetyMode,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                >
                  <option value="block_none">全部設為 BLOCK_NONE（推薦創作）</option>
                  <option value="off">全部設為 OFF（完全關閉）</option>
                  <option value="default">模型預設過濾</option>
                </select>
              </div>

              <GoogleThinkingSection
                idPrefix="gemini"
                model={settings.gemini.model}
                thinkingMode={settings.gemini.thinkingMode}
                thinkingLevel={settings.gemini.thinkingLevel}
                thinkingBudget={settings.gemini.thinkingBudget}
                includeThoughts={settings.gemini.includeThoughts}
                onChange={(patch) =>
                  void updateSettings({
                    gemini: { ...settings.gemini, ...patch },
                  })
                }
              />
            </div>
          )}

          {/* Vertex AI 安全過濾 + 思考設定 + 端點預覽 */}
          {settings.activeProvider === 'vertex' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="vertex-safety"
                  className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                >
                  安全過濾設定
                </label>
                <select
                  id="vertex-safety"
                  value={settings.vertex.safetyMode}
                  onChange={(e) =>
                    void updateSettings({
                      vertex: {
                        ...settings.vertex,
                        safetyMode: e.target.value as GoogleSafetyMode,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                >
                  <option value="block_none">全部設為 BLOCK_NONE（推薦創作）</option>
                  <option value="off">全部設為 OFF（完全關閉）</option>
                  <option value="default">模型預設過濾</option>
                </select>
              </div>

              <GoogleThinkingSection
                idPrefix="vertex"
                model={settings.vertex.model}
                thinkingMode={settings.vertex.thinkingMode}
                thinkingLevel={settings.vertex.thinkingLevel}
                thinkingBudget={settings.vertex.thinkingBudget}
                includeThoughts={settings.vertex.includeThoughts}
                onChange={(patch) =>
                  void updateSettings({
                    vertex: { ...settings.vertex, ...patch },
                  })
                }
              />

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
                <div className="mb-1 font-medium text-[var(--text-primary)]">實際串流端點預覽</div>
                <div className="break-all font-mono text-xs">{vertexEndpointPreview}</div>
              </div>
            </div>
          )}

          {/* OpenAI 推理強度與 2026 防呆說明 */}
          {settings.activeProvider === 'openai' && (
            <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
              <label
                htmlFor="openai-reasoning-effort"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                推理強度（reasoning_effort）
              </label>
              <select
                id="openai-reasoning-effort"
                value={settings.openai.reasoningEffort}
                onChange={(e) =>
                  void updateSettings({
                    openai: {
                      ...settings.openai,
                      reasoningEffort: e.target.value as OpenAIReasoningEffort,
                    },
                  })
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              >
                {OPENAI_REASONING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[13px] text-[var(--text-secondary)]">
                統一使用 <code className="font-mono text-xs">max_completion_tokens</code>；
                {isOpenAIReasoningModel(settings.openai.model)
                  ? '目前模型屬推理系列（o1/o3/o4/gpt-5/gpt-6），送出請求時會自動省略 temperature 與 top_p 防止 400 錯誤。'
                  : '若切換至 o1/o3/o4/gpt-5/gpt-6 推理系列，將自動省略 temperature 與 top_p 防止 400 錯誤。'}
              </p>
            </div>
          )}

          {/* Claude 思考設定與原生 Prompt Caching 說明 */}
          {settings.activeProvider === 'claude' && (
            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-[var(--text-primary)]">
                  Claude 思考模式設定（Extended Thinking）
                </span>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={settings.claude.includeThoughts}
                    onChange={(e) =>
                      void updateSettings({
                        claude: { ...settings.claude, includeThoughts: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded"
                  />
                  <span>顯示思考過程（折疊顯示）</span>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="claude-thinking-mode"
                    className="mb-1 block text-[13px] text-[var(--text-secondary)]"
                  >
                    思考模式
                  </label>
                  <select
                    id="claude-thinking-mode"
                    value={settings.claude.thinkingMode}
                    onChange={(e) =>
                      void updateSettings({
                        claude: {
                          ...settings.claude,
                          thinkingMode: e.target.value as ClaudeThinkingMode,
                        },
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    <option value="default">模型預設（省略 thinking）</option>
                    <option value="adaptive">自適應思考（adaptive，推薦）</option>
                    <option value="budget">預算制思考（enabled + budget_tokens）</option>
                  </select>
                </div>

                {settings.claude.thinkingMode === 'budget' && (
                  <div>
                    <label
                      htmlFor="claude-thinking-budget"
                      className="mb-1 block text-[13px] text-[var(--text-secondary)]"
                    >
                      思考預算 Tokens（最低 1024）
                    </label>
                    <input
                      id="claude-thinking-budget"
                      type="number"
                      min={1024}
                      step={512}
                      value={settings.claude.thinkingBudget}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        void updateSettings({
                          claude: {
                            ...settings.claude,
                            thinkingBudget: Number.isFinite(val)
                              ? Math.max(1024, Math.floor(val))
                              : 4096,
                          },
                        });
                      }}
                      className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                )}
              </div>

              {settings.claude.thinkingMode === 'budget' && (
                <div className="flex flex-wrap gap-1.5">
                  {CLAUDE_BUDGET_QUICK_VALUES.map((budget) => (
                    <button
                      key={budget}
                      type="button"
                      onClick={() =>
                        void updateSettings({
                          claude: { ...settings.claude, thinkingBudget: budget },
                        })
                      }
                      className={`tavern-transition tabular-nums rounded-md border px-2.5 py-1 text-xs ${
                        settings.claude.thinkingBudget === budget
                          ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {budget}
                    </button>
                  ))}
                </div>
              )}

              <p className="text-[13px] text-[var(--text-secondary)]">
                自動啟用 Anthropic 原生 Prompt Caching（靜態前綴區標記 <code className="font-mono text-xs">cache_control: ephemeral</code>）。
                {isClaudeSamplingRestrictedModel(settings.claude.model) ||
                settings.claude.thinkingMode !== 'default'
                  ? '目前模型或思考模式會自動省略 temperature 與 top_p 以符合官方規範。'
                  : '舊版模型未開啟思考時僅送出 temperature（絕不同時送出 top_p）。'}
              </p>
            </div>
          )}

          {/* Grok (xAI) 推理強度設定 */}
          {settings.activeProvider === 'grok' && (
            <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
              <label
                htmlFor="grok-reasoning-effort"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                推理強度（reasoning_effort）
              </label>
              <select
                id="grok-reasoning-effort"
                value={settings.grok.reasoningEffort}
                onChange={(e) =>
                  void updateSettings({
                    grok: {
                      ...settings.grok,
                      reasoningEffort: e.target.value as GrokReasoningEffort,
                    },
                  })
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              >
                {GROK_REASONING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[13px] text-[var(--text-secondary)]">
                透過標準 Bearer 認證連線 xAI 端點，並自動分離串流中的 <code className="font-mono text-xs">reasoning_content</code> 至折疊思考區塊。
              </p>
            </div>
          )}

          {/* 本地 LLM 推理強度與模板相容進階開關 */}
          {settings.activeProvider === 'local' && !hideLocalProvider && (
            <div className="space-y-4">
              <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
                <label
                  htmlFor="local-reasoning-effort"
                  className="block text-sm font-medium text-[var(--text-primary)]"
                >
                  推理強度（reasoning_effort）
                </label>
                <select
                  id="local-reasoning-effort"
                  value={settings.local.reasoningEffort}
                  onChange={(e) =>
                    void updateSettings({
                      local: {
                        ...settings.local,
                        reasoningEffort: e.target.value as LocalReasoningEffort,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                >
                  {LOCAL_REASONING_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  自動分離串流中的 reasoning_content / &lt;think&gt;...&lt;/think&gt; 至折疊思考區塊，不汙染正文與歷史紀錄。
                </p>
              </div>

              <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  進階 Jinja 模板相容開關（預設皆關閉以相容 LM Studio / llama.cpp）
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={settings.local.useSystemRoleForPhi}
                    onChange={(e) =>
                      void updateSettings({
                        local: { ...settings.local, useSystemRoleForPhi: e.target.checked },
                      })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 rounded"
                  />
                  <span>
                    允許尾端以原生 system 角色傳送 PHI（僅供支援多段 system 訊息的模板使用）
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={settings.local.strictAlternatingRoles}
                    onChange={(e) =>
                      void updateSettings({
                        local: { ...settings.local, strictAlternatingRoles: e.target.checked },
                      })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 rounded"
                  />
                  <span>
                    嚴格角色交替（當 system 後首則為角色開場白時，自動補一則「[開始對話]」使用者佔位訊息，相容 Gemma / Mistral）
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* 測試連線區 */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
            <div className="min-w-0 flex-1">
              {testResult && (
                <div
                  className={`flex items-center gap-2 text-sm ${
                    testResult.ok ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span className="break-words">{testResult.message}</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTestConnection()}
              className="tavern-transition inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {testing && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>測試連線</span>
            </button>
          </div>
        </div>
      )}

      {/* 分頁 2：預設集與提示詞 */}
      {activeTab === 'preset' && presetDraft && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="選擇要編輯的預設集"
              value={editingPresetId}
              onChange={(e) => {
                setEditingPresetId(e.target.value);
                void updateSettings({ activePresetId: e.target.value });
              }}
              className="min-w-[180px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleCreatePreset()}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <Plus className="h-4 w-4" />
              <span>新增</span>
            </button>
            <button
              type="button"
              disabled={presets.length <= 1}
              onClick={() => {
                if (window.confirm(`確定要刪除預設集「${presetDraft.name}」嗎？`)) {
                  void deletePreset(presetDraft.id);
                }
              }}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-35"
            >
              <Trash2 className="h-4 w-4" />
              <span>刪除</span>
            </button>
          </div>

          <div>
            <label htmlFor="preset-name" className="mb-1 block text-sm font-medium">
              預設集名稱
            </label>
            <input
              id="preset-name"
              type="text"
              value={presetDraft.name}
              onChange={(e) => setPresetDraft({ ...presetDraft, name: e.target.value })}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="preset-main-prompt" className="text-sm font-medium">
                主系統提示詞（Main Prompt，支援 {'{{char}}'} 與 {'{{user}}'}）
              </label>
              <button
                type="button"
                onClick={() => {
                  const curr = presetDraft.mainPrompt.trim();
                  if (curr.includes(ROLEPLAY_FORMAT_RULE_SNIPPET)) return;
                  const next = curr
                    ? `${curr}\n${ROLEPLAY_FORMAT_RULE_SNIPPET}`
                    : ROLEPLAY_FORMAT_RULE_SNIPPET;
                  setPresetDraft({ ...presetDraft, mainPrompt: next });
                }}
                className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>插入括號/雙引號格式規範</span>
              </button>
            </div>
            <textarea
              id="preset-main-prompt"
              rows={5}
              value={presetDraft.mainPrompt}
              onChange={(e) => setPresetDraft({ ...presetDraft, mainPrompt: e.target.value })}
              className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="preset-phi" className="mb-1 block text-sm font-medium">
              歷史後指令（Post-History Instructions / PHI）
            </label>
            <textarea
              id="preset-phi"
              rows={3}
              value={presetDraft.postHistoryInstructions}
              onChange={(e) =>
                setPresetDraft({ ...presetDraft, postHistoryInstructions: e.target.value })
              }
              className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <label htmlFor="preset-temp">Temperature</label>
                <span className="tabular-nums text-[var(--accent)]">{presetDraft.temperature}</span>
              </div>
              <input
                id="preset-temp"
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={presetDraft.temperature}
                onChange={(e) =>
                  setPresetDraft({ ...presetDraft, temperature: Number(e.target.value) })
                }
                className="w-full"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-sm">
                <label htmlFor="preset-topp">Top P</label>
                <span className="tabular-nums text-[var(--accent)]">{presetDraft.topP}</span>
              </div>
              <input
                id="preset-topp"
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={presetDraft.topP}
                onChange={(e) => setPresetDraft({ ...presetDraft, topP: Number(e.target.value) })}
                className="w-full"
              />
            </div>

            <div>
              <label htmlFor="preset-max-tokens" className="mb-1 block text-sm">
                最大輸出 Tokens
              </label>
              <input
                id="preset-max-tokens"
                type="number"
                min={64}
                max={65536}
                step={64}
                value={presetDraft.maxTokens}
                onChange={(e) =>
                  setPresetDraft({ ...presetDraft, maxTokens: Math.max(64, Number(e.target.value)) })
                }
                className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div>
              <label htmlFor="preset-context-window" className="mb-1 block text-sm">
                近期對話保留則數（Context Window）
              </label>
              <input
                id="preset-context-window"
                type="number"
                min={1}
                max={200}
                value={presetDraft.contextWindowMessages}
                onChange={(e) =>
                  setPresetDraft({
                    ...presetDraft,
                    contextWindowMessages: Math.max(1, Number(e.target.value)),
                  })
                }
                className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="preset-stops" className="mb-1 block text-sm">
              停止詞（Stop Sequences，每行一組，選填）
            </label>
            <textarea
              id="preset-stops"
              rows={2}
              value={stopSeqText}
              onChange={(e) => setStopSeqText(e.target.value)}
              placeholder="例如：{{user}}:"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          {/* 閱讀主題與排版自訂區塊 */}
          <div className="space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-medium text-[var(--text-primary)]">
                  閱讀主題與排版
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  完全離線生效，與聊天室頂部 Aa 快捷面板雙向即時同步。
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void updateSettings({
                    display: {
                      ...settings.display,
                      theme: DEFAULT_READING_THEME,
                      fontFamily: DEFAULT_READING_FONT_FAMILY,
                      fontSize: DEFAULT_READING_FONT_SIZE,
                      lineHeight: DEFAULT_READING_LINE_HEIGHT,
                      paragraphSpacing: DEFAULT_READING_PARAGRAPH_SPACING,
                      contentMaxWidth: DEFAULT_READING_CONTENT_MAX_WIDTH,
                    },
                  })
                }
                className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>恢復預設排版</span>
              </button>
            </div>

            {/* 三套深色主題卡片 */}
            <div>
              <span className="mb-1.5 block text-[13px] text-[var(--text-secondary)]">
                深色閱讀主題
              </span>
              <div className="grid gap-2 sm:grid-cols-3">
                {READING_THEMES.map((theme) => {
                  const active = settings.display.theme === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        void updateSettings({
                          display: { ...settings.display, theme: theme.id },
                        })
                      }
                      className={`tavern-transition flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 flex-col items-center justify-center gap-1 rounded-md border border-white/15"
                        style={{ backgroundColor: theme.canvasColor }}
                      >
                        <span
                          className="h-1.5 w-4 rounded-full"
                          style={{ backgroundColor: theme.textColor }}
                        />
                        <span
                          className="h-1.5 w-3 rounded-full"
                          style={{ backgroundColor: theme.accentColor }}
                        />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{theme.label}</span>
                        <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                          {theme.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 字體切換 */}
            <div>
              <span className="mb-1.5 block text-[13px] text-[var(--text-secondary)]">
                閱讀字體（純離線系統字型堆疊）
              </span>
              <div className="grid grid-cols-2 gap-2">
                {READING_FONT_OPTIONS.map((font) => {
                  const active = settings.display.fontFamily === font.id;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        void updateSettings({
                          display: { ...settings.display, fontFamily: font.id },
                        })
                      }
                      style={{ fontFamily: READING_FONT_STACKS[font.id] }}
                      className={`tavern-transition flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <span className="font-medium">{font.label}</span>
                      <span className="text-xs opacity-75">{font.sample}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4 組即時排版滑桿 */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label htmlFor="settings-rp-font-size" className="text-[var(--text-secondary)]">
                    正文字號
                  </label>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {settings.display.fontSize} px
                  </span>
                </div>
                <input
                  id="settings-rp-font-size"
                  type="range"
                  min={READING_STYLE_LIMITS.fontSize.min}
                  max={READING_STYLE_LIMITS.fontSize.max}
                  step={READING_STYLE_LIMITS.fontSize.step}
                  value={settings.display.fontSize}
                  onChange={(e) =>
                    void updateSettings({
                      display: { ...settings.display, fontSize: Number(e.target.value) },
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label htmlFor="settings-rp-line-height" className="text-[var(--text-secondary)]">
                    行距
                  </label>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {settings.display.lineHeight.toFixed(2)}
                  </span>
                </div>
                <input
                  id="settings-rp-line-height"
                  type="range"
                  min={READING_STYLE_LIMITS.lineHeight.min}
                  max={READING_STYLE_LIMITS.lineHeight.max}
                  step={READING_STYLE_LIMITS.lineHeight.step}
                  value={settings.display.lineHeight}
                  onChange={(e) =>
                    void updateSettings({
                      display: { ...settings.display, lineHeight: Number(e.target.value) },
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label
                    htmlFor="settings-rp-paragraph-gap"
                    className="text-[var(--text-secondary)]"
                  >
                    段落間距
                  </label>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {settings.display.paragraphSpacing.toFixed(1)} em
                  </span>
                </div>
                <input
                  id="settings-rp-paragraph-gap"
                  type="range"
                  min={READING_STYLE_LIMITS.paragraphSpacing.min}
                  max={READING_STYLE_LIMITS.paragraphSpacing.max}
                  step={READING_STYLE_LIMITS.paragraphSpacing.step}
                  value={settings.display.paragraphSpacing}
                  onChange={(e) =>
                    void updateSettings({
                      display: { ...settings.display, paragraphSpacing: Number(e.target.value) },
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2">
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="settings-rp-max-width" className="text-[var(--text-secondary)]">
                    版心寬度（桌機）
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="tabular-nums font-medium text-[var(--text-primary)]">
                      {settings.display.contentMaxWidth === 0
                        ? '滿寬'
                        : `${settings.display.contentMaxWidth} px`}
                    </span>
                    <button
                      type="button"
                      aria-pressed={settings.display.contentMaxWidth === 0}
                      onClick={() =>
                        void updateSettings({
                          display: {
                            ...settings.display,
                            contentMaxWidth:
                              settings.display.contentMaxWidth === 0
                                ? DEFAULT_READING_CONTENT_MAX_WIDTH
                                : 0,
                          },
                        })
                      }
                      className={`tavern-transition rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                        settings.display.contentMaxWidth === 0
                          ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      滿寬
                    </button>
                  </div>
                </div>
                <input
                  id="settings-rp-max-width"
                  type="range"
                  min={READING_STYLE_LIMITS.contentMaxWidth.min}
                  max={READING_STYLE_LIMITS.contentMaxWidth.max}
                  step={READING_STYLE_LIMITS.contentMaxWidth.step}
                  value={
                    settings.display.contentMaxWidth === 0
                      ? READING_STYLE_LIMITS.contentMaxWidth.max
                      : settings.display.contentMaxWidth
                  }
                  onChange={(e) =>
                    void updateSettings({
                      display: { ...settings.display, contentMaxWidth: Number(e.target.value) },
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
            </div>

            {/* 多段落主題與排版即時預覽 */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>多段落即時預覽（同步反映主題、字體、行距、段距與語意著色）</span>
                <span className="tabular-nums">
                  {settings.display.fontSize}px · 行距 {settings.display.lineHeight.toFixed(2)} ·
                  段距 {settings.display.paragraphSpacing.toFixed(1)}em
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/70 px-4 py-3">
                <RoleplayMarkdown
                  content={
                    '（窗外細雨敲打著木格窗欞，壁爐裡的松木輕輕爆出一點火星。艾莉絲將剛溫好的肉桂熱紅酒推到吧檯邊。）「外頭風正冷呢，今晚這杯"特調"算我請客。」\n\n（她指尖輕點杯沿，目光柔和地落在你身上。）「不急著趕路的話，就先在這裡歇一會兒，把這趟旅程的“秘密”慢慢說給我聽吧。」'
                  }
                  highlightEnabled={settings.display.enableRoleplayHighlight}
                  hideDelimiters={settings.display.hideHighlightDelimiters}
                  actionColor={settings.display.actionTextColor}
                  emphasisColor={settings.display.emphasisTextColor}
                  className="tavern-prose"
                />
              </div>
            </div>
          </div>

          {/* 對話語意著色顯示設定 */}
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={settings.display.enableRoleplayHighlight}
                  onChange={(e) =>
                    void updateSettings({
                      display: {
                        ...settings.display,
                        enableRoleplayHighlight: e.target.checked,
                      },
                    })
                  }
                  className="h-4 w-4 rounded"
                />
                <span>啟用對話語意著色（括號狀態 / 雙引號強調）</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  void updateSettings({
                    display: {
                      ...settings.display,
                      actionTextColor: DEFAULT_ACTION_TEXT_COLOR,
                      emphasisTextColor: DEFAULT_EMPHASIS_TEXT_COLOR,
                    },
                  })
                }
                className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>恢復預設配色</span>
              </button>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={settings.display.hideHighlightDelimiters}
                disabled={!settings.display.enableRoleplayHighlight}
                onChange={(e) =>
                  void updateSettings({
                    display: {
                      ...settings.display,
                      hideHighlightDelimiters: e.target.checked,
                    },
                  })
                }
                className="h-4 w-4 rounded disabled:opacity-40"
              />
              <span>著色時隱藏 () 與 &quot;&quot; 外框符號（僅影響顯示，不改動原文與歷史紀錄）</span>
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-[13px]">
                <span className="text-[var(--text-secondary)]">括號狀態色 () / （）</span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[var(--text-secondary)]">
                    {settings.display.actionTextColor}
                  </span>
                  <input
                    type="color"
                    aria-label="括號非說話狀態文字顏色"
                    value={settings.display.actionTextColor}
                    onChange={(e) =>
                      void updateSettings({
                        display: { ...settings.display, actionTextColor: e.target.value },
                      })
                    }
                    className="h-7 w-9 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                  />
                </span>
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-[13px]">
                <span className="text-[var(--text-secondary)]">雙引號強調色 "" / “”</span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[var(--text-secondary)]">
                    {settings.display.emphasisTextColor}
                  </span>
                  <input
                    type="color"
                    aria-label="雙引號話中強調文字顏色"
                    value={settings.display.emphasisTextColor}
                    onChange={(e) =>
                      void updateSettings({
                        display: { ...settings.display, emphasisTextColor: e.target.value },
                      })
                    }
                    className="h-7 w-9 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                  />
                </span>
              </label>
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3.5 py-2.5">
              <div className="mb-1 text-xs text-[var(--text-secondary)]">即時預覽（「」維持正文色）</div>
              <RoleplayMarkdown
                content={'（艾莉絲輕輕放下油燈，微微一笑）「外頭雨正大，這杯"熱紅酒"算我請客。」'}
                highlightEnabled={settings.display.enableRoleplayHighlight}
                hideDelimiters={settings.display.hideHighlightDelimiters}
                actionColor={settings.display.actionTextColor}
                emphasisColor={settings.display.emphasisTextColor}
                className="tavern-prose text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={openResetSectionFromTab}
              className="tavern-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)] hover:border-[var(--danger)]/50 hover:text-[var(--danger)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>初始化全部設定與提示詞…</span>
            </button>
            <div className="flex items-center gap-3">
              {presetSavedNotice && (
                <span className="text-sm text-[var(--success)]">已儲存並套用預設集</span>
              )}
              <button
                type="button"
                onClick={() => void handleSavePreset()}
                className="tavern-transition rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                儲存預設集
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 分頁 3：使用者人設 */}
      {activeTab === 'persona' && personaDraft && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="選擇使用者人設"
              value={editingPersonaId}
              onChange={(e) => {
                setEditingPersonaId(e.target.value);
                void updateSettings({ activePersonaId: e.target.value });
              }}
              className="min-w-[180px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleCreatePersona()}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <Plus className="h-4 w-4" />
              <span>新增</span>
            </button>
            <button
              type="button"
              disabled={personas.length <= 1}
              onClick={() => {
                if (window.confirm(`確定要刪除人設「${personaDraft.name}」嗎？`)) {
                  void deletePersona(personaDraft.id);
                }
              }}
              className="tavern-transition inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-35"
            >
              <Trash2 className="h-4 w-4" />
              <span>刪除</span>
            </button>
          </div>

          <div>
            <label htmlFor="persona-name" className="mb-1 block text-sm font-medium">
              使用者名稱（對應 {'{{user}}'}）
            </label>
            <input
              id="persona-name"
              type="text"
              value={personaDraft.name}
              onChange={(e) => setPersonaDraft({ ...personaDraft, name: e.target.value })}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="persona-desc" className="mb-1 block text-sm font-medium">
              個人背景與外觀描述（注入 Prompt 靜態前綴區）
            </label>
            <textarea
              id="persona-desc"
              rows={5}
              value={personaDraft.description}
              onChange={(e) => setPersonaDraft({ ...personaDraft, description: e.target.value })}
              placeholder="簡述你在故事中的身分、外表特徵或性格…"
              className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-[var(--border-subtle)] pt-4">
            {personaSavedNotice && (
              <span className="text-sm text-[var(--success)]">已儲存並套用使用者人設</span>
            )}
            <button
              type="button"
              onClick={() => void handleSavePersona()}
              className="tavern-transition rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
            >
              儲存人設
            </button>
          </div>
        </div>
      )}

      {/* 分頁 4：動態記憶設定（Phase 2） */}
      {activeTab === 'memory' && (
        <div className="space-y-5">
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4">
            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={settings.memory.enabled}
                onChange={(e) =>
                  void updateSettings({
                    memory: { ...settings.memory, enabled: e.target.checked },
                  })
                }
                className="mt-0.5 h-4 w-4 shrink-0 rounded"
              />
              <span>
                全域啟用三層動態記憶（預設開啟；各對話仍可於記憶側邊欄單獨覆寫）
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={settings.memory.autoUpdateEnabled}
                onChange={(e) =>
                  void updateSettings({
                    memory: { ...settings.memory, autoUpdateEnabled: e.target.checked },
                  })
                }
                className="mt-0.5 h-4 w-4 shrink-0 rounded"
              />
              <span>自動背景提取記憶（非同步執行，不阻塞主對話閱讀與輸入）</span>
            </label>

            <div className="space-y-2 border-t border-[var(--border-subtle)]/70 pt-3">
              <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--text-primary)]">
                <input
                  id="mem-semantic-selection-toggle"
                  type="checkbox"
                  checked={settings.memory.semanticArchiveSelectionEnabled}
                  onChange={(e) =>
                    void updateSettings({
                      memory: {
                        ...settings.memory,
                        semanticArchiveSelectionEnabled: e.target.checked,
                      },
                    })
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 rounded"
                />
                <span>
                  <span className="font-medium">啟用 AI 語意智慧挑卡</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-secondary)]">
                    送出對話前由記憶模型依語意檢索最相關的事實卡，打破關鍵字死角；無卡片時自動跳過，逾時或失敗將自動退回純關鍵字比對。
                  </span>
                </span>
              </label>

              {settings.memory.semanticArchiveSelectionEnabled && (
                <div className="flex flex-wrap items-center gap-2 pl-6.5 text-xs text-[var(--text-secondary)]">
                  <label htmlFor="mem-semantic-timeout" className="shrink-0">
                    語意挑卡逾時上限（毫秒）
                  </label>
                  <input
                    id="mem-semantic-timeout"
                    type="number"
                    min={1000}
                    max={15000}
                    step={500}
                    value={settings.memory.semanticSelectionTimeoutMs}
                    onChange={(e) => {
                      const parsed = Number(e.target.value);
                      void updateSettings({
                        memory: {
                          ...settings.memory,
                          semanticSelectionTimeoutMs: Number.isFinite(parsed)
                            ? Math.min(15000, Math.max(1000, Math.floor(parsed)))
                            : 4000,
                        },
                      });
                    }}
                    className="tabular-nums w-24 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <span>預設 4000ms，逾時自動降級不卡頓</span>
                </div>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="mem-interval-turns"
                className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
              >
                觸發頻率（每幾輪對話）
              </label>
              <input
                id="mem-interval-turns"
                type="number"
                min={1}
                max={10}
                value={settings.memory.updateIntervalTurns}
                onChange={(e) =>
                  void updateSettings({
                    memory: {
                      ...settings.memory,
                      updateIntervalTurns: Math.min(10, Math.max(1, Number(e.target.value) || 1)),
                    },
                  })
                }
                className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div>
              <label
                htmlFor="mem-archive-window"
                className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
              >
                歸檔關鍵字掃描則數
              </label>
              <input
                id="mem-archive-window"
                type="number"
                min={1}
                max={20}
                value={settings.memory.archiveTriggerWindow}
                onChange={(e) =>
                  void updateSettings({
                    memory: {
                      ...settings.memory,
                      archiveTriggerWindow: Math.min(20, Math.max(1, Number(e.target.value) || 5)),
                    },
                  })
                }
                className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div>
              <label
                htmlFor="mem-max-archives"
                className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
              >
                單次最多喚起歸檔數
              </label>
              <input
                id="mem-max-archives"
                type="number"
                min={0}
                max={10}
                value={settings.memory.maxTriggeredArchives}
                onChange={(e) =>
                  void updateSettings({
                    memory: {
                      ...settings.memory,
                      maxTriggeredArchives: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                    },
                  })
                }
                className="tabular-nums w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4">
            <span className="block text-sm font-medium text-[var(--text-primary)]">
              背景更新使用模型（重用已設定之引擎 API Key 與端點）
            </span>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['follow_main', '跟隨主對話引擎與模型'],
                  ['custom', '獨立指定快速省費模型'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    void updateSettings({
                      memory: { ...settings.memory, modelMode: mode },
                    })
                  }
                  className={`tavern-transition rounded-lg border px-3 py-2 text-sm font-medium ${
                    settings.memory.modelMode === mode
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {settings.memory.modelMode === 'custom' && (
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="mem-custom-provider"
                    className="mb-1 block text-[13px] text-[var(--text-secondary)]"
                  >
                    記憶更新引擎
                  </label>
                  <select
                    id="mem-custom-provider"
                    value={settings.memory.customProvider}
                    onChange={(e) => {
                      const nextProvider = e.target.value as ProviderType;
                      const defaultModel =
                        nextProvider === 'gemini'
                          ? settings.gemini.model || 'gemini-2.5-flash'
                          : nextProvider === 'vertex'
                            ? settings.vertex.model || 'gemini-2.5-flash'
                            : nextProvider === 'openai'
                              ? settings.openai.model || 'gpt-6.2-sol'
                              : nextProvider === 'claude'
                                ? settings.claude.model || 'claude-haiku-5-5'
                                : nextProvider === 'grok'
                                  ? settings.grok.model || 'grok-4.6'
                                  : settings.local.model;
                      void updateSettings({
                        memory: {
                          ...settings.memory,
                          customProvider: nextProvider,
                          customModel: defaultModel,
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    <option value="gemini">Gemini API</option>
                    <option value="vertex">Vertex AI</option>
                    <option value="openai">OpenAI</option>
                    <option value="claude">Claude (Anthropic)</option>
                    <option value="grok">Grok (xAI)</option>
                    {!hideLocalProvider && <option value="local">本地 LLM</option>}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="mem-custom-model"
                    className="mb-1 block text-[13px] text-[var(--text-secondary)]"
                  >
                    專屬 Model ID（例如 gemini-2.5-flash / claude-haiku-5-5）
                  </label>
                  <input
                    id="mem-custom-model"
                    list="mem-custom-model-suggestions"
                    type="text"
                    value={settings.memory.customModel}
                    onChange={(e) =>
                      void updateSettings({
                        memory: { ...settings.memory, customModel: e.target.value },
                      })
                    }
                    placeholder="輸入 Model ID"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                  <datalist id="mem-custom-model-suggestions">
                    {(settings.memory.customProvider === 'gemini'
                      ? settings.gemini.cachedModels.length > 0
                        ? settings.gemini.cachedModels.map((m) => m.id)
                        : [...DEFAULT_GEMINI_MODELS]
                      : settings.memory.customProvider === 'vertex'
                        ? getDefaultVertexModelOptions(settings.vertex.customModels).map((m) => m.id)
                        : settings.memory.customProvider === 'openai'
                          ? settings.openai.cachedModels.length > 0
                            ? settings.openai.cachedModels.map((m) => m.id)
                            : [...DEFAULT_OPENAI_MODELS]
                          : settings.memory.customProvider === 'claude'
                            ? settings.claude.cachedModels.length > 0
                              ? settings.claude.cachedModels.map((m) => m.id)
                              : [...DEFAULT_CLAUDE_MODELS]
                            : settings.memory.customProvider === 'grok'
                              ? settings.grok.cachedModels.length > 0
                                ? settings.grok.cachedModels.map((m) => m.id)
                                : [...DEFAULT_GROK_MODELS]
                              : settings.local.cachedModels.map((m) => m.id)
                    ).map((id) => (
                      <option key={id} value={id} />
                    ))}
                  </datalist>
                </div>
              </div>
            )}

            <p className="text-[13px] text-[var(--text-secondary)]">
              背景提取固定採用低溫度（0.2）與最低思考開銷，並強制保護已鎖定條目不被覆寫。
            </p>
          </div>

          {/* 記憶提示詞管理區塊（Phase 2.2） */}
          <div
            ref={memoryPromptsRef}
            id="settings-memory-prompts"
            className="space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  記憶提示詞管理
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  下方直接顯示目前實際生效的完整提示詞原文，修改後即時套用並反映於「檢視最終 Prompt」。
                </p>
              </div>
              <button
                type="button"
                disabled={
                  !settings.memory.updaterSystemPrompt?.trim() &&
                  !settings.memory.resolvedGuardrailPrompt?.trim() &&
                  !settings.memory.archiveGuardrailPrompt?.trim()
                }
                onClick={() =>
                  void updateSettings({
                    memory: {
                      ...settings.memory,
                      updaterSystemPrompt: '',
                      resolvedGuardrailPrompt: '',
                      archiveGuardrailPrompt: '',
                    },
                  })
                }
                className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>恢復預設提示詞</span>
              </button>
            </div>

            <MemoryPromptEditorField
              id="mem-prompt-updater"
              label="背景記憶更新系統提示詞"
              hint="提醒：修改時請保留「僅輸出純 JSON」與 5 個頂層欄位結構規範（currentScene / characters / activeArcs / resolvedMilestones / archive），避免背景解析失敗。"
              customValue={settings.memory.updaterSystemPrompt}
              defaultValue={DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT}
              rows={8}
              onChange={(val) =>
                void updateSettings({
                  memory: { ...settings.memory, updaterSystemPrompt: val },
                })
              }
            />

            <MemoryPromptEditorField
              id="mem-prompt-resolved"
              label="已結案里程碑防重複約束語"
              hint="注入於區域 2「已結案的過往里程碑」區塊開頭，支援 {{user}} 與 {{char}} 巨集替換。"
              customValue={settings.memory.resolvedGuardrailPrompt}
              defaultValue={DEFAULT_MEMORY_RESOLVED_GUARDRAIL}
              rows={3}
              onChange={(val) =>
                void updateSettings({
                  memory: { ...settings.memory, resolvedGuardrailPrompt: val },
                })
              }
            />

            <MemoryPromptEditorField
              id="mem-prompt-archive"
              label="關鍵事實與歸檔約束語"
              hint="注入於區域 2「按需喚起的關鍵事實與歷史歸檔」區塊開頭，要求模型嚴格遵守既定說詞與資訊差，並防止將過往事件誤認為當下發生。"
              customValue={settings.memory.archiveGuardrailPrompt}
              defaultValue={DEFAULT_MEMORY_ARCHIVE_GUARDRAIL}
              rows={3}
              onChange={(val) =>
                void updateSettings({
                  memory: { ...settings.memory, archiveGuardrailPrompt: val },
                })
              }
            />
          </div>
        </div>
      )}

      {/* 分頁 5：純本機資料備份與跨裝置同步（嚴格排除金鑰） */}
      {activeTab === 'backup' && (
        <div className="space-y-5">
          <div className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3 text-[13px] text-[var(--text-secondary)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
            <span>
              <strong>安全匯出保證</strong>：備份 JSON 僅包含角色卡（含頭像）、對話紀錄、動態記憶快照、世界書、預設集、使用者人設與介面偏好，
              <strong>嚴格排除所有引擎之 API Key、Vertex Project ID 與自訂端點網址（Base URL）</strong>，可安心於電腦與 Android 手機間互傳。
            </span>
          </div>

          {backupNotice && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                backupNotice.ok
                  ? 'border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]'
                  : 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
              }`}
            >
              {backupNotice.text}
            </div>
          )}

          {/* 匯出區塊 */}
          <section className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">匯出完整本機備份</h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              將目前裝置的所有創作與記憶資料打包成單一 JSON 檔案（不含任何金鑰）。
            </p>
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => void handleExportBackup()}
              className="tavern-transition inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {backupBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              <span>匯出無金鑰備份檔（JSON）</span>
            </button>
          </section>

          {/* 匯入區塊 */}
          <section className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">匯入備份還原或同步</h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              選擇從電腦或 Android 匯出的 LiteTavern JSON 備份檔；無論選擇合併或覆蓋模式，本機既有的 API Key 皆完整保留不被清空。
            </p>

            <div>
              <input
                ref={backupFileRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleSelectBackupFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => backupFileRef.current?.click()}
                className="tavern-transition inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
              >
                <Upload className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                <span>選擇備份 JSON 檔案…</span>
              </button>
            </div>

            {pendingBackup && (
              <div className="space-y-3 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-sidebar)] p-4">
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  備份檔案摘要確認
                </div>
                <div className="tabular-nums grid grid-cols-2 gap-2 text-[13px] text-[var(--text-secondary)] sm:grid-cols-4">
                  <div>角色卡：{pendingBackup.summary.characters}</div>
                  <div>對話紀錄：{pendingBackup.summary.chats}</div>
                  <div>訊息總數：{pendingBackup.summary.messages}</div>
                  <div>記憶快照：{pendingBackup.summary.memorySnapshots}</div>
                  <div>世界書條目：{pendingBackup.summary.lorebooks}</div>
                  <div>預設集：{pendingBackup.summary.presets}</div>
                  <div>使用者人設：{pendingBackup.summary.personas}</div>
                </div>

                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3 text-sm">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="radio"
                      name="backup-import-mode"
                      checked={importMode === 'merge'}
                      onChange={() => setImportMode('merge')}
                      className="mt-1 h-4 w-4"
                    />
                    <span>
                      <strong className="text-[var(--text-primary)]">安全合併匯入（推薦預設）</strong>
                      <span className="block text-xs text-[var(--text-secondary)]">
                        保留本機既有資料，依 ID 更新或新增匯入項目，不覆蓋本機 API Key。
                      </span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="radio"
                      name="backup-import-mode"
                      checked={importMode === 'overwrite'}
                      onChange={() => setImportMode('overwrite')}
                      className="mt-1 h-4 w-4"
                    />
                    <span>
                      <strong className="text-[var(--danger)]">完整覆蓋匯入</strong>
                      <span className="block text-xs text-[var(--text-secondary)]">
                        清空本機角色/對話/記憶/世界書後寫入備份檔（依然完整保留本機 API Key 與連線設定）。
                      </span>
                    </span>
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPendingBackup(null)}
                    className="tavern-transition rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => void handleConfirmImportBackup()}
                    className="tavern-transition rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    執行匯入
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 系統還原與一鍵初始化區塊 */}
          <section
            ref={resetSectionRef}
            id="settings-system-reset"
            className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  系統還原與初始化
                </h2>
                <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                  若提示詞、採樣參數或顯示與記憶偏好被調亂，可安全還原為乾淨的出廠預設值，不影響角色卡、對話紀錄與動態記憶。
                </p>
              </div>
            </div>

            {resetNotice && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-sm ${
                  resetNotice.ok
                    ? 'border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]'
                    : 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
                }`}
              >
                {resetNotice.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{resetNotice.text}</span>
              </div>
            )}

            {!confirmResetOpen ? (
              <div>
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => {
                    setConfirmResetOpen(true);
                    setResetClearApiKeys(false);
                    setResetNotice(null);
                  }}
                  className="tavern-transition inline-flex items-center gap-2 rounded-lg border border-[var(--danger)]/45 bg-[var(--danger)]/10 px-4 py-2 text-sm font-medium text-[var(--danger)] hover:bg-[var(--danger)]/18 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>一鍵初始化全部設定與提示詞</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-[var(--danger)]/50 bg-[var(--bg-sidebar)] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
                  <span>確認初始化全部設定與提示詞？</span>
                </div>

                <div className="grid gap-2.5 text-[13px] sm:grid-cols-2">
                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
                    <div className="mb-1 font-medium text-[var(--accent)]">將會還原為出廠預設</div>
                    <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                      <li>所有介面與對話著色偏好（著色開關、隱藏外框、雙色配色）</li>
                      <li>思考強度設定、安全過濾偏好與本地 LLM 模板相容開關</li>
                      <li>動態記憶偏好與三段記憶提示詞（回歸系統內建）</li>
                      <li>系統預設集（Main Prompt / PHI / 採樣參數）並切換啟用之</li>
                    </ul>
                  </div>
                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
                    <div className="mb-1 font-medium text-[var(--success)]">將會完整保留</div>
                    <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                      <li>所有角色卡（含頭像與多開場白）</li>
                      <li>所有對話紀錄、訊息與動態記憶快照</li>
                      <li>所有世界書條目與使用者人設</li>
                      <li>其他已另存的自訂預設集</li>
                    </ul>
                  </div>
                </div>

                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={resetClearApiKeys}
                      onChange={(e) => setResetClearApiKeys(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded"
                    />
                    <span>同時清除本機儲存的 API 金鑰與連線設定</span>
                  </label>

                  {resetClearApiKeys && (
                    <div className="flex items-start gap-2 rounded-md border border-[var(--danger)]/45 bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        警示：勾選此項將會一併清除 Gemini / Vertex AI / OpenAI / Claude / Grok / 本地 LLM 的所有 API Key、Project ID、自訂端點與模型清單快取，初始化後需重新填寫金鑰才能生成回覆。
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={() => {
                      setConfirmResetOpen(false);
                      setResetClearApiKeys(false);
                    }}
                    className="tavern-transition rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={() => void handleConfirmResetAll()}
                    className="tavern-transition inline-flex items-center gap-1.5 rounded-lg bg-[var(--danger)] px-4 py-1.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {resetBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    <span>確認初始化</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </ModalDialog>
  );
}
