import type {
  Character,
  Chat,
  GroupChatConfig,
  GroupMemberConfig,
  GroupMemberRole,
  GroupPresetMode,
  GroupReplyMode,
  Message,
} from '../types';

export const GROUP_CHAT_CHARACTER_ID = '__group__';

export const GROUP_MEMBER_ROLE_LABELS: Record<GroupMemberRole, string> = {
  lead: '核心女主',
  secondary: '女二',
  support: '配角',
};

export const GROUP_MEMBER_ROLE_BADGE_LABELS: Record<GroupMemberRole, string> = {
  lead: '女主',
  secondary: '女二',
  support: '配角',
};

export const GROUP_MEMBER_ROLE_SHORT_LABELS: Record<GroupMemberRole, string> = {
  lead: '主',
  secondary: '二',
  support: '配',
};

export const GROUP_PRESET_MODE_LABELS: Record<GroupPresetMode, string> = {
  lead_and_secondary: '核心女主與女二主次分明',
  dual_leads: '雙女主平等並重',
  custom: '多角色群戲',
};

export const GROUP_REPLY_MODE_LABELS: Record<GroupReplyMode, string> = {
  single_auto: '單人智慧回',
  dual_relay: '雙人接力',
  manual: '全手動點名',
};

export const GROUP_REPLY_MODE_SHORT_LABELS: Record<GroupReplyMode, string> = {
  single_auto: '單人回',
  dual_relay: '雙人接力',
  manual: '全手動',
};

export interface ResolvedGroupMember {
  config: GroupMemberConfig;
  character: Character | null;
  displayName: string;
  isMissing: boolean;
}

export interface ActiveGroupMember {
  config: GroupMemberConfig;
  character: Character;
}

export function isGroupChat(
  chat?: Chat | null,
): chat is Chat & { isGroup: true; groupConfig: GroupChatConfig } {
  return Boolean(chat?.isGroup && chat.groupConfig && Array.isArray(chat.groupConfig.members));
}

export function cloneGroupChatConfig(config: GroupChatConfig): GroupChatConfig {
  return {
    ...config,
    members: config.members.map((m) => ({ ...m })),
  };
}

export function sortGroupMembers(members: GroupMemberConfig[]): GroupMemberConfig[] {
  return [...members].sort((a, b) => a.order - b.order);
}

export function applyPresetRolesToMembers(
  members: GroupMemberConfig[],
  presetMode: GroupPresetMode,
): GroupMemberConfig[] {
  const sorted = sortGroupMembers(members);
  return sorted.map((member, index) => {
    let castRole = member.castRole;
    if (presetMode === 'lead_and_secondary') {
      castRole = index === 0 ? 'lead' : index === 1 ? 'secondary' : 'support';
    } else if (presetMode === 'dual_leads') {
      castRole = index < 2 ? 'lead' : 'support';
    }
    return {
      ...member,
      order: index,
      castRole,
    };
  });
}

export function resolveGroupMembers(
  config: GroupChatConfig,
  characters: Character[],
): ResolvedGroupMember[] {
  const charMap = new Map(characters.map((c) => [c.id, c]));
  return sortGroupMembers(config.members).map((member) => {
    const character = charMap.get(member.characterId) ?? null;
    return {
      config: member,
      character,
      displayName: character?.name.trim() || '已刪除角色',
      isMissing: !character,
    };
  });
}

export function getActiveGroupMembers(
  config: GroupChatConfig,
  characters: Character[],
): ActiveGroupMember[] {
  return resolveGroupMembers(config, characters)
    .filter(
      (item): item is ResolvedGroupMember & { character: Character } =>
        !item.config.muted && item.character !== null,
    )
    .map((item) => ({
      config: item.config,
      character: item.character,
    }));
}

export function getGroupCastNamesSummary(
  config: GroupChatConfig,
  characters: Character[],
  includeMuted = false,
): string {
  const list = resolveGroupMembers(config, characters)
    .filter((item) => (includeMuted ? !item.isMissing : !item.isMissing && !item.config.muted))
    .map((item) => item.displayName);
  return list.length > 0 ? list.join('、') : '群組角色';
}

function replaceGroupMacros(text: string, charName: string, userName: string): string {
  if (!text) return '';
  return text
    .replace(/\{\{\s*char\s*\}\}/gi, charName)
    .replace(/\{\{\s*user\s*\}\}/gi, userName);
}

/**
 * 建立快取友善的區域 1 `[群組演出陣容與定位設定]` 區塊：
 * 順序固定依 member.order 排列，不隨本回合發言者變動，確保 Gemini / Vertex Prompt Caching 命中率。
 */
