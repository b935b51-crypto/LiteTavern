import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { insertSymbolAtSelection } from '../src/components/ChatComposer';
import { RoleplayMarkdown } from '../src/components/RoleplayMarkdown';
import {
  DEFAULT_MEMORY_ARCHIVE_GUARDRAIL,
  DEFAULT_MEMORY_RESOLVED_GUARDRAIL,
} from '../src/services/memoryService';
import {
  buildMemoryGoogleRequestBody,
  buildMemoryLocalRequestBody,
  DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
} from '../src/services/memoryUpdater';
import { buildPrompt } from '../src/services/promptBuilder';
import { tokenizeRoleplayText } from '../src/services/roleplayTextHighlight';
import type { Character, DynamicMemoryState, Message, Preset, UserPersona } from '../src/types';

describe('Phase 2.2 對話語意著色解析與安全 Markdown 渲染', () => {
  it('正確切分半形 () / 全形（）與半形 "" / 全形 “”，且不誤判「」', () => {
    const input = '（輕聲嘆氣）「這件事真的很"重要"，而且也是“秘密”！」(微微點頭)';
    const segments = tokenizeRoleplayText(input);

    expect(segments).toEqual([
      { kind: 'action', text: '（輕聲嘆氣）' },
      { kind: 'plain', text: '「這件事真的很' },
      { kind: 'emphasis', text: '"重要"' },
      { kind: 'plain', text: '，而且也是' },
      { kind: 'emphasis', text: '“秘密”' },
      { kind: 'plain', text: '！」' },
      { kind: 'action', text: '(微微點頭)' },
    ]);
  });

  it('未閉合的括號或引號與跨行符號安全退回純文字（串流不閃爍）', () => {
    expect(tokenizeRoleplayText('(正在倒茶尚未結束')).toEqual([
      { kind: 'plain', text: '(正在倒茶尚未結束' },
    ]);
    expect(tokenizeRoleplayText('「這是"尚未閉合的強調')).toEqual([
      { kind: 'plain', text: '「這是"尚未閉合的強調' },
    ]);
    expect(tokenizeRoleplayText('(跨行\n不算閉合)')).toEqual([
      { kind: 'plain', text: '(跨行\n不算閉合)' },
    ]);
  });

  it('RoleplayMarkdown 安全套用 rp-action / rp-emphasis，且絕不破壞程式碼區塊與 Markdown 連結', () => {
    const markdown = [
      '（走近吧檯）「請參考 [說明(文件)](https://example.com/a) 與 `"程式碼(不著色)"`！」',
      '',
      '```ts',
      'const msg = "(不應被著色)";',
      '```',
    ].join('\n');

    const html = renderToStaticMarkup(
      createElement(RoleplayMarkdown, {
        content: markdown,
        highlightEnabled: true,
        hideDelimiters: false,
        actionColor: '#93a4c8',
        emphasisColor: '#fbbf24',
      }),
    );

    // 段落內的全形括號被著色，且「」留在純文字
    expect(html).toContain('<span class="rp-action">（走近吧檯）</span>');
    expect(html).toContain('「請參考 ');
    // Markdown 連結完整保留，內部 (文件) 不被加上 rp-action
    expect(html).toContain('<a href="https://example.com/a">說明(文件)</a>');
    // 行內 code 與 fenced pre>code 不被加上 rp-action 或 rp-emphasis
    expect(html).toContain('<code>&quot;程式碼(不著色)&quot;</code>');
    expect(html).toContain('const msg = &quot;(不應被著色)&quot;;');
  });

  it('相容台灣注音全形雙引號 〝...〞 著色與去框顯示，且不誤判「」與未閉合符號', () => {
    const input = '「這是〝強調重點〞，不是普通詞。」';
    expect(tokenizeRoleplayText(input)).toEqual([
      { kind: 'plain', text: '「這是' },
      { kind: 'emphasis', text: '〝強調重點〞' },
      { kind: 'plain', text: '，不是普通詞。」' },
    ]);

    expect(tokenizeRoleplayText(input, { hideDelimiters: true })).toEqual([
      { kind: 'plain', text: '「這是' },
      { kind: 'emphasis', text: '強調重點' },
      { kind: 'plain', text: '，不是普通詞。」' },
    ]);

    expect(tokenizeRoleplayText('「未閉合〝不應著色')).toEqual([
      { kind: 'plain', text: '「未閉合〝不應著色' },
    ]);
    expect(tokenizeRoleplayText('〝跨行\n不著色〞')).toEqual([
      { kind: 'plain', text: '〝跨行\n不著色〞' },
    ]);

    const html = renderToStaticMarkup(
      createElement(RoleplayMarkdown, {
        content: '「記得〝準時到達〞喔！」`〝程式碼不著色〞`',
        highlightEnabled: true,
        hideDelimiters: true,
        actionColor: '#93a4c8',
        emphasisColor: '#fbbf24',
      }),
    );
    expect(html).toContain('<span class="rp-emphasis">準時到達</span>');
    expect(html).toContain('<code>〝程式碼不著色〞</code>');
  });
});

