import { RotateCcw, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  DEFAULT_READING_CONTENT_MAX_WIDTH,
  DEFAULT_READING_FONT_FAMILY,
  DEFAULT_READING_FONT_SIZE,
  DEFAULT_READING_LINE_HEIGHT,
  DEFAULT_READING_PARAGRAPH_SPACING,
  DEFAULT_READING_THEME,
  READING_STYLE_LIMITS,
} from '../db';
import {
  READING_FONT_OPTIONS,
  READING_FONT_STACKS,
  READING_THEMES,
} from '../services/readingStyle';
import { useTavernStore } from '../store/useTavernStore';
import type { DisplaySettings } from '../types';

export function ReadingStylePopover() {
  const { settings, updateSettings } = useTavernStore();
  const [open, setOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<{ top: number; right: number }>({ top: 60, right: 12 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const display = settings.display;

  const patchDisplay = (patch: Partial<DisplaySettings>) => {
    void updateSettings({
      display: {
        ...display,
        ...patch,
      },
    });
  };

  const handleResetReadingStyle = () => {
    patchDisplay({
      theme: DEFAULT_READING_THEME,
      fontFamily: DEFAULT_READING_FONT_FAMILY,
      fontSize: DEFAULT_READING_FONT_SIZE,
      lineHeight: DEFAULT_READING_LINE_HEIGHT,
      paragraphSpacing: DEFAULT_READING_PARAGRAPH_SPACING,
      contentMaxWidth: DEFAULT_READING_CONTENT_MAX_WIDTH,
    });
  };

  const syncPanelPosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const panelWidth = Math.min(vw - 24, 336);
    const idealRight = Math.max(12, vw - rect.right);
    const maxRight = Math.max(12, vw - 12 - panelWidth);
    setPanelPos({
      top: Math.round(rect.bottom + 8),
      right: Math.round(Math.min(idealRight, maxRight)),
    });
  };

  useEffect(() => {
    if (!open) return;
    syncPanelPosition();

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleResize = () => syncPanelPosition();

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [open]);

  return (
    <div className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label="閱讀排版與主題"
        title="閱讀排版與主題"
        className={`tavern-transition inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold ${
          open
            ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
        }`}
      >
        <span className="font-serif-tavern text-[15px] leading-none tracking-tight">Aa</span>
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="region"
          aria-label="閱讀排版與主題快捷面板"
          style={{ top: `${panelPos.top}px`, right: `${panelPos.right}px` }}
          className="tavern-scroll fixed z-50 max-h-[calc(100dvh-4.75rem)] w-[min(calc(100vw-1.5rem),336px)] overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-sidebar)] p-4 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
            <span className="text-sm font-semibold text-[var(--text-primary)]">閱讀排版與主題</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleResetReadingStyle}
                className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>恢復預設排版</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="關閉閱讀排版面板"
                className="tavern-transition inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="space-y-3.5">
            {/* 主題快速切換 */}
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                閱讀主題
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {READING_THEMES.map((theme) => {
                  const active = display.theme === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => patchDisplay({ theme: theme.id })}
                      className={`tavern-transition flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-5 w-10 items-center justify-center gap-1 rounded border border-white/15"
                        style={{ backgroundColor: theme.canvasColor }}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: theme.textColor }}
                        />
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: theme.accentColor }}
                        />
                      </span>
                      <span>{theme.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 字體切換 */}
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                正文字體（純離線系統字型）
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {READING_FONT_OPTIONS.map((font) => {
                  const active = display.fontFamily === font.id;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => patchDisplay({ fontFamily: font.id })}
                      style={{ fontFamily: READING_FONT_STACKS[font.id] }}
                      className={`tavern-transition rounded-lg border px-2.5 py-2 text-center text-sm font-medium ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {font.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 即時排版滑桿 */}
            <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label htmlFor="quick-rp-font-size" className="text-[var(--text-secondary)]">
                    正文字號
                  </label>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {display.fontSize} px
                  </span>
                </div>
                <input
                  id="quick-rp-font-size"
                  type="range"
                  min={READING_STYLE_LIMITS.fontSize.min}
                  max={READING_STYLE_LIMITS.fontSize.max}
                  step={READING_STYLE_LIMITS.fontSize.step}
                  value={display.fontSize}
                  onChange={(e) => patchDisplay({ fontSize: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label htmlFor="quick-rp-line-height" className="text-[var(--text-secondary)]">
                    行距
                  </label>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {display.lineHeight.toFixed(2)}
                  </span>
                </div>
                <input
                  id="quick-rp-line-height"
                  type="range"
                  min={READING_STYLE_LIMITS.lineHeight.min}
                  max={READING_STYLE_LIMITS.lineHeight.max}
                  step={READING_STYLE_LIMITS.lineHeight.step}
                  value={display.lineHeight}
                  onChange={(e) => patchDisplay({ lineHeight: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label htmlFor="quick-rp-paragraph-gap" className="text-[var(--text-secondary)]">
                    段落間距
                  </label>
                  <span className="tabular-nums font-medium text-[var(--text-primary)]">
                    {display.paragraphSpacing.toFixed(1)} em
                  </span>
                </div>
                <input
                  id="quick-rp-paragraph-gap"
                  type="range"
                  min={READING_STYLE_LIMITS.paragraphSpacing.min}
                  max={READING_STYLE_LIMITS.paragraphSpacing.max}
                  step={READING_STYLE_LIMITS.paragraphSpacing.step}
                  value={display.paragraphSpacing}
                  onChange={(e) => patchDisplay({ paragraphSpacing: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="quick-rp-max-width" className="text-[var(--text-secondary)]">
                    版心寬度（桌機）
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="tabular-nums font-medium text-[var(--text-primary)]">
                      {display.contentMaxWidth === 0 ? '滿寬' : `${display.contentMaxWidth} px`}
                    </span>
                    <button
                      type="button"
                      aria-pressed={display.contentMaxWidth === 0}
                      onClick={() =>
                        patchDisplay({
                          contentMaxWidth:
                            display.contentMaxWidth === 0 ? DEFAULT_READING_CONTENT_MAX_WIDTH : 0,
                        })
                      }
                      className={`tavern-transition rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                        display.contentMaxWidth === 0
                          ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      滿寬
                    </button>
                  </div>
                </div>
                <input
                  id="quick-rp-max-width"
                  type="range"
                  min={READING_STYLE_LIMITS.contentMaxWidth.min}
                  max={READING_STYLE_LIMITS.contentMaxWidth.max}
                  step={READING_STYLE_LIMITS.contentMaxWidth.step}
                  value={
                    display.contentMaxWidth === 0
                      ? READING_STYLE_LIMITS.contentMaxWidth.max
                      : display.contentMaxWidth
                  }
                  onChange={(e) => patchDisplay({ contentMaxWidth: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
