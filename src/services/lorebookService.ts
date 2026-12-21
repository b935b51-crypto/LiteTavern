import type { LorebookEntry, Message } from '../types';
import { getActiveMessageText } from './promptBuilder';

function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

function formatLorebookEntryText(entry: LorebookEntry): string {
  const title = entry.title.trim();
  const content = entry.content.trim();
  if (!content) return '';
  return title ? `【${title}】\n${content}` : content;
}

export interface ResolvedLorebookResult {
  constantEntries: string[];
  triggeredEntries: string[];
  triggeredIds: Set<string>;
}

/**
 * 篩選並解析套用於當前角色（或群組內全部成員角色）的世界書條目：
 * - constant（常駐型）依 order 排序注入區域 1 靜態前綴區，不破壞 Prompt Caching
 * - keyword（觸發型）掃描最近 triggerWindow 則對話，命中關鍵字者依 order 注入區域 2 動態脈絡區
 */
export function resolveLorebookForPrompt(
  entries: LorebookEntry[],
  characterIdOrIds: string | string[],
  messages: Message[],
  triggerWindow = 4,
): ResolvedLorebookResult {
  const targetCharacterIds = new Set(
    (Array.isArray(characterIdOrIds) ? characterIdOrIds : [characterIdOrIds]).filter(Boolean),
  );

  const seenIds = new Set<string>();
  const applicable = entries
    .filter((entry) => {
      if (seenIds.has(entry.id)) return false;
      const matchesScope =
        entry.scope === 'global' || entry.characterIds.some((id) => targetCharacterIds.has(id));
      if (!entry.enabled || entry.content.trim().length === 0 || !matchesScope) {
        return false;
      }
      seenIds.add(entry.id);
      return true;
    })
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);

  const constantEntries: string[] = [];
  const keywordCandidates: LorebookEntry[] = [];

  for (const entry of applicable) {
    if (entry.mode === 'constant') {
      const formatted = formatLorebookEntryText(entry);
      if (formatted) constantEntries.push(formatted);
    } else {
      keywordCandidates.push(entry);
    }
  }

  const triggeredEntries: string[] = [];
  const triggeredIds = new Set<string>();

  if (keywordCandidates.length > 0) {
    const windowSize = Math.max(1, Math.floor(triggerWindow || 4));
    const sortedMsgs = [...messages].sort((a, b) => a.order - b.order);
    const recentCorpus = normalizeForMatch(
      sortedMsgs
        .slice(-windowSize)
        .map((m) => getActiveMessageText(m))
        .join(' '),
    );

    if (recentCorpus) {
      for (const entry of keywordCandidates) {
        const hit = entry.keywords.some((kw) => {
          const clean = normalizeForMatch(kw);
          return clean.length > 0 && recentCorpus.includes(clean);
        });
        if (hit) {
          triggeredIds.add(entry.id);
          const formatted = formatLorebookEntryText(entry);
          if (formatted) triggeredEntries.push(formatted);
        }
      }
    }
  }

  return { constantEntries, triggeredEntries, triggeredIds };
}

function parseKeywordsField(raw: unknown): string[] {
  const list: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        for (const part of item.split(/[,，、]+/)) {
          const clean = part.trim();
          if (clean) list.push(clean);
        }
      }
    }
  } else if (typeof raw === 'string') {
    for (const part of raw.split(/[,，、]+/)) {
      const clean = part.trim();
      if (clean) list.push(clean);
    }
  }
  return Array.from(new Set(list));
}

/**
 * 解析 SillyTavern 標準 Lorebook JSON（物件 map `{ entries: { "0": {...} } }` 或陣列）
 * 與 LiteTavern 匯出之世界書 JSON。
 */
export function parseLorebookJson(
  jsonText: string,
  defaultBinding: { scope?: 'global' | 'character'; characterIds?: string[] } = {},
): LorebookEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('無法解析世界書 JSON，請確認檔案格式是否正確');
  }

  let rawItems: unknown[] = [];
  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as { entries?: unknown };
    if (Array.isArray(obj.entries)) {
      rawItems = obj.entries;
    } else if (obj.entries && typeof obj.entries === 'object') {
      rawItems = Object.values(obj.entries as Record<string, unknown>);
    } else {
      throw new Error('找不到有效的世界書 entries 欄位');
    }
  } else {
    throw new Error('世界書 JSON 結構無效');
  }

  const now = Date.now();
  const entries: LorebookEntry[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const content = typeof obj.content === 'string' ? obj.content.trim() : '';
    if (!content) continue;

    const keywords = Array.from(
      new Set([
        ...parseKeywordsField(obj.keywords),
        ...parseKeywordsField(obj.key),
        ...parseKeywordsField(obj.keysecondary),
      ]),
    );

    const mode: 'constant' | 'keyword' =
      obj.mode === 'constant' || obj.constant === true ? 'constant' : 'keyword';

    const enabled =
      typeof obj.disable === 'boolean'
        ? !obj.disable
        : typeof obj.enabled === 'boolean'
          ? obj.enabled
          : true;

    const rawTitle =
      (typeof obj.title === 'string' && obj.title.trim()) ||
      (typeof obj.comment === 'string' && obj.comment.trim()) ||
      keywords[0] ||
      `世界書條目 ${i + 1}`;

    const rawOrder =
      typeof obj.order === 'number' && Number.isFinite(obj.order)
        ? obj.order
        : typeof obj.insertion_order === 'number' && Number.isFinite(obj.insertion_order)
          ? obj.insertion_order
          : (i + 1) * 10;

    const scope: 'global' | 'character' =
      obj.scope === 'character'
        ? 'character'
        : obj.scope === 'global'
          ? 'global'
          : (defaultBinding.scope ?? 'global');

    const characterIds = Array.isArray(obj.characterIds)
      ? obj.characterIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : scope === 'character'
        ? [...(defaultBinding.characterIds ?? [])]
        : [];

    entries.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : crypto.randomUUID(),
      title: rawTitle,
      content,
      mode,
      keywords,
      enabled,
      scope,
      characterIds,
      order: rawOrder,
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now + i,
      updatedAt: now,
    });
  }

  if (entries.length === 0) {
    throw new Error('檔案中沒有可匯入的世界書條目');
  }

  return entries;
}

export function exportLorebookToJson(entries: LorebookEntry[]): string {
  const payload = {
    format: 'litetavern-lorebook',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    entries,
  };
  return JSON.stringify(payload, null, 2);
}