export function buildGroupCastBlock(
  config: GroupChatConfig,
  characters: Character[],
  userName: string,
): string {
  const activeMembers = getActiveGroupMembers(config, characters);
  const modeLabel = GROUP_PRESET_MODE_LABELS[config.presetMode] ?? GROUP_PRESET_MODE_LABELS.custom;

  const lines: string[] = [
    '[群組演出陣容與定位設定]',
    `陣容模式：${modeLabel}`,
  ];

  if (config.relationshipNote.trim()) {
    lines.push(
      `群組初始關係與互動基調：\n${replaceGroupMacros(
        config.relationshipNote.trim(),
        getGroupCastNamesSummary(config, characters),
        userName,
      )}`,
    );
  }

  if (activeMembers.length > 0) {
    const rosterLine = activeMembers
      .map(
        ({ config: m, character }) =>
          `${character.name.trim() || '角色'}【${GROUP_MEMBER_ROLE_LABELS[m.castRole]}】`,
      )
      .join('、');
    lines.push(`在場演出成員（共 ${activeMembers.length} 位）：${rosterLine}`);
  }

  for (const { config: memberCfg, character } of activeMembers) {
    const charName = character.name.trim() || '角色';
    const roleLabel = GROUP_MEMBER_ROLE_LABELS[memberCfg.castRole];
    const sub = (text: string) => replaceGroupMacros(text, charName, userName);
    const charLines: string[] = [`## ${charName}【${roleLabel}】`];
    if (character.description.trim()) {
      charLines.push(`### 描述\n${sub(character.description.trim())}`);
    }
    if (character.personality.trim()) {
      charLines.push(`### 性格\n${sub(character.personality.trim())}`);
    }
    if (character.scenario.trim()) {
      charLines.push(`### 場景\n${sub(character.scenario.trim())}`);
    }
    if (character.mesExample.trim()) {
      charLines.push(`### 對話範例\n${sub(character.mesExample.trim())}`);
    }
    lines.push(charLines.join('\n\n'));
  }

  return lines.join('\n\n');
}

/**
 * 區域 3（短期對話）防混淆發言者標記：
 * - 獨立氣泡：`【角色名】\n內容`
 * - 同台合演：`【同台互動】\n內容`
 */
export function formatGroupMessageForHistory(
  message: Message,
  rawText: string,
  characters: Character[],
  userName: string,
  fallbackGroupLabel = '群組角色',
): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';

  if (message.role === 'user') {
    return replaceGroupMacros(trimmed, fallbackGroupLabel, userName);
  }

  if (message.isEnsembleReply || !message.speakerCharacterId) {
    const text = replaceGroupMacros(trimmed, fallbackGroupLabel, userName);
    return `【同台互動】\n${text}`;
  }

  const speaker = characters.find((c) => c.id === message.speakerCharacterId);
  const speakerName = speaker?.name.trim() || '已刪除角色';
  const text = replaceGroupMacros(trimmed, speakerName, userName);
  return `【${speakerName}】\n${text}`;
}

/**
 * 區域 4（尾端本回合導演鎖定，不破壞區域 1 快取）：
 * - 獨立氣泡模式：嚴格鎖定單一目標角色並防搶話／防代筆
 * - 同台合演模式：指示同一段劇情中自然演繹全體未離場角色互動
 */
