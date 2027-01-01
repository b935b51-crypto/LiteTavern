import type {
  ActivePlotArc,
  ArchiveTriggerSource,
  CharacterDynamicProfile,
  DynamicMemoryState,
  EpisodicArchiveEntry,
  MemorySnapshot,
  Message,
  ResolvedMilestone,
} from '../types';
import { getActiveMessageText } from './promptBuilder';

export const DEFAULT_MEMORY_RESOLVED_GUARDRAIL =
  '以下事件皆已徹底結束並成為既定事實，僅用於維持角色成長與世界觀一致。除非 {{user}} 在最新對話中主動提及，否則絕對禁止主動重提細節、再次演繹相同衝突或反覆感嘆。';

export const DEFAULT_MEMORY_ARCHIVE_GUARDRAIL =
  '以下為過往確立的關鍵事實、對外說詞、人物資訊差與背景歸檔。請嚴格遵守既定理由、約定條件與誰知情／誰不知情的邊界，切勿自行篡改細節；除非當前劇情自然涉及，否則不須刻意重提，亦切勿誤認為正在發生。';

export function resolveEffectivePrompt(custom: string | undefined, fallback: string): string {
  const clean = (custom ?? '').trim();
  return clean.length > 0 ? clean : fallback;
}

export function createEmptyMemoryState(): DynamicMemoryState {
  return {
    currentScene: {
      time: '',
      location: '',
      situation: '',
    },
    characters: [],
    activeArcs: [],
    resolvedMilestones: [],
    archive: [],
  };
}

export function cloneMemoryState(state: DynamicMemoryState): DynamicMemoryState {
  return {
    currentScene: { ...state.currentScene },
    characters: state.characters.map((c) => ({ ...c })),
    activeArcs: state.activeArcs.map((a) => ({ ...a })),
    resolvedMilestones: state.resolvedMilestones.map((m) => ({ ...m })),
    archive: state.archive.map((e) => ({ ...e, keywords: [...e.keywords] })),
  };
}

export function isMemoryStateEmpty(state?: DynamicMemoryState | null): boolean {
  if (!state) return true;
  const hasScene = Boolean(
    state.currentScene.time.trim() ||
      state.currentScene.location.trim() ||
      state.currentScene.situation.trim(),
  );
  return (
    !hasScene &&
    state.characters.length === 0 &&
    state.activeArcs.length === 0 &&
    state.resolvedMilestones.length === 0 &&
    state.archive.length === 0
  );
}

export function getMessageAnchorSwipeIndex(msg: Pick<Message, 'role' | 'activeSwipeIndex'>): number {
  return msg.role === 'user' ? 0 : msg.activeSwipeIndex;
}

/**
 * 計算當前對話真正生效的記憶快照：
 * 依 order 排序的 messages 由後往前搜尋，找出第一個同時符合
 * anchorMessageId === msg.id 且 anchorSwipeIndex === 當下有效 swipe 的最新快照。
 * 若使用者切換 Swipe 或截斷刪除，平行宇宙的舊快照會自動失效並倒帶回更早的有效節點。
 */
export function resolveActiveMemorySnapshot(
  messages: Message[],
  snapshots: MemorySnapshot[],
): MemorySnapshot | null {
  if (snapshots.length === 0) return null;

  const byAnchor = new Map<string, MemorySnapshot>();
  for (const snap of snapshots) {
    const key = `${snap.anchorMessageId}::${snap.anchorSwipeIndex}`;
    const existing = byAnchor.get(key);
    if (!existing || snap.updatedAt >= existing.updatedAt) {
      byAnchor.set(key, snap);
    }
  }

  const sortedMessages = [...messages].sort((a, b) => a.order - b.order);
  for (let i = sortedMessages.length - 1; i >= 0; i -= 1) {
    const msg = sortedMessages[i];
    const swipeIdx = getMessageAnchorSwipeIndex(msg);
    const matched = byAnchor.get(`${msg.id}::${swipeIdx}`);
    if (matched) {
      return matched;
    }
  }

  // 若對話尚未有任何訊息但使用者先手動編輯過記憶，退回尋找空錨點快照
  return byAnchor.get('::0') ?? null;
}

/**
 * 計算自上一份生效快照之後新增的「使用者 → AI」對話輪數。
 */