describe('ChatComposer 快捷標點智慧插入（insertSymbolAtSelection）', () => {
  it('單一標點於游標位置插入或取代反白選取範圍，游標移至符號後方', () => {
    expect(insertSymbolAtSelection('你好世界', 2, 2, { text: '，' })).toEqual({
      value: '你好，世界',
      cursor: 3,
    });
    expect(insertSymbolAtSelection('思考中', 3, 3, { text: '……' })).toEqual({
      value: '思考中……',
      cursor: 5,
    });
    expect(insertSymbolAtSelection('你好世界', 1, 3, { text: '！' })).toEqual({
      value: '你！界',
      cursor: 2,
    });
  });

  it('成對符號無選取文字時自動將游標置中於左右符號之間', () => {
    expect(insertSymbolAtSelection('', 0, 0, { left: '（', right: '）' })).toEqual({
      value: '（）',
      cursor: 1,
    });
    expect(insertSymbolAtSelection('她笑著說', 4, 4, { left: '「', right: '」' })).toEqual({
      value: '她笑著說「」',
      cursor: 5,
    });
    expect(insertSymbolAtSelection('這很關鍵', 2, 2, { left: '"', right: '"' })).toEqual({
      value: '這很""關鍵',
      cursor: 3,
    });
  });

  it('成對符號於有反白選取文字時自動包覆選取文字並將游標移至右符號後方', () => {
    expect(insertSymbolAtSelection('她輕輕點頭', 1, 5, { left: '（', right: '）' })).toEqual({
      value: '她（輕輕點頭）',
      cursor: 7,
    });
    expect(insertSymbolAtSelection('「這是重點喔」', 3, 5, { left: '"', right: '"' })).toEqual({
      value: '「這是"重點"喔」',
      cursor: 7,
    });
    expect(insertSymbolAtSelection('你好嗎', 0, 3, { left: '「', right: '」' })).toEqual({
      value: '「你好嗎」',
      cursor: 5,
    });
  });
});

describe('Phase 2.2 自訂記憶提示詞生效與回退預設常數', () => {
  const character: Character = {
    id: 'c1',
    name: '艾莉絲',
    description: '老闆娘',
    personality: '溫和',
    scenario: '酒館',
    firstMes: '你好',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    createdAt: 1,
    updatedAt: 1,
  };
  const persona: UserPersona = {
    id: 'u1',
    name: '旅人',
    description: '',
    createdAt: 1,
    updatedAt: 1,
  };
  const preset: Preset = {
    id: 'p1',
    name: '預設',
    mainPrompt: '扮演 {{char}}',
    postHistoryInstructions: '',
    temperature: 0.8,
    topP: 0.95,
    maxTokens: 1024,
    contextWindowMessages: 20,
    stopSequences: [],
    createdAt: 1,
    updatedAt: 1,
  };
  const memoryState: DynamicMemoryState = {
    currentScene: { time: '夜', location: '酒館', situation: '閒聊' },
    characters: [],
    activeArcs: [],
    resolvedMilestones: [{ id: 'm1', summary: '和好', impact: '關係更親近' }],
    archive: [
      {
        id: 'a1',
        title: '雪山往事',
        keywords: ['雪山'],
        summary: '三年前脫險',
        createdAtOrder: 0,
        pinned: true,
      },
    ],
  };
  const messages: Message[] = [
    {
      id: 'msg1',
      chatId: 'ch1',
      role: 'user',
      swipes: ['你好'],
      activeSwipeIndex: 0,
      createdAt: 1,
      order: 0,
    },
  ];

  it('自訂 updaterSystemPrompt 生效於 Google 與 Local 背景請求，清空時回退預設常數', () => {
    const customUpdater = '自訂記憶提取規則：務必只輸出 JSON。';

    const googleCustom = buildMemoryGoogleRequestBody(
      'gemini-3.8-flash',
      'user-payload',
      customUpdater,
    ) as { systemInstruction: { parts: Array<{ text: string }> } };
    expect(googleCustom.systemInstruction.parts[0].text).toBe(customUpdater);

    const googleDefault = buildMemoryGoogleRequestBody('gemini-3.8-flash', 'user-payload', '   ') as {
      systemInstruction: { parts: Array<{ text: string }> };
    };
    expect(googleDefault.systemInstruction.parts[0].text).toBe(
      DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT,
    );

    const localCustom = buildMemoryLocalRequestBody('qwen3', 'user-payload', customUpdater) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(localCustom.messages[0].content).toBe(customUpdater);

    const localDefault = buildMemoryLocalRequestBody('qwen3', 'user-payload', '') as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(localDefault.messages[0].content).toBe(DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT);
  });

  it('自訂 resolvedGuardrailPrompt 與 archiveGuardrailPrompt 生效於 promptBuilder 區域 2 且支援巨集替換，清空時回退預設常數', () => {
    const builtCustom = buildPrompt({
      preset,
      character,
      persona,
      messages,
      dynamicMemoryState: memoryState,
      memoryOptions: {
        resolvedGuardrailPrompt: '自訂里程碑約束：除非 {{user}} 主動問 {{char}}，否則不重提。',
        archiveGuardrailPrompt: '自訂歸檔約束：僅作久遠歷史參考。',
      },
    });

    expect(builtCustom.sections.dynamicContext).toContain(
      '自訂里程碑約束：除非 旅人 主動問 艾莉絲，否則不重提。',
    );
    expect(builtCustom.sections.dynamicContext).toContain('自訂歸檔約束：僅作久遠歷史參考。');

    const builtDefault = buildPrompt({
      preset,
      character,
      persona,
      messages,
      dynamicMemoryState: memoryState,
      memoryOptions: {
        resolvedGuardrailPrompt: '',
        archiveGuardrailPrompt: '   ',
      },
    });

    expect(builtDefault.sections.dynamicContext).toContain(
      DEFAULT_MEMORY_RESOLVED_GUARDRAIL.replace('{{user}}', '旅人'),
    );
    expect(builtDefault.sections.dynamicContext).toContain(DEFAULT_MEMORY_ARCHIVE_GUARDRAIL);
  });
});