export function buildGroupTurnDirectorInstruction({
  config,
  characters,
  userName,
  targetCharacter,
  ensembleMode,
}: {
  config: GroupChatConfig;
  characters: Character[];
  userName: string;
  targetCharacter?: Character | null;
  ensembleMode?: boolean;
}): string {
  const activeMembers = getActiveGroupMembers(config, characters);
  const isEnsemble = ensembleMode ?? config.ensembleMode;

  if (isEnsemble) {
    const roster = activeMembers
      .map(
        ({ config: m, character }) =>
          `${character.name.trim() || '角色'}（${GROUP_MEMBER_ROLE_LABELS[m.castRole]}）`,
      )
      .join('、');
    return [
      '[本回合導演指令：多角色同台合演]',
      `本回合為多角色同台合演，請在同一段劇情中自然描寫所有未離場角色（${roster || '在場角色'}）的動作、眼神交流與一來一往的對話；嚴格遵守各角色性格、定位主次權重，每句台詞或動作請清楚指明角色名以便閱讀，且絕不代替 ${userName} 發言或行動。`,
    ].join('\n');
  }

  const resolvedTarget =
    (targetCharacter
      ? activeMembers.find((m) => m.character.id === targetCharacter.id)
      : undefined) ?? activeMembers[0];

  if (!resolvedTarget) {
    return '';
  }

  const targetName = resolvedTarget.character.name.trim() || '角色';
  const role = resolvedTarget.config.castRole;
  const roleLabel = GROUP_MEMBER_ROLE_LABELS[role];
  const leadCount = activeMembers.filter((m) => m.config.castRole === 'lead').length;
  const others = activeMembers
    .filter((m) => m.character.id !== resolvedTarget.character.id)
    .map(
      ({ config: m, character }) =>
        `${character.name.trim() || '角色'}（${GROUP_MEMBER_ROLE_LABELS[m.castRole]}）`,
    );

  let rolePacingRule: string;
  if (role === 'lead' && leadCount >= 2) {
    rolePacingRule =
      '定位戲份（雙女主）：你與另一位核心女主平等並重，請自然互動、彼此拉扯並共同推進情感與劇情張力。';
  } else if (role === 'lead') {
    rolePacingRule =
      '定位戲份（核心女主）：你是本場劇情的情感與互動核心，請自然主導節奏與回應深度。';
  } else if (role === 'secondary') {
    rolePacingRule =
      '定位戲份（女二）：請展現鮮明個性，積極製造互動火花、助攻或適度吃醋拉扯，但切勿喧賓奪主搶走核心女主的主線焦點。';
  } else {
    rolePacingRule =
      '定位戲份（配角）：請精簡客串、點綴氣氛或推進場景節奏，切勿長篇大論搶戲。';
  }

  const lines = [
    `[本回合導演指令：單角獨立發言 — ${targetName}]`,
    `本回合你只扮演【${targetName}】（定位：${roleLabel}）進行回應。你可以對 ${userName} 與其他在場角色的言行作出反應，但嚴禁代替 ${userName} 或其他同組角色說話、行動或描寫他人的內心獨白。`,
    rolePacingRule,
  ];
  if (others.length > 0) {
    lines.push(`目前其他在場角色：${others.join('、')}。`);
  }
  lines.push('輸出規範：直接以角色視角撰寫本回合內容，開頭不須自行加上「【角色名】」前綴。');

  return lines.join('\n');
}

function extractNameAliases(name: string): string[] {
  const clean = name.trim();
  if (!clean) return [];
  const aliases = new Set<string>([clean.toLowerCase()]);
  // 支援以空格、中點或括號分隔的稱呼（例如 "蘇晚晴（晚晚）"、"艾莉絲·維爾"）
  for (const part of clean.split(/[\s·・()（）「」/]+/)) {
    const token = part.trim();
    if (token.length >= 2) {
      aliases.add(token.toLowerCase());
    }
  }
  return Array.from(aliases);
}

function findMentionedActiveMembers(
  text: string,
  activeMembers: ActiveGroupMember[],
): ActiveGroupMember[] {
  const normalized = text.trim().toLowerCase();
  if (!normalized || activeMembers.length === 0) return [];

  // 統計 3 字純中文姓名的後兩字名字作為唯一簡稱（僅在組內不重複時啟用，避免誤判）
  const suffixOwner = new Map<string, string | null>();
  for (const m of activeMembers) {
    const cleanName = m.character.name.trim();
    if (/^[\u4e00-\u9fff]{3}$/.test(cleanName)) {
      const given = cleanName.slice(1).toLowerCase();
      if (!suffixOwner.has(given)) {
        suffixOwner.set(given, m.character.id);
      } else {
        suffixOwner.set(given, null);
      }
    }
  }

  const hits: Array<{ member: ActiveGroupMember; pos: number }> = [];
  for (const member of activeMembers) {
    const aliases = extractNameAliases(member.character.name);
    for (const [given, ownerId] of suffixOwner.entries()) {
      if (ownerId === member.character.id) {
        aliases.push(given);
      }
    }

    let earliest = -1;
    for (const alias of aliases) {
      const idx = normalized.indexOf(alias);
      if (idx >= 0 && (earliest < 0 || idx < earliest)) {
        earliest = idx;
      }
    }
    if (earliest >= 0) {
      hits.push({ member, pos: earliest });
    }
  }

  hits.sort((a, b) => a.pos - b.pos || a.member.config.order - b.member.config.order);
  return hits.map((h) => h.member);
}