export function countNewTurnsSinceSnapshot(
  messages: Message[],
  activeSnapshot: MemorySnapshot | null,
): number {
  const anchorOrder = activeSnapshot ? activeSnapshot.anchorOrder : -1;
  const newer = messages.filter((m) => m.order > anchorOrder);
  const userCount = newer.filter((m) => m.role === 'user').length;
  const assistantCount = newer.filter((m) => m.role === 'assistant').length;
  return Math.min(userCount, assistantCount);
}

/**
 * 為對話分支深拷貝截至目標節點的有效快照，並正確重映射 chatId 與 anchorMessageId。
 */
export function cloneSnapshotsForBranch(
  snapshots: MemorySnapshot[],
  oldToNewMessageId: Map<string, string>,
  newChatId: string,
): MemorySnapshot[] {
  const result: MemorySnapshot[] = [];
  for (const snap of snapshots) {
    if (snap.anchorMessageId === '') {
      result.push({
        ...snap,
        id: crypto.randomUUID(),
        chatId: newChatId,
        state: cloneMemoryState(snap.state),
      });
      continue;
    }
    const mappedMsgId = oldToNewMessageId.get(snap.anchorMessageId);
    if (!mappedMsgId) continue;
    result.push({
      ...snap,
      id: crypto.randomUUID(),
      chatId: newChatId,
      anchorMessageId: mappedMsgId,
      state: cloneMemoryState(snap.state),
    });
  }
  return result;
}

function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

export interface TriggeredArchivesResult {
  entries: EpisodicArchiveEntry[];
  keywordMatchedIds: Set<string>;
  pinnedIds: Set<string>;
  semanticMatchedIds: Set<string>;
  sourceById: Record<string, ArchiveTriggerSource>;
}

/**
 * 掃描最近 archiveTriggerWindow 則對話內容，比對第三層關鍵事實與歸檔條目的關鍵字，
 * 並依「① pinned 釘選 → ② 關鍵字命中 → ③ AI 語意挑中」順序去重融合（上限 maxTriggeredArchives）。
 */
export function resolveTriggeredArchives(
  archive: EpisodicArchiveEntry[],
  messages: Message[],
  options: {
    archiveTriggerWindow?: number;
    maxTriggeredArchives?: number;
    semanticSelectedIds?: string[];
  } = {},
): TriggeredArchivesResult {
  const windowSize = Math.max(1, Math.floor(options.archiveTriggerWindow ?? 5));
  const maxEntries = Math.max(0, Math.floor(options.maxTriggeredArchives ?? 5));

  const keywordMatchedIds = new Set<string>();
  const pinnedIds = new Set<string>();
  const semanticMatchedIds = new Set<string>();
  const sourceById: Record<string, ArchiveTriggerSource> = {};

  if (archive.length === 0 || maxEntries === 0) {
    return { entries: [], keywordMatchedIds, pinnedIds, semanticMatchedIds, sourceById };
  }

  const archiveById = new Map<string, EpisodicArchiveEntry>();
  const sortedMessages = [...messages].sort((a, b) => a.order - b.order);
  const recentCorpus = normalizeForMatch(
    sortedMessages
      .slice(-windowSize)
      .map((m) => getActiveMessageText(m))
      .join(' '),
  );

  for (const entry of archive) {
    archiveById.set(entry.id, entry);
    if (entry.pinned) {
      pinnedIds.add(entry.id);
    }
    if (recentCorpus) {
      const hit = entry.keywords.some((kw) => {
        const cleanKw = normalizeForMatch(kw);
        return cleanKw.length > 0 && recentCorpus.includes(cleanKw);
      });
      if (hit) {
        keywordMatchedIds.add(entry.id);
      }
    }
  }

  const orderedSemanticIds: string[] = [];
  for (const rawId of options.semanticSelectedIds ?? []) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (id && archiveById.has(id) && !semanticMatchedIds.has(id)) {
      semanticMatchedIds.add(id);
      orderedSemanticIds.push(id);
    }
  }

  const selected: EpisodicArchiveEntry[] = [];
  const added = new Set<string>();

  // ① 釘選條目優先
  for (const entry of archive) {
    if (selected.length >= maxEntries) break;
    if (pinnedIds.has(entry.id) && !added.has(entry.id)) {
      selected.push(entry);
      added.add(entry.id);
      sourceById[entry.id] = 'pinned';
    }
  }

  // ② 其次依關鍵字命中喚起（方案 A）
  for (const entry of archive) {
    if (selected.length >= maxEntries) break;
    if (keywordMatchedIds.has(entry.id) && !added.has(entry.id)) {
      selected.push(entry);
      added.add(entry.id);
      sourceById[entry.id] = 'keyword';
    }
  }

  // ③ 最後補入 AI 語意挑中卡片（方案 B，保留模型排序）
  for (const id of orderedSemanticIds) {
    if (selected.length >= maxEntries) break;
    const entry = archiveById.get(id);
    if (entry && !added.has(entry.id)) {
      selected.push(entry);
      added.add(entry.id);
      sourceById[entry.id] = 'semantic';
    }
  }

  return { entries: selected, keywordMatchedIds, pinnedIds, semanticMatchedIds, sourceById };
}

