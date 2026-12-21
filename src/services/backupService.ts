import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { db, normalizeAppSettings, type LiteTavernDB } from '../db';
import type {
  AppSettings,
  Character,
  Chat,
  DisplaySettings,
  LorebookEntry,
  MemorySnapshot,
  Message,
  Preset,
  UserPersona,
} from '../types';
import { isAndroidNative } from './transport';

export const BACKUP_SCHEMA_VERSION = 1;

/** 僅白名單允許匯出的非機密記憶偏好（嚴格排除任何引擎金鑰與端點） */
export interface SafeMemoryPreferences {
  enabled: boolean;
  autoUpdateEnabled: boolean;
  updateIntervalTurns: number;
  modelMode: 'follow_main' | 'custom';
  archiveTriggerWindow: number;
  maxTriggeredArchives: number;
  semanticArchiveSelectionEnabled?: boolean;
  semanticSelectionTimeoutMs?: number;
  updaterSystemPrompt?: string;
  resolvedGuardrailPrompt?: string;
  archiveGuardrailPrompt?: string;
}

export interface SafeBackupPreferences {
  activePresetId: string;
  activePersonaId: string;
  lorebookTriggerWindow: number;
  display: DisplaySettings;
  memory: SafeMemoryPreferences;
}

export interface LiteTavernBackupPayload {
  app: 'LiteTavern';
  schemaVersion: number;
  exportedAt: string;
  data: {
    characters: Character[];
    chats: Chat[];
    messages: Message[];
    memorySnapshots: MemorySnapshot[];
    presets: Preset[];
    personas: UserPersona[];
    lorebooks: LorebookEntry[];
  };
  preferences: SafeBackupPreferences;
}

export interface BackupSummary {
  exportedAt: string;
  schemaVersion: number;
  characters: number;
  chats: number;
  messages: number;
  memorySnapshots: number;
  presets: number;
  personas: number;
  lorebooks: number;
}

const FORBIDDEN_SECRET_KEY_PATTERN =
  /apiKey|projectId|baseUrl|authorization|secret|password|credential|x-goog-api-key|x-api-key/i;

/**
 * 縱深防禦：遞迴掃描並硬性剝離任何疑似機密欄位，確保備份 JSON 絕不外洩金鑰或端點。
 */
function stripSecretKeysDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretKeysDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_SECRET_KEY_PATTERN.test(k)) {
        continue;
      }
      out[k] = stripSecretKeysDeep(v);
    }
    return out as T;
  }
  return value;
}

export function buildSafePreferences(settings: AppSettings): SafeBackupPreferences {
  const normalized = normalizeAppSettings(settings);
  return {
    activePresetId: normalized.activePresetId,
    activePersonaId: normalized.activePersonaId,
    lorebookTriggerWindow: normalized.lorebookTriggerWindow,
    display: {
      enableRoleplayHighlight: normalized.display.enableRoleplayHighlight,
      hideHighlightDelimiters: normalized.display.hideHighlightDelimiters,
      actionTextColor: normalized.display.actionTextColor,
      emphasisTextColor: normalized.display.emphasisTextColor,
      theme: normalized.display.theme,
      fontFamily: normalized.display.fontFamily,
      fontSize: normalized.display.fontSize,
      lineHeight: normalized.display.lineHeight,
      paragraphSpacing: normalized.display.paragraphSpacing,
      contentMaxWidth: normalized.display.contentMaxWidth,
    },
    memory: {
      enabled: normalized.memory.enabled,
      autoUpdateEnabled: normalized.memory.autoUpdateEnabled,
      updateIntervalTurns: normalized.memory.updateIntervalTurns,
      modelMode: normalized.memory.modelMode,
      archiveTriggerWindow: normalized.memory.archiveTriggerWindow,
      maxTriggeredArchives: normalized.memory.maxTriggeredArchives,
      semanticArchiveSelectionEnabled: normalized.memory.semanticArchiveSelectionEnabled,
      semanticSelectionTimeoutMs: normalized.memory.semanticSelectionTimeoutMs,
      updaterSystemPrompt: normalized.memory.updaterSystemPrompt ?? '',
      resolvedGuardrailPrompt: normalized.memory.resolvedGuardrailPrompt ?? '',
      archiveGuardrailPrompt: normalized.memory.archiveGuardrailPrompt ?? '',
    },
  };
}

