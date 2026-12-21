import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MoveNotation, RichCoachText } from './MoveNotation';

/**
 * Matches genuine Tekken 8 move notations inside inline `code` spans (e.g. df+2, ws+4,4, f+2,d+1,2, uf,n,4, qcf+2, 1+2, 3,2~b)
 * while rejecting plain stats/counters like 0/2, -15, +8, i14, 100%, or normal English/Spanish words.
 */
const INLINE_NOTATION_RE =
  /^(?:(?:ch|ws|fc|wr|qcf|qcb|hcf|hcb|f,n,d,df|f,f,f|f,f|ff|fff|uf|ub|df|db|cd|ss|dpd|swa|mor|bao|h\.|b|f|d|u|n)[+.,~:\s-]*)*[1-4](?:[+,~:\s>-]*(?:(?:ws|fc|wr|qcf|qcb|uf|ub|df|db|b|f|d|u|n|t!|dpd|swa)[+.,~:\s-]*)*[1-4]|~[bfdu]|t!)*$/i;

function isTekkenMoveCode(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.length > 48) return false;
  // Reject ratios (0/2), frame numbers (-15, +8, i14), percentages (80%), or plain multi-digit numbers (120)
  if (/^[+-]?\d+$/.test(s) || /^\d+\/\d+$/.test(s) || /^i\d+/i.test(s) || s.includes('%')) {
    return false;
  }
  // Must contain at least one button 1-4 AND either a Tekken direction/stance/separator (+, ,, ~, >)
  if (!/[1-4]/.test(s)) return false;
  if (!/[+,~>]|^(?:ws|fc|wr|qcf|qcb|df|db|uf|ub|ff|fff|cd|ss|f|b|d|u)[+.]?[1-4]/i.test(s)) {
    return false;
  }
  return INLINE_NOTATION_RE.test(s);
}

function renderInlineChildren(children: React.ReactNode): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child === 'string') {
      return <RichCoachText text={child} />;
    }
    return child;
  });
}

interface CoachMarkdownProps {
  content: string;
}

export const CoachMarkdown: React.FC<CoachMarkdownProps> = ({ content }) => {
  return (
    <div className="coach-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p>{renderInlineChildren(children)}</p>,
          li: ({ children }) => <li>{renderInlineChildren(children)}</li>,
          strong: ({ children }) => <strong>{renderInlineChildren(children)}</strong>,
          em: ({ children }) => <em>{renderInlineChildren(children)}</em>,
          h1: ({ children }) => <h3>{renderInlineChildren(children)}</h3>,
          h2: ({ children }) => <h4>{renderInlineChildren(children)}</h4>,
          h3: ({ children }) => <h5>{renderInlineChildren(children)}</h5>,
          td: ({ children }) => <td>{renderInlineChildren(children)}</td>,
          code: ({ className, children }) => {
            const raw = String(children ?? '').replace(/\n$/, '').trim();
            const isBlock = Boolean(className) || raw.includes('\n');
            if (!isBlock && isTekkenMoveCode(raw)) {
              return (
                <span className="coach-md-move">
                  <MoveNotation notation={raw} size="sm" />
                </span>
              );
            }
            if (isBlock) {
              return (
                <pre className="coach-md-pre">
                  <code>{raw}</code>
                </pre>
              );
            }
            return <code className="coach-md-code">{raw}</code>;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
