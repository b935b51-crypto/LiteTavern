import type { DisplaySettings, ReadingFontFamily, ReadingThemeId } from '../types';

export interface ReadingThemeMeta {
  id: ReadingThemeId;
  label: string;
  description: string;
  canvasColor: string;
  surfaceColor: string;
  textColor: string;
  accentColor: string;
}

export const READING_THEMES: readonly ReadingThemeMeta[] = [
  {
    id: 'dark',
    label: '經典深灰',
    description: '冷調深灰，平衡對比',
    canvasColor: '#0e0f12',
    surfaceColor: '#1a1c23',
    textColor: '#f2ede4',
    accentColor: '#d99b4e',
  },
  {
    id: 'warm-ink',
    label: '暖墨書卷',
    description: '低藍光炭墨與暖米紙色',
    canvasColor: '#151310',
    surfaceColor: '#25211c',
    textColor: '#ebe4d8',
    accentColor: '#d8a15c',
  },
  {
    id: 'midnight-oled',
    label: '純黑省電',
    description: '深黑護眼，適合夜間與手機',
    canvasColor: '#07080a',
    surfaceColor: '#12151b',
    textColor: '#e3e6ee',
    accentColor: '#d9a054',
  },
] as const;

export const READING_FONT_STACKS: Record<ReadingFontFamily, string> = {
  sans: '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, -apple-system, sans-serif',
  serif:
    '"Noto Serif TC", "Source Han Serif TC", "Songti TC", "PMingLiU", "PingFang TC", Georgia, serif',
};

export const READING_FONT_OPTIONS: ReadonlyArray<{
  id: ReadingFontFamily;
  label: string;
  sample: string;
}> = [
  { id: 'sans', label: '現代無襯線', sample: '清晰俐落' },
  { id: 'serif', label: '書卷明體', sample: '溫潤書卷' },
];

/**
 * 將閱讀主題與排版參數即時寫入 :root（dataset.theme + CSS 變數 + theme-color meta），
 * 全程零外部字型請求與零白屏閃爍。
 */
export function applyDisplaySettingsToRoot(display: DisplaySettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = display.theme;
  root.style.setProperty('--rp-font-family', READING_FONT_STACKS[display.fontFamily]);
  root.style.setProperty('--rp-font-size', `${display.fontSize}px`);
  root.style.setProperty('--rp-line-height', String(display.lineHeight));
  root.style.setProperty('--rp-paragraph-gap', `${display.paragraphSpacing}em`);
  root.style.setProperty(
    '--rp-content-max-width',
    display.contentMaxWidth === 0 ? '100%' : `${display.contentMaxWidth}px`,
  );

  const themeMeta = READING_THEMES.find((t) => t.id === display.theme);
  if (themeMeta) {
    const metaEl = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaEl) {
      metaEl.content = themeMeta.canvasColor;
    }
  }
}