export interface FormatDynamicMemoryOptions {
  archiveTriggerWindow?: number;
  maxTriggeredArchives?: number;
  semanticSelectedIds?: string[];
  resolvedGuardrailPrompt?: string;
  archiveGuardrailPrompt?: string;
}

/**
 * 將三層動態記憶格式化為防重複、結構隔離的區域 2 動態脈絡區塊。
 * 若記憶為空，回傳空字串，絕不注入任何多餘字元。
 */
export function formatDynamicMemoryBlock(
  state: DynamicMemoryState | null | undefined,
  messages: Message[],
  options: FormatDynamicMemoryOptions = {},
): string {
  if (!state || isMemoryStateEmpty(state)) {
    return '';
  }

  const blocks: string[] = [];

  // 1. 當前即時狀態
  const liveLines: string[] = [];
  const { time, location, situation } = state.currentScene;
  if (time.trim() || location.trim() || situation.trim()) {
    const sceneParts: string[] = [];
    if (time.trim()) sceneParts.push(`時間：${time.trim()}`);
    if (location.trim()) sceneParts.push(`地點：${location.trim()}`);
    if (situation.trim()) sceneParts.push(`當前情境：${situation.trim()}`);
    liveLines.push(`- 場景狀態｜${sceneParts.join('；')}`);
  }

  if (state.characters.length > 0) {
    liveLines.push('- 角色動態狀態：');
    for (const c of state.characters) {
      const details: string[] = [];
      if (c.relationshipToUser.trim()) details.push(`對 {{user}} 關係：${c.relationshipToUser.trim()}`);
      if (c.relationshipsWithOthers?.trim()) {
        details.push(`對同組角色關係：${c.relationshipsWithOthers.trim()}`);
      }
      if (c.personalityEvolution.trim()) details.push(`性格演變：${c.personalityEvolution.trim()}`);
      if (c.currentEmotionalState.trim()) details.push(`當下情緒：${c.currentEmotionalState.trim()}`);
      if (c.knownFactsAboutUser.trim()) details.push(`對 {{user}} 認知：${c.knownFactsAboutUser.trim()}`);
      if (details.length > 0) {
        liveLines.push(`  • ${c.name.trim()}：${details.join('｜')}`);
      }
    }
  }

  if (state.activeArcs.length > 0) {
    liveLines.push('- 進行中未完事項（Active Arcs）：');
    for (const arc of state.activeArcs) {
      const statusText = arc.status.trim() ? `（進度：${arc.status.trim()}）` : '';
      liveLines.push(`  • ${arc.title.trim()}${statusText}`);
    }
  }

  if (liveLines.length > 0) {
    blocks.push(
      ['[當前即時狀態 — 作為本輪場景與行為基準]', ...liveLines].join('\n'),
    );
  }

  // 2. 已結案的過往里程碑（含防重複硬約束）
  if (state.resolvedMilestones.length > 0) {
    const milestoneLines = state.resolvedMilestones
      .filter((m) => m.summary.trim() || m.impact.trim())
      .map((m) => {
        const impactPart = m.impact.trim() ? `（影響：${m.impact.trim()}）` : '';
        return `- ${m.summary.trim()}${impactPart}`;
      });
    if (milestoneLines.length > 0) {
      const resolvedGuardrail = resolveEffectivePrompt(
        options.resolvedGuardrailPrompt,
        DEFAULT_MEMORY_RESOLVED_GUARDRAIL,
      );
      blocks.push(
        [
          '[已結案的過往里程碑 — 僅作背景認知，嚴禁重複演繹]',
          resolvedGuardrail,
          ...milestoneLines,
        ].join('\n'),
      );
    }
  }

  // 3. 按需喚起的關鍵事實與歷史歸檔（釘選 / 關鍵字 / 語意喚起）
  const { entries: triggeredArchives } = resolveTriggeredArchives(state.archive, messages, options);
  if (triggeredArchives.length > 0) {
    const archiveGuardrail = resolveEffectivePrompt(
      options.archiveGuardrailPrompt,
      DEFAULT_MEMORY_ARCHIVE_GUARDRAIL,
    );
    const archiveLines = triggeredArchives.map(
      (entry) => `- 【${entry.title.trim()}】${entry.summary.trim()}`,
    );
    blocks.push(
      ['[按需喚起的關鍵事實與歷史歸檔]', archiveGuardrail, ...archiveLines].join('\n'),
    );
  }

  return blocks.join('\n\n');
}