function pickNextAfter(
  activeMembers: ActiveGroupMember[],
  excludeId?: string,
  preferLead = false,
): ActiveGroupMember {
  const others = excludeId
    ? activeMembers.filter((m) => m.character.id !== excludeId)
    : activeMembers;
  const pool = others.length > 0 ? others : activeMembers;

  if (preferLead) {
    const lead = pool.find((m) => m.config.castRole === 'lead');
    if (lead) return lead;
  }

  if (excludeId) {
    const idx = activeMembers.findIndex((m) => m.character.id === excludeId);
    if (idx >= 0) {
      for (let offset = 1; offset < activeMembers.length; offset += 1) {
        const candidate = activeMembers[(idx + offset) % activeMembers.length];
        if (candidate.character.id !== excludeId) return candidate;
      }
    }
  }

  return pool[0];
}

/**
 * 群組智慧自動選角純函式：
 * - 僅從 `muted !== true` 且角色卡仍存在的活躍成員中挑選
 * - `manual`：回傳空陣列（不自動觸發 AI）
 * - `single_auto`：名字點名優先 → 防止單角連講 → 主次模式偏好女主主導、雙女主自然輪替
 * - `dual_relay`：回傳最多 2 位不重複的活躍成員接力順序
 */
export function pickNextGroupSpeakers({
  config,
  characters,
  messages,
  latestUserText = '',
  replyModeOverride,
}: {
  config: GroupChatConfig;
  characters: Character[];
  messages: Message[];
  latestUserText?: string;
  replyModeOverride?: GroupReplyMode;
}): Character[] {
  const replyMode = replyModeOverride ?? config.replyMode;
  if (replyMode === 'manual') return [];

  const activeMembers = getActiveGroupMembers(config, characters);
  if (activeMembers.length === 0) return [];

  const sortedMessages = [...messages].sort((a, b) => a.order - b.order);
  const recentAssistantSpeakers = sortedMessages
    .filter((m) => m.role === 'assistant' && Boolean(m.speakerCharacterId))
    .slice(-2)
    .map((m) => m.speakerCharacterId!);

  const lastSpeakerId = recentAssistantSpeakers[recentAssistantSpeakers.length - 1];
  const isConsecutiveSpeaker =
    recentAssistantSpeakers.length >= 2 && recentAssistantSpeakers[0] === lastSpeakerId;

  const mentioned = findMentionedActiveMembers(latestUserText, activeMembers);

  let first: ActiveGroupMember;
  if (mentioned.length > 0) {
    first = mentioned[0];
  } else if (activeMembers.length === 1) {
    first = activeMembers[0];
  } else if (isConsecutiveSpeaker && lastSpeakerId) {
    // 同一角色已連續發言兩輪，強制輪替給其他活躍成員
    first = pickNextAfter(activeMembers, lastSpeakerId, config.presetMode === 'lead_and_secondary');
  } else if (config.presetMode === 'lead_and_secondary') {
    const activeLead = activeMembers.find((m) => m.config.castRole === 'lead');
    if (activeLead) {
      first = activeLead;
    } else {
      first = pickNextAfter(activeMembers, lastSpeakerId, false);
    }
  } else {
    // dual_leads 或 custom：無連續鎖定時自然輪替（無人發言過則優先 lead / 第一位）
    if (lastSpeakerId) {
      first = pickNextAfter(activeMembers, lastSpeakerId, false);
    } else {
      first = activeMembers.find((m) => m.config.castRole === 'lead') ?? activeMembers[0];
    }
  }

  if (replyMode === 'single_auto' || activeMembers.length === 1) {
    return [first.character];
  }

  // dual_relay：挑選第 2 位不重複的活躍成員
  const secondMentioned = mentioned.find((m) => m.character.id !== first.character.id);
  if (secondMentioned) {
    return [first.character, secondMentioned.character];
  }

  const remaining = activeMembers.filter((m) => m.character.id !== first.character.id);
  const rolePriority: Record<GroupMemberRole, number> = {
    lead: 0,
    secondary: 1,
    support: 2,
  };

  remaining.sort((a, b) => {
    const roleDiff = rolePriority[a.config.castRole] - rolePriority[b.config.castRole];
    if (roleDiff !== 0) return roleDiff;
    // 同定位時優先避開上一輪剛發言者，增加互動感
    const aWasLast = a.character.id === lastSpeakerId ? 1 : 0;
    const bWasLast = b.character.id === lastSpeakerId ? 1 : 0;
    if (aWasLast !== bWasLast) return aWasLast - bWasLast;
    return a.config.order - b.config.order;
  });

  const second = remaining[0];
  return second ? [first.character, second.character] : [first.character];
}
