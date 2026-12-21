import { Children, type CSSProperties, type ReactNode, useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { tokenizeRoleplayText } from '../services/roleplayTextHighlight';

interface RoleplayMarkdownProps {
  content: string;
  highlightEnabled: boolean;
  hideDelimiters?: boolean;
  actionColor?: string;
  emphasisColor?: string;
  className?: string;
}

/**
 * 僅對 p / li / blockquote / em / strong 的直接純文字子節點做安全語意著色，
 * 明確跳過 code / pre / a，且不經任何未淨化 HTML 字串替換。
 */
function highlightDirectTextChildren(children: ReactNode, hideDelimiters: boolean): ReactNode {
  return Children.map(children, (child, childIdx) => {
    if (typeof child !== 'string') {
      return child;
    }
    const segments = tokenizeRoleplayText(child, { hideDelimiters });
    if (segments.length === 1 && segments[0].kind === 'plain') {
      return child;
    }
    return segments.map((seg, segIdx) => {
      if (seg.kind === 'action') {
        return (
          <span key={`rp-${childIdx}-${segIdx}`} className="rp-action">
            {seg.text}
          </span>
        );
      }
      if (seg.kind === 'emphasis') {
        return (
          <span key={`rp-${childIdx}-${segIdx}`} className="rp-emphasis">
            {seg.text}
          </span>
        );
      }
      return seg.text;
    });
  });
}

export function RoleplayMarkdown({
  content,
  highlightEnabled,
  hideDelimiters = true,
  actionColor,
  emphasisColor,
  className = 'tavern-prose',
}: RoleplayMarkdownProps) {
  const components = useMemo<Components | undefined>(() => {
    if (!highlightEnabled) return undefined;
    return {
      p: ({ node: _node, children, ...props }) => (
        <p {...props}>{highlightDirectTextChildren(children, hideDelimiters)}</p>
      ),
      li: ({ node: _node, children, ...props }) => (
        <li {...props}>{highlightDirectTextChildren(children, hideDelimiters)}</li>
      ),
      blockquote: ({ node: _node, children, ...props }) => (
        <blockquote {...props}>{highlightDirectTextChildren(children, hideDelimiters)}</blockquote>
      ),
      em: ({ node: _node, children, ...props }) => (
        <em {...props}>{highlightDirectTextChildren(children, hideDelimiters)}</em>
      ),
      strong: ({ node: _node, children, ...props }) => (
        <strong {...props}>{highlightDirectTextChildren(children, hideDelimiters)}</strong>
      ),
    };
  }, [highlightEnabled, hideDelimiters]);

  const style = useMemo(
    () =>
      ({
        ...(actionColor ? { '--rp-action-color': actionColor } : {}),
        ...(emphasisColor ? { '--rp-emphasis-color': emphasisColor } : {}),
      }) as CSSProperties,
    [actionColor, emphasisColor],
  );

  return (
    <div className={className} style={style}>
      <ReactMarkdown components={components}>{content}</ReactMarkdown>
    </div>
  );
}
