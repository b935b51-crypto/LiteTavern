import type { Character } from '../types';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface ParsedCharacterCard {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  alternateGreetings: string[];
  mesExample: string;
  creatorNotes: string;
  avatar?: string;
  specVersion: 'v2' | 'v3';
}

interface RawCardFields {
  name?: unknown;
  description?: unknown;
  personality?: unknown;
  scenario?: unknown;
  first_mes?: unknown;
  alternate_greetings?: unknown;
  mes_example?: unknown;
  creator_notes?: unknown;
}

interface RawCardPayload extends RawCardFields {
  spec?: unknown;
  spec_version?: unknown;
  data?: RawCardFields;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export function decodeBase64ToUtf8(base64: string): string {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function normalizeCharacterPayload(
  raw: unknown,
  fallbackVersion: 'v2' | 'v3' = 'v2',
): ParsedCharacterCard {
  if (!raw || typeof raw !== 'object') {
    throw new Error('角色卡 JSON 結構無效');
  }
  const obj = raw as RawCardPayload;
  const isV3 =
    obj.spec === 'chara_card_v3' ||
    (typeof obj.spec_version === 'string' && obj.spec_version.startsWith('3'));
  const fields: RawCardFields = obj.data && typeof obj.data === 'object' ? obj.data : obj;

  const name = asString(fields.name).trim();
  if (!name) {
    throw new Error('角色卡缺少必要欄位「name」');
  }

  return {
    name,
    description: asString(fields.description),
    personality: asString(fields.personality),
    scenario: asString(fields.scenario),
    firstMes: asString(fields.first_mes),
    alternateGreetings: asStringArray(fields.alternate_greetings),
    mesExample: asString(fields.mes_example),
    creatorNotes: asString(fields.creator_notes),
    specVersion: isV3 ? 'v3' : fallbackVersion,
  };
}

export function parseCharacterJson(jsonText: string): ParsedCharacterCard {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('無法解析 JSON 檔案，請確認格式是否正確');
  }
  return normalizeCharacterPayload(parsed, 'v2');
}

/**
 * 解析標準 SillyTavern PNG V2/V3 角色卡（讀取 tEXt chunk 中的 ccv3 或 chara，
 * 優先採用 ccv3，Base64 解碼 UTF-8 JSON，並保留原圖為 data URL 頭像）。
 */
export function parseCharacterPng(buffer: ArrayBuffer): ParsedCharacterCard {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 8) {
    throw new Error('PNG 檔案損毀或長度不足');
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error('這不是有效的 PNG 圖片檔案');
    }
  }

  const view = new DataView(buffer);
  const latin1 = new TextDecoder('latin1');
  let offset = 8;
  let charaV2Base64: string | null = null;
  let charaV3Base64: string | null = null;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = latin1.decode(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      break;
    }

    if (type === 'tEXt') {
      const chunkBytes = bytes.subarray(dataStart, dataEnd);
      const nullIndex = chunkBytes.indexOf(0);
      if (nullIndex > 0) {
        const keyword = latin1.decode(chunkBytes.subarray(0, nullIndex)).toLowerCase();
        const textValue = latin1.decode(chunkBytes.subarray(nullIndex + 1));
        if (keyword === 'ccv3') {
          charaV3Base64 = textValue;
        } else if (keyword === 'chara') {
          charaV2Base64 = textValue;
        }
      }
    }

    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }

  const encoded = charaV3Base64 ?? charaV2Base64;
  if (!encoded) {
    throw new Error('此 PNG 圖片未包含 SillyTavern 角色卡資料（找不到 ccv3 或 chara 區塊）');
  }

  let jsonString: string;
  try {
    jsonString = decodeBase64ToUtf8(encoded);
  } catch {
    throw new Error('PNG 內嵌角色資料 Base64 解碼失敗');
  }

  const parsed = parseCharacterJson(jsonString);
  const avatar = `data:image/png;base64,${encodeBytesToBase64(bytes)}`;

  return {
    ...parsed,
    avatar,
    specVersion: charaV3Base64 ? 'v3' : parsed.specVersion,
  };
}

export function exportCharacterToV2Json(character: Character): string {
  const payload = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: character.name,
      description: character.description,
      personality: character.personality,
      scenario: character.scenario,
      first_mes: character.firstMes,
      alternate_greetings: character.alternateGreetings,
      mes_example: character.mesExample,
      creator_notes: character.creatorNotes,
      tags: [],
      creator: 'LiteTavern',
      character_version: '1.0',
      extensions: {},
    },
  };
  return JSON.stringify(payload, null, 2);
}
