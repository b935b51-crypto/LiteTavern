import type {
  BuiltPrompt,
  Character,
  DynamicMemoryState,
  GoogleContent,
  GroupChatConfig,
  LorebookEntry,
  Message,
  OpenAIMessage,
  Preset,
  UserPersona,
} from '../types';
import {
  buildGroupCastBlock,
  buildGroupTurnDirectorInstruction,
  formatGroupMessageForHistory,
  getGroupCastNamesSummary,
} from './groupChatService';
import { resolveLorebookForPrompt } from './lorebookService';
import {
  formatDynamicMemoryBlock,
  type FormatDynamicMemoryOptions,
} from './memoryService';

export interface LocalPromptOptions {
  /** 預設 false：僅於 index 0 放單一 system；true 時於尾端使用原生 system 角色送 PHI */
  useSystemRoleForPhi?: boolean;
  /** 預設 false：若開啟，當 system 後首則為 assistant 時自動補一則極簡 user 佔位訊息 */
  strictAlternatingRoles?: boolean;
}

export interface GroupPromptContext {
  config: GroupChatConfig;
  characters: Character[];
  /** 獨立氣泡模式指定的本回合發言者；同台合演模式可省略 */
  targetCharacter?: Character | null;
  /** 覆寫本回合是否為同台合演（未提供時採用 config.ensembleMode） */
  ensembleMode?: boolean;
}

export interface PromptBuildInput {
  preset: Preset;
  character?: Character;
  persona: UserPersona;
  messages: Message[];
  /** Phase 4 群組劇場脈絡（留空即維持 100% 原生單人對話管線） */
  group?: GroupPromptContext;
  localOptions?: LocalPromptOptions;
  /** Phase 3 世界書條目清單（自動分流常駐型進區域 1、觸發型進區域 2） */
  lorebookEntries?: LorebookEntry[];
  lorebookTriggerWindow?: number;
  /** 手動覆寫常駐世界書插槽（選填） */
  staticLorebookEntries?: string[];
  /** Phase 2 動態記憶狀態（自動格式化為防重複三段區塊並置於區域 2） */
  dynamicMemoryState?: DynamicMemoryState | null;
  memoryOptions?: FormatDynamicMemoryOptions;
  /** 預留/直接覆寫 Phase 2 動態狀態表文字 */
  dynamicMemoryBlock?: string;
  /** 手動覆寫觸發世界書插槽（選填） */
  triggeredLorebookEntries?: string[];
}

export function replaceMacros(text: string, charName: string, userName: string): string {
  if (!text) return '';
  return text
    .replace(/\{\{\s*char\s*\}\}/gi, charName)
    .replace(/\{\{\s*user\s*\}\}/gi, userName);
}

export function getActiveMessageText(message: Message): string {
  if (!message.swipes.length) return '';
  const idx = Math.min(Math.max(0, message.activeSwipeIndex), message.swipes.length - 1);
  return message.swipes[idx] ?? '';
}

export function getActiveMessageThought(message: Message): string {
  if (!message.swipeThoughts?.length) return '';
  const idx = Math.min(Math.max(0, message.activeSwipeIndex), message.swipes.length - 1);
  return message.swipeThoughts[idx] ?? '';
}

function buildCharacterBlock(character: Character): string {
  const lines: string[] = [`# 角色設定：${character.name}`];
  if (character.description.trim()) {
    lines.push(`## 描述\n${character.description.trim()}`);
  }
  if (character.personality.trim()) {
    lines.push(`## 性格\n${character.personality.trim()}`);
  }
  if (character.scenario.trim()) {
    lines.push(`## 場景\n${character.scenario.trim()}`);
  }
  if (character.mesExample.trim()) {
    lines.push(`## 對話範例\n${character.mesExample.trim()}`);
  }
  return lines.join('\n\n');
}

function buildPersonaBlock(persona: UserPersona): string {
  const lines: string[] = [`# 使用者人設：${persona.name}`];
  if (persona.description.trim()) {
    lines.push(persona.description.trim());
  }
  return lines.join('\n');
}

function wrapPhi(phi: string): string {
  return `<post_history_instructions>\n${phi}\n</post_history_instructions>`;
}