function asCleanString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function makeShortId(prefix: string, index: number): string {
  return `${prefix}-${Date.now().toString(36)}-${index}`;
}

function normalizeCharacterProfile(raw: unknown): CharacterDynamicProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = asCleanString(obj.name);
  if (!name) return null;
  const relationshipsWithOthers = asCleanString(obj.relationshipsWithOthers);
  return {
    name,
    relationshipToUser: asCleanString(obj.relationshipToUser),
    personalityEvolution: asCleanString(obj.personalityEvolution),
    currentEmotionalState: asCleanString(obj.currentEmotionalState),
    knownFactsAboutUser: asCleanString(obj.knownFactsAboutUser),
    relationshipsWithOthers: relationshipsWithOthers || undefined,
    locked: obj.locked === true ? true : undefined,
  };
}

function normalizeActiveArc(raw: unknown, idx: number): ActivePlotArc | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = asCleanString(obj.title);
  if (!title) return null;
  return {
    id: asCleanString(obj.id) || makeShortId('arc', idx),
    title,
    status: asCleanString(obj.status),
    locked: obj.locked === true ? true : undefined,
  };
}

function normalizeResolvedMilestone(raw: unknown, idx: number): ResolvedMilestone | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const summary = asCleanString(obj.summary);
  if (!summary) return null;
  return {
    id: asCleanString(obj.id) || makeShortId('ms', idx),
    summary,
    impact: asCleanString(obj.impact),
    locked: obj.locked === true ? true : undefined,
  };
}

function normalizeArchiveEntry(
  raw: unknown,
  idx: number,
  defaultCreatedAtOrder = 0,
): EpisodicArchiveEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = asCleanString(obj.title);
  const summary = asCleanString(obj.summary);
  if (!title && !summary) return null;
  const keywords = Array.isArray(obj.keywords)
    ? obj.keywords
        .filter((k): k is string => typeof k === 'string')
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 10)
    : [];
  const createdAtOrder =
    typeof obj.createdAtOrder === 'number' && Number.isFinite(obj.createdAtOrder)
      ? Math.max(0, Math.floor(obj.createdAtOrder))
      : Math.max(0, Math.floor(defaultCreatedAtOrder));
  return {
    id: asCleanString(obj.id) || makeShortId('arch', idx),
    title: title || summary.slice(0, 16),
    keywords,
    summary,
    createdAtOrder,
    pinned: obj.pinned === true ? true : undefined,
    locked: obj.locked === true ? true : undefined,
  };
}

export interface ParsedMemoryUpdate {
  state: DynamicMemoryState;
  archiveMode: 'incremental' | 'full';
  archiveUpserts: EpisodicArchiveEntry[];
  archiveDeletes: string[];
}

export interface ParseMemoryJsonOptions {
  previousState?: DynamicMemoryState | null;
  defaultCreatedAtOrder?: number;
}