export function buildSafeBackupPayload(input: {
  characters: Character[];
  chats: Chat[];
  messages: Message[];
  memorySnapshots: MemorySnapshot[];
  presets: Preset[];
  personas: UserPersona[];
  lorebooks: LorebookEntry[];
  settings: AppSettings;
}): LiteTavernBackupPayload {
  const payload: LiteTavernBackupPayload = {
    app: 'LiteTavern',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      characters: input.characters,
      chats: input.chats,
      messages: input.messages,
      memorySnapshots: input.memorySnapshots,
      presets: input.presets,
      personas: input.personas,
      lorebooks: input.lorebooks,
    },
    preferences: buildSafePreferences(input.settings),
  };

  return stripSecretKeysDeep(payload);
}

export async function exportDatabaseBackup(database: LiteTavernDB = db): Promise<LiteTavernBackupPayload> {
  const [characters, chats, messages, memorySnapshots, presets, personas, lorebooks, storedSettings] =
    await Promise.all([
      database.characters.toArray(),
      database.chats.toArray(),
      database.messages.toArray(),
      database.memorySnapshots.toArray(),
      database.presets.toArray(),
      database.personas.toArray(),
      database.lorebooks.toArray(),
      database.settings.get('app'),
    ]);

  return buildSafeBackupPayload({
    characters,
    chats,
    messages,
    memorySnapshots,
    presets,
    personas,
    lorebooks,
    settings: normalizeAppSettings(storedSettings),
  });
}

export function parseBackupJson(jsonText: string): {
  backup: LiteTavernBackupPayload;
  summary: BackupSummary;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('備份檔 JSON 解析失敗，請確認檔案未損毀');
  }

  if (!raw || typeof raw !== 'object') {
    throw new Error('備份檔格式無效');
  }

  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'LiteTavern' || !obj.data || typeof obj.data !== 'object') {
    throw new Error('這不是有效的 LiteTavern 備份檔案');
  }

  const data = obj.data as Record<string, unknown>;
  const asArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

  const backup: LiteTavernBackupPayload = stripSecretKeysDeep({
    app: 'LiteTavern',
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
    data: {
      characters: asArray<Character>(data.characters),
      chats: asArray<Chat>(data.chats),
      messages: asArray<Message>(data.messages),
      memorySnapshots: asArray<MemorySnapshot>(data.memorySnapshots),
      presets: asArray<Preset>(data.presets),
      personas: asArray<UserPersona>(data.personas),
      lorebooks: asArray<LorebookEntry>(data.lorebooks),
    },
    preferences: (obj.preferences && typeof obj.preferences === 'object'
      ? obj.preferences
      : {}) as SafeBackupPreferences,
  });

  return {
    backup,
    summary: {
      exportedAt: backup.exportedAt,
      schemaVersion: backup.schemaVersion,
      characters: backup.data.characters.length,
      chats: backup.data.chats.length,
      messages: backup.data.messages.length,
      memorySnapshots: backup.data.memorySnapshots.length,
      presets: backup.data.presets.length,
      personas: backup.data.personas.length,
      lorebooks: backup.data.lorebooks.length,
    },
  };
}

/**
 * 匯入備份（merge 安全合併 / overwrite 完整覆蓋），
 * 兩種模式皆嚴格保留本機既有的 API Key、Vertex Project ID 與本地 LLM 連線設定。
 */
