export type RoleplaySegmentKind = 'plain' | 'action' | 'emphasis';

export interface RoleplayTextSegment {
  kind: RoleplaySegmentKind;
  text: string;
}

export interface TokenizeRoleplayOptions {
  /** 是否在著色時去除首尾 () / （） / "" / “” / 〝〞 外框符號（僅影響視覺呈現） */
  hideDelimiters?: boolean;
}

/**
 * 純文字語意切分正規式：
 * - 僅匹配同列內（不跨換行）已閉合的成對括號 () / （）與成對雙引號 "" / “” / 〝〞
 * - 不會影響台灣繁體中文常用引號「」；串流中未閉合的符號安全維持純文字
 */
const ROLEPLAY_SEGMENT_PATTERN =
  /(\([^()\r\n]+\)|（[^（）\r\n]+）|"[^"\r\n]+"|“[^“”\r\n]+”|〝[^〝〞\r\n]+〞)/g;

export function tokenizeRoleplayText(
  text: string,
  options: TokenizeRoleplayOptions = {},
): RoleplayTextSegment[] {
  if (!text) return [];
  const hideDelimiters = Boolean(options.hideDelimiters);
  const segments: RoleplayTextSegment[] = [];
  let lastIndex = 0;

  ROLEPLAY_SEGMENT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ROLEPLAY_SEGMENT_PATTERN.exec(text)) !== null) {
    const start = match.index;
    const token = match[0];

    if (start > lastIndex) {
      segments.push({ kind: 'plain', text: text.slice(lastIndex, start) });
    }

    const firstChar = token[0];
    const kind: RoleplaySegmentKind =
      firstChar === '(' || firstChar === '（' ? 'action' : 'emphasis';
    const displayText = hideDelimiters ? token.slice(1, -1) : token;
    segments.push({ kind, text: displayText });
    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'plain', text: text.slice(lastIndex) });
  }

  return segments;
}