export function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * 寬容 JSON 提取器 + 雙模式（增量 archiveUpserts/archiveDeletes 與舊版全量 archive）正規化：
 * - 自動剝離 `<think>...</think>`、Markdown ```json 圍欄與前後解釋文字
 * - 只要存在 `archiveUpserts` 或 `archiveDeletes` 陣列，優先採增量模式（即使同時回傳不完整的 `archive` 亦忽略之）
 * - 否則向下相容舊版全量 `archive` 模式
 */
export function extractAndParseMemoryUpdate(
  rawText: string,
  options: Pick<ParseMemoryJsonOptions, 'defaultCreatedAtOrder'> = {},
): ParsedMemoryUpdate {
  const defaultOrder = Math.max(0, Math.floor(options.defaultCreatedAtOrder ?? 0));

  // 1. 剝離 <think>...</think> 思考區塊
  let cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // 2. 優先擷取 Markdown fenced code block
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // 3. 嘗試直接解析，失敗則擷取最外層平衡大括號物件
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const candidate = extractBalancedJsonObject(cleaned);
    if (!candidate) {
      throw new Error('記憶模型未回傳合法 JSON 物件');
    }
    try {
      parsed = JSON.parse(candidate);
    } catch {
      throw new Error('記憶模型回傳的 JSON 語法解析失敗');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('記憶 JSON 根節點必須為物件');
  }

  const obj = parsed as Record<string, unknown>;
  const hasAnyExpectedKey =
    'currentScene' in obj ||
    'characters' in obj ||
    'activeArcs' in obj ||
    'resolvedMilestones' in obj ||
    'archive' in obj ||
    'archiveUpserts' in obj ||
    'archiveDeletes' in obj;

  if (!hasAnyExpectedKey) {
    throw new Error('回傳的 JSON 缺少動態記憶必要欄位');
  }

  const rawScene =
    obj.currentScene && typeof obj.currentScene === 'object'
      ? (obj.currentScene as Record<string, unknown>)
      : {};

  const hasIncrementalArchive =
    Array.isArray(obj.archiveUpserts) || Array.isArray(obj.archiveDeletes);

  const archiveUpserts = Array.isArray(obj.archiveUpserts)
    ? obj.archiveUpserts
        .map((item, idx) => normalizeArchiveEntry(item, idx, defaultOrder))
        .filter((item): item is EpisodicArchiveEntry => item !== null)
    : [];

  const archiveDeletes = Array.isArray(obj.archiveDeletes)
    ? obj.archiveDeletes
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
        .filter(Boolean)
    : [];

  const fullArchive =
    !hasIncrementalArchive && Array.isArray(obj.archive)
      ? obj.archive
          .map((item, idx) => normalizeArchiveEntry(item, idx, defaultOrder))
          .filter((item): item is EpisodicArchiveEntry => item !== null)
      : [];

  return {
    state: {
      currentScene: {
        time: asCleanString(rawScene.time),
        location: asCleanString(rawScene.location),
        situation: asCleanString(rawScene.situation),
      },
      characters: Array.isArray(obj.characters)
        ? obj.characters
            .map(normalizeCharacterProfile)
            .filter((item): item is CharacterDynamicProfile => item !== null)
        : [],
      activeArcs: Array.isArray(obj.activeArcs)
        ? obj.activeArcs
            .map((item, idx) => normalizeActiveArc(item, idx))
            .filter((item): item is ActivePlotArc => item !== null)
        : [],
      resolvedMilestones: Array.isArray(obj.resolvedMilestones)
        ? obj.resolvedMilestones
            .map((item, idx) => normalizeResolvedMilestone(item, idx))
            .filter((item): item is ResolvedMilestone => item !== null)
        : [],
      archive: hasIncrementalArchive ? archiveUpserts : fullArchive,
    },
    archiveMode: hasIncrementalArchive ? 'incremental' : 'full',
    archiveUpserts,
    archiveDeletes,
  };
}

/**
 * 將第三層增量指令（archiveDeletes + archiveUpserts）套用至既有歸檔陣列：
 * 1. 先依 archiveDeletes 移除指定卡片，但凡原卡片標記 locked: true 者絕對不可刪除
 * 2. 再依 archiveUpserts 覆寫更新既有未鎖定卡片（保留 pinned / 原始建立順序）或新增新卡片
 */
export function applyIncrementalArchiveMerge(
  prevArchive: EpisodicArchiveEntry[],
  archiveUpserts: EpisodicArchiveEntry[],
  archiveDeletes: string[],
  defaultCreatedAtOrder = 0,
): EpisodicArchiveEntry[] {
  const safeDefaultOrder = Math.max(0, Math.floor(defaultCreatedAtOrder));
  const deleteSet = new Set(archiveDeletes.map((id) => id.trim()).filter(Boolean));

  const result: EpisodicArchiveEntry[] = [];
  const indexById = new Map<string, number>();

  for (const entry of prevArchive) {
    if (deleteSet.has(entry.id) && !entry.locked) {
      continue;
    }
    const cloned: EpisodicArchiveEntry = {
      ...entry,
      keywords: [...entry.keywords],
      pinned: entry.pinned ? true : undefined,
      locked: entry.locked ? true : undefined,
    };
    indexById.set(cloned.id, result.length);
    result.push(cloned);
  }

  for (const upsert of archiveUpserts) {
    const existingIdx = indexById.get(upsert.id);
    if (existingIdx !== undefined) {
      const existing = result[existingIdx];
      if (existing.locked) {
        continue;
      }
      result[existingIdx] = {
        ...upsert,
        keywords: [...upsert.keywords],
        createdAtOrder:
          existing.createdAtOrder > 0 &&
          (upsert.createdAtOrder === 0 || upsert.createdAtOrder === safeDefaultOrder)
            ? existing.createdAtOrder
            : upsert.createdAtOrder || existing.createdAtOrder,
        pinned: existing.pinned ? true : upsert.pinned,
        locked: undefined,
      };
    } else {
      const newEntry: EpisodicArchiveEntry = {
        ...upsert,
        keywords: [...upsert.keywords],
        createdAtOrder:
          upsert.createdAtOrder > 0 ? upsert.createdAtOrder : safeDefaultOrder,
        pinned: upsert.pinned ? true : undefined,
        locked: undefined,
      };
      indexById.set(newEntry.id, result.length);
      result.push(newEntry);
    }
  }

  return result;
}

/**
 * 寬容 JSON 提取器 + 嚴格結構正規化：
 * 向下相容舊呼叫端；若提供 previousState 且回傳為增量模式，會自動以 previousState.archive 為基底合併。
 */
export function extractAndParseMemoryJson(
  rawText: string,
  options: ParseMemoryJsonOptions = {},
): DynamicMemoryState {
  const parsed = extractAndParseMemoryUpdate(rawText, {
    defaultCreatedAtOrder: options.defaultCreatedAtOrder,
  });
  if (options.previousState) {
    return mergeWithLockedEntries(options.previousState, parsed, {
      defaultCreatedAtOrder: options.defaultCreatedAtOrder,
    });
  }
  if (parsed.archiveMode === 'incremental') {
    return {
      ...parsed.state,
      archive: applyIncrementalArchiveMerge(
        [],
        parsed.archiveUpserts,
        parsed.archiveDeletes,
        options.defaultCreatedAtOrder ?? 0,
      ),
    };
  }
  return parsed.state;
}

function isParsedMemoryUpdate(
  input: DynamicMemoryState | ParsedMemoryUpdate,
): input is ParsedMemoryUpdate {
  return (
    typeof input === 'object' &&
    input !== null &&
    'archiveMode' in input &&
    'state' in input
  );
}

/**
 * 硬性鎖定保護：無論背景 AI 回傳什麼，原快照中所有標記 `locked: true` 的
 * characters、activeArcs、resolvedMilestones、archive 條目皆強制保留原值不被覆寫或刪除，
 * 並保留既有 archive 條目的 `pinned` 狀態。
 * 同時支援增量模式（ParsedMemoryUpdate 且 archiveMode === 'incremental'）與舊版全量模式。
 */
export function mergeWithLockedEntries(
  prev: DynamicMemoryState,
  nextInput: DynamicMemoryState | ParsedMemoryUpdate,
  options: Pick<ParseMemoryJsonOptions, 'defaultCreatedAtOrder'> = {},
): DynamicMemoryState {
  const isParsed = isParsedMemoryUpdate(nextInput);
  const next = isParsed ? nextInput.state : nextInput;

  // 1. Characters（依 name 比對）
  const lockedCharMap = new Map<string, CharacterDynamicProfile>();
  for (const c of prev.characters) {
    if (c.locked) {
      lockedCharMap.set(c.name.trim().toLowerCase(), { ...c, locked: true });
    }
  }
  const mergedChars: CharacterDynamicProfile[] = [];
  const seenCharNames = new Set<string>();
  for (const c of next.characters) {
    const key = c.name.trim().toLowerCase();
    if (seenCharNames.has(key)) continue;
    seenCharNames.add(key);
    const lockedOriginal = lockedCharMap.get(key);
    mergedChars.push(lockedOriginal ? { ...lockedOriginal } : { ...c, locked: undefined });
  }
  for (const [key, lockedOriginal] of lockedCharMap.entries()) {
    if (!seenCharNames.has(key)) {
      mergedChars.push({ ...lockedOriginal });
    }
  }

  // 2. ActivePlotArcs（依 id 比對）
  const lockedArcMap = new Map<string, ActivePlotArc>();
  for (const a of prev.activeArcs) {
    if (a.locked) {
      lockedArcMap.set(a.id, { ...a, locked: true });
    }
  }
  const mergedArcs: ActivePlotArc[] = [];
  const seenArcIds = new Set<string>();
  for (const a of next.activeArcs) {
    if (seenArcIds.has(a.id)) continue;
    seenArcIds.add(a.id);
    const lockedOriginal = lockedArcMap.get(a.id);
    mergedArcs.push(lockedOriginal ? { ...lockedOriginal } : { ...a, locked: undefined });
  }
  for (const [id, lockedOriginal] of lockedArcMap.entries()) {
    if (!seenArcIds.has(id)) {
      mergedArcs.push({ ...lockedOriginal });
    }
  }

  // 3. ResolvedMilestones（依 id 比對）
  const lockedMsMap = new Map<string, ResolvedMilestone>();
  for (const m of prev.resolvedMilestones) {
    if (m.locked) {
      lockedMsMap.set(m.id, { ...m, locked: true });
    }
  }
  const mergedMilestones: ResolvedMilestone[] = [];
  const seenMsIds = new Set<string>();
  for (const m of next.resolvedMilestones) {
    if (seenMsIds.has(m.id)) continue;
    seenMsIds.add(m.id);
    const lockedOriginal = lockedMsMap.get(m.id);
    mergedMilestones.push(lockedOriginal ? { ...lockedOriginal } : { ...m, locked: undefined });
  }
  for (const [id, lockedOriginal] of lockedMsMap.entries()) {
    if (!seenMsIds.has(id)) {
      mergedMilestones.push({ ...lockedOriginal });
    }
  }

  // 4. Archive：增量模式以 prev.archive 為基底套用 deletes/upserts；舊版全量模式走全量覆蓋+鎖定保護
  let mergedArchive: EpisodicArchiveEntry[];
  if (isParsed && nextInput.archiveMode === 'incremental') {
    mergedArchive = applyIncrementalArchiveMerge(
      prev.archive,
      nextInput.archiveUpserts,
      nextInput.archiveDeletes,
      options.defaultCreatedAtOrder ?? 0,
    );
  } else {
    const prevArchiveById = new Map<string, EpisodicArchiveEntry>();
    const lockedArchiveMap = new Map<string, EpisodicArchiveEntry>();
    for (const e of prev.archive) {
      prevArchiveById.set(e.id, e);
      if (e.locked) {
        lockedArchiveMap.set(e.id, { ...e, keywords: [...e.keywords], locked: true });
      }
    }
    mergedArchive = [];
    const seenArchiveIds = new Set<string>();
    for (const e of next.archive) {
      if (seenArchiveIds.has(e.id)) continue;
      seenArchiveIds.add(e.id);
      const lockedOriginal = lockedArchiveMap.get(e.id);
      if (lockedOriginal) {
        mergedArchive.push({ ...lockedOriginal, keywords: [...lockedOriginal.keywords] });
      } else {
        const prevEntry = prevArchiveById.get(e.id);
        mergedArchive.push({
          ...e,
          keywords: [...e.keywords],
          pinned: prevEntry?.pinned ? true : e.pinned,
          locked: undefined,
        });
      }
    }
    for (const [id, lockedOriginal] of lockedArchiveMap.entries()) {
      if (!seenArchiveIds.has(id)) {
        mergedArchive.push({ ...lockedOriginal, keywords: [...lockedOriginal.keywords] });
      }
    }
  }

  return {
    currentScene: { ...next.currentScene },
    characters: mergedChars,
    activeArcs: mergedArcs,
    resolvedMilestones: mergedMilestones,
    archive: mergedArchive,
  };
}