export async function importDatabaseBackup(
  backup: LiteTavernBackupPayload,
  mode: 'merge' | 'overwrite' = 'merge',
  database: LiteTavernDB = db,
): Promise<void> {
  const existingSettings = normalizeAppSettings(await database.settings.get('app'));
  const prefs = backup.preferences;

  const nextSettings: AppSettings = normalizeAppSettings({
    ...existingSettings,
    // 僅合併非機密偏好，絕對保留本機 6 大引擎連線金鑰與端點
    activePresetId: prefs?.activePresetId || existingSettings.activePresetId,
    activePersonaId: prefs?.activePersonaId || existingSettings.activePersonaId,
    lorebookTriggerWindow:
      typeof prefs?.lorebookTriggerWindow === 'number'
        ? prefs.lorebookTriggerWindow
        : existingSettings.lorebookTriggerWindow,
    display: {
      ...existingSettings.display,
      ...(prefs?.display ?? {}),
    },
    memory: {
      ...existingSettings.memory,
      ...(prefs?.memory ?? {}),
      // 強制維持本機既有的獨立模型供應商與模型設定
      customProvider: existingSettings.memory.customProvider,
      customModel: existingSettings.memory.customModel,
    },
    gemini: existingSettings.gemini,
    vertex: existingSettings.vertex,
    openai: existingSettings.openai,
    claude: existingSettings.claude,
    grok: existingSettings.grok,
    local: existingSettings.local,
  });

  await database.transaction(
    'rw',
    [
      database.characters,
      database.chats,
      database.messages,
      database.memorySnapshots,
      database.presets,
      database.personas,
      database.lorebooks,
      database.settings,
    ],
    async () => {
      if (mode === 'overwrite') {
        await Promise.all([
          database.characters.clear(),
          database.chats.clear(),
          database.messages.clear(),
          database.memorySnapshots.clear(),
          database.presets.clear(),
          database.personas.clear(),
          database.lorebooks.clear(),
        ]);
      }

      if (backup.data.characters.length > 0) await database.characters.bulkPut(backup.data.characters);
      if (backup.data.chats.length > 0) await database.chats.bulkPut(backup.data.chats);
      if (backup.data.messages.length > 0) await database.messages.bulkPut(backup.data.messages);
      if (backup.data.memorySnapshots.length > 0) {
        await database.memorySnapshots.bulkPut(backup.data.memorySnapshots);
      }
      if (backup.data.presets.length > 0) await database.presets.bulkPut(backup.data.presets);
      if (backup.data.personas.length > 0) await database.personas.bulkPut(backup.data.personas);
      if (backup.data.lorebooks.length > 0) await database.lorebooks.bulkPut(backup.data.lorebooks);

      await database.settings.put(nextSettings);
    },
  );
}

export function makeBackupFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `LiteTavern-backup-${stamp}.json`;
}

/**
 * 跨平台匯出檔案：
 * - Android 原生：優先使用 Capacitor Filesystem + Share 分享匯出，失敗時降級複製到剪貼簿
 * - 桌機瀏覽器：直接觸發 Blob 檔案下載
 */
export async function saveBackupFile(jsonText: string, filename = makeBackupFilename()): Promise<string> {
  if (isAndroidNative()) {
    try {
      const written = await Filesystem.writeFile({
        path: filename,
        data: jsonText,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: '匯出 LiteTavern 本機備份',
        text: 'LiteTavern 純本機備份檔（不含任何 API 金鑰）',
        url: written.uri,
        dialogTitle: '儲存或分享 LiteTavern 備份檔',
      });
      return `已透過系統分享匯出 ${filename}`;
    } catch {
      await navigator.clipboard.writeText(jsonText).catch(() => {});
      return '無法直接開啟系統分享，已將備份 JSON 複製至剪貼簿。';
    }
  }

  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return `已下載備份檔案 ${filename}（已排除所有 API Key 與連線金鑰）`;
}