/**
 * 4 區塊 Prompt Caching 友善管線：
 * 1. 靜態前綴區：Main Prompt -> 角色卡設定 -> 使用者人設 -> [Phase 3 常駐世界書插槽]
 * 2. 動態脈絡區：[Phase 2 動態狀態表 + Phase 3 觸發世界書插槽]
 * 3. 短期對話區：依 contextWindowMessages 擷取最近 N 則訊息（絕不包含思考過程）
 * 4. 尾端高權重區：Post-History Instructions (PHI)
 */
export function buildPrompt(input: PromptBuildInput): BuiltPrompt {
  const { preset, character, persona, group } = input;
  const userName = persona.name.trim() || '旅人';
  const charName = group
    ? getGroupCastNamesSummary(group.config, group.characters)
    : character?.name.trim() || '角色';
  const sub = (text: string) => replaceMacros(text, charName, userName);

  // 1. 靜態前綴區（群組模式下順序與陣容固定，不隨本回合發言者變動以維持 Prompt Caching）
  const staticParts: string[] = [];
  if (preset.mainPrompt.trim()) {
    staticParts.push(sub(preset.mainPrompt.trim()));
  }
  if (group) {
    staticParts.push(buildGroupCastBlock(group.config, group.characters, userName));
  } else if (character) {
    staticParts.push(sub(buildCharacterBlock(character)));
  }
  staticParts.push(sub(buildPersonaBlock(persona)));

  // 解析 Phase 3 世界書（常駐型進區域 1 保護快取，關鍵字觸發型進區域 2；群組自動聚合全域 + 所有成員綁定世界書）
  const loreTargetIds: string | string[] = group
    ? group.config.members.map((m) => m.characterId)
    : (character?.id ?? '');
  const resolvedLore = input.lorebookEntries
    ? resolveLorebookForPrompt(
        input.lorebookEntries,
        loreTargetIds,
        input.messages,
        input.lorebookTriggerWindow ?? 4,
      )
    : null;

  const staticLore = [
    ...(resolvedLore?.constantEntries ?? []),
    ...(input.staticLorebookEntries ?? []),
  ]
    .map((entry) => sub(entry.trim()))
    .filter(Boolean);
  if (staticLore.length > 0) {
    staticParts.push(`# 常駐世界觀\n${staticLore.join('\n\n')}`);
  }
  const staticPrefix = staticParts.join('\n\n---\n\n');

  // 2. 動態脈絡區（Phase 3 觸發世界書 + Phase 2 動態記憶，置於靜態前綴之後保護 Prompt Caching）
  const dynamicParts: string[] = [];
  const triggeredLore = [
    ...(resolvedLore?.triggeredEntries ?? []),
    ...(input.triggeredLorebookEntries ?? []),
  ]
    .map((entry) => sub(entry.trim()))
    .filter(Boolean);
  if (triggeredLore.length > 0) {
    dynamicParts.push(`[觸發的世界觀設定]\n${triggeredLore.join('\n\n')}`);
  }
  const rawMemoryText =
    input.dynamicMemoryBlock !== undefined
      ? input.dynamicMemoryBlock
      : formatDynamicMemoryBlock(input.dynamicMemoryState, input.messages, input.memoryOptions);
  if (rawMemoryText.trim()) {
    dynamicParts.push(sub(rawMemoryText.trim()));
  }
  const dynamicContext = dynamicParts.join('\n\n');

  // 3. 短期對話區（僅取 swipes 正文，不包含 swipeThoughts；群組自動加上【角色名】/【同台互動】防混淆標記）
  const windowSize = Math.max(1, Math.floor(preset.contextWindowMessages || 20));
  const sortedMessages = [...input.messages].sort((a, b) => a.order - b.order);
  const sliced = sortedMessages.slice(-windowSize);
  const history = sliced
    .map((msg) => {
      const rawText = getActiveMessageText(msg);
      const content = group
        ? formatGroupMessageForHistory(msg, rawText, group.characters, userName, charName)
        : sub(rawText);
      return {
        order: msg.order,
        role: msg.role,
        content,
      };
    })
    .filter((item) => item.content.trim().length > 0);

  // 4. 尾端高權重區（PHI；群組模式於尾端附加本回合導演指令，不影響區域 1 快取）
  let phi: string;
  if (group) {
    const isEnsemble = group.ensembleMode ?? group.config.ensembleMode;
    const phiCharLabel =
      !isEnsemble && group.targetCharacter?.name.trim()
        ? group.targetCharacter.name.trim()
        : charName;
    const basePhi = replaceMacros(preset.postHistoryInstructions.trim(), phiCharLabel, userName);
    const directorInstruction = buildGroupTurnDirectorInstruction({
      config: group.config,
      characters: group.characters,
      userName,
      targetCharacter: group.targetCharacter,
      ensembleMode: isEnsemble,
    });
    phi = [basePhi, directorInstruction].filter(Boolean).join('\n\n');
  } else {
    phi = sub(preset.postHistoryInstructions.trim());
  }

  // --- 轉換為 Gemini / Vertex 格式 ---
  const googleContents: GoogleContent[] = [];
  const pushGoogleMessage = (role: 'user' | 'model', text: string) => {
    const last = googleContents[googleContents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text = `${last.parts[0].text}\n\n${text}`;
    } else {
      googleContents.push({ role, parts: [{ text }] });
    }
  };

  if (dynamicContext) {
    pushGoogleMessage('user', `<dynamic_context>\n${dynamicContext}\n</dynamic_context>`);
  }

  for (const item of history) {
    pushGoogleMessage(item.role === 'user' ? 'user' : 'model', item.content);
  }

  if (phi) {
    const wrappedPhi = wrapPhi(phi);
    const last = googleContents[googleContents.length - 1];
    if (last && last.role === 'user') {
      last.parts[0].text = `${last.parts[0].text}\n\n${wrappedPhi}`;
    } else {
      googleContents.push({
        role: 'user',
        parts: [{ text: wrappedPhi }],
      });
    }
  } else if (googleContents.length === 0) {
    googleContents.push({
      role: 'user',
      parts: [{ text: '請繼續對話。' }],
    });
  }

  // --- 轉換為本地 LLM (OpenAI-Compatible) 格式 ---
  // 預設單一 System 原則：index 0 放唯一 system，相鄰同角色合併，PHI 預設併入最後 user 尾端
  const useSystemRoleForPhi = Boolean(input.localOptions?.useSystemRoleForPhi);
  const strictAlternatingRoles = Boolean(input.localOptions?.strictAlternatingRoles);

  const openaiMessages: OpenAIMessage[] = [];
  const leadingSystem = [staticPrefix, dynamicContext].filter(Boolean).join('\n\n---\n\n');
  if (leadingSystem) {
    openaiMessages.push({ role: 'system', content: leadingSystem });
  }

  const pushLocalTurn = (role: 'user' | 'assistant', text: string) => {
    const last = openaiMessages[openaiMessages.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n\n${text}`;
    } else {
      openaiMessages.push({ role, content: text });
    }
  };

  for (const item of history) {
    pushLocalTurn(item.role, item.content);
  }

  // 若啟用嚴格交替模式，且 system 之後首則為 assistant（如角色開場白），補上極簡 user 佔位
  const firstNonSystemIdx = openaiMessages.findIndex((m) => m.role !== 'system');
  if (
    strictAlternatingRoles &&
    firstNonSystemIdx >= 0 &&
    openaiMessages[firstNonSystemIdx].role === 'assistant'
  ) {
    openaiMessages.splice(firstNonSystemIdx, 0, {
      role: 'user',
      content: '[開始對話]',
    });
  }

  if (phi) {
    if (useSystemRoleForPhi) {
      openaiMessages.push({ role: 'system', content: phi });
    } else {
      const wrappedPhi = wrapPhi(phi);
      const last = openaiMessages[openaiMessages.length - 1];
      if (last && last.role === 'user') {
        last.content = `${last.content}\n\n${wrappedPhi}`;
      } else {
        openaiMessages.push({ role: 'user', content: wrappedPhi });
      }
    }
  }

  return {
    sections: {
      staticPrefix,
      dynamicContext,
      history,
      postHistoryInstructions: phi,
    },
    google: {
      systemInstruction: staticPrefix,
      contents: googleContents,
    },
    openai: {
      messages: openaiMessages,
    },
  };
}
