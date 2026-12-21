import { describe, expect, it } from 'vitest';
import {
  exportCharacterToV2Json,
  parseCharacterJson,
  parseCharacterPng,
} from '../src/services/characterCard';
import type { Character } from '../src/types';

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + 4 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  // 測試用 CRC 填 0（解析器不驗證 CRC）
  view.setUint32(8 + data.length, 0, false);
  return out;
}

function createFakePng(textChunks: Array<{ keyword: string; base64Value: string }>): ArrayBuffer {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks: Uint8Array[] = [sig];

  // 最小 IHDR chunk
  const ihdr = new Uint8Array(13);
  chunks.push(buildPngChunk('IHDR', ihdr));

  const encoder = new TextEncoder();
  for (const item of textChunks) {
    const keyBytes = encoder.encode(item.keyword);
    const valBytes = encoder.encode(item.base64Value);
    const data = new Uint8Array(keyBytes.length + 1 + valBytes.length);
    data.set(keyBytes, 0);
    data[keyBytes.length] = 0;
    data.set(valBytes, keyBytes.length + 1);
    chunks.push(buildPngChunk('tEXt', data));
  }

  chunks.push(buildPngChunk('IEND', new Uint8Array(0)));

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.length;
  }
  return combined.buffer;
}

describe('characterCard PNG V2/V3 & JSON 匯入匯出', () => {
  it('可正確解析 V2 PNG (chara tEXt chunk) 含台灣繁體中文 UTF-8 並擷取頭像 Data URL', () => {
    const v2Json = JSON.stringify({
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '琥珀老闆娘艾莉絲',
        description: '總是提著油燈守在酒館吧檯後。',
        personality: '溫柔細心、略帶幽默',
        scenario: '雨夜的酒館',
        first_mes: '歡迎光臨，{{user}}！',
        alternate_greetings: ['今晚想喝點什麼呢？'],
        mes_example: '<START>\n{{user}}: 晚安\n{{char}}: 晚安呀。',
        creator_notes: '測試備註',
      },
    });

    const png = createFakePng([{ keyword: 'chara', base64Value: encodeUtf8Base64(v2Json) }]);
    const parsed = parseCharacterPng(png);

    expect(parsed.specVersion).toBe('v2');
    expect(parsed.name).toBe('琥珀老闆娘艾莉絲');
    expect(parsed.firstMes).toBe('歡迎光臨，{{user}}！');
    expect(parsed.alternateGreetings).toEqual(['今晚想喝點什麼呢？']);
    expect(parsed.avatar?.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('同時存在 chara 與 ccv3 時優先解析 V3 (ccv3)', () => {
    const v2Json = JSON.stringify({
      spec: 'chara_card_v2',
      data: { name: '舊版名稱', first_mes: '舊開場白' },
    });
    const v3Json = JSON.stringify({
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: 'V3 角色卡',
        description: '完整 V3 描述',
        first_mes: '你好，來自 V3！',
        alternate_greetings: ['備選一', '備選二'],
      },
    });

    const png = createFakePng([
      { keyword: 'chara', base64Value: encodeUtf8Base64(v2Json) },
      { keyword: 'ccv3', base64Value: encodeUtf8Base64(v3Json) },
    ]);
    const parsed = parseCharacterPng(png);

    expect(parsed.specVersion).toBe('v3');
    expect(parsed.name).toBe('V3 角色卡');
    expect(parsed.alternateGreetings).toEqual(['備選一', '備選二']);
  });

  it('非 PNG 或缺少角色區塊時應拋出明確錯誤', () => {
    const invalid = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    expect(() => parseCharacterPng(invalid)).toThrow('不是有效的 PNG');

    const emptyPng = createFakePng([]);
    expect(() => parseCharacterPng(emptyPng)).toThrow('找不到 ccv3 或 chara');
  });

  it('JSON 匯出為 V2 並可無損重新匯入', () => {
    const char: Character = {
      id: 'c-1',
      name: '林默',
      description: '沉默寡言的古籍修復師',
      personality: '冷靜、專注',
      scenario: '老書店二樓',
      firstMes: '請輕聲，這頁紙很脆弱。',
      alternateGreetings: ['你也是來找那本失落手稿的嗎？'],
      mesExample: '<START>\n{{user}}: 你好\n{{char}}: 嗯。',
      creatorNotes: '相容性測試',
      createdAt: 1,
      updatedAt: 1,
    };

    const exported = exportCharacterToV2Json(char);
    const reimported = parseCharacterJson(exported);

    expect(reimported.name).toBe(char.name);
    expect(reimported.description).toBe(char.description);
    expect(reimported.personality).toBe(char.personality);
    expect(reimported.scenario).toBe(char.scenario);
    expect(reimported.firstMes).toBe(char.firstMes);
    expect(reimported.alternateGreetings).toEqual(char.alternateGreetings);
    expect(reimported.mesExample).toBe(char.mesExample);
    expect(reimported.creatorNotes).toBe(char.creatorNotes);
  });
});
