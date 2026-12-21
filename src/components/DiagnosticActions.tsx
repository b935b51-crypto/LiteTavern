import { Check, Copy, FileDown } from 'lucide-react';
import { useState } from 'react';
import {
  copyDiagnosticToClipboard,
  type ErrorDiagnosticReport,
  exportDiagnosticMarkdownFile,
  formatErrorDiagnosticMarkdown,
} from '../services/errorDiagnostic';

interface DiagnosticActionsProps {
  report: ErrorDiagnosticReport;
  compact?: boolean;
}

export function DiagnosticActions({ report, compact = false }: DiagnosticActionsProps) {
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState(false);

  const handleCopy = async () => {
    const markdown = formatErrorDiagnosticMarkdown(report);
    const ok = await copyDiagnosticToClipboard(markdown);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = async () => {
    await exportDiagnosticMarkdownFile(report);
    setExported(true);
    setTimeout(() => setExported(false), 1800);
  };

  const btnClass = compact
    ? 'tavern-transition inline-flex shrink-0 items-center gap-1 rounded bg-[var(--danger)]/18 px-2 py-0.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)]/28'
    : 'tavern-transition inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--danger)]/35 bg-[var(--danger)]/15 px-2.5 py-1 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)]/25';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => void handleCopy()}
        title="複製精簡脫敏診斷報告（Markdown，不含金鑰與頭像）"
        className={btnClass}
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>已複製</span>
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>複製診斷</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => void handleDownload()}
        title="下載精簡脫敏診斷報告 .md 檔案"
        className={btnClass}
      >
        {exported ? (
          <>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>已匯出</span>
          </>
        ) : (
          <>
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>下載 .md</span>
          </>
        )}
      </button>
    </div>
  );
}
