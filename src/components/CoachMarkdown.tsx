import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { textDir, useI18n } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';

/**
 * Matches genuine Tekken 8 move notations inside inline `code` spans (e.g. df+2, ws+4,4, f+2,d+1,2, uf,n,4, qcf+2, 1+2, 3,2~b)
 * while rejecting plain stats/counters like 0/2, -15, +8, i14, 100%, or normal English/Spanish words.
 */
const MOVE_PART = /^(?:ch|ws|fc|wr|qcf|qcb|hcf|hcb|uf|ub|df|db|cd|ss|dpd|swa|mor|bao|h|b|fff?|f|d|u|n|t!|[1-4])$/i;

function moveCode(raw: string): string | null {
  if (!/[1-4]/.test(raw) || /^[+-]?\d+$/.test(raw)) return null;
  const notation = raw.replace(/([du])\/([fb])/gi, '$1$2')
    .replace(/\b(fff?|[du][fb]|[bfdu]|ws|wr|fc|cd|ss|qcf|qcb)\.?(?=[1-4])/gi, '$1+')
    .replace(/\s*\+\s*/g, '+')
    .replace(/\bfff\+/gi, 'f,f,f+').replace(/\bff\+/gi, 'f,f+')
    .replace(/\bqcf\+/gi, 'd,df,f+').replace(/\bqcb\+/gi, 'd,db,b+');
  if (!/[+,~>→]/.test(notation)) return null;
  return notation.split(/[+,~:\s>→]+/).every(part => MOVE_PART.test(part)) ? notation : null;
}

function renderInlineChildren(children: React.ReactNode): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child === 'string') {
      return <RichCoachText text={child.replace(/`+/g, '')} showNotation />;
    }
    return child;
  });
}

interface CoachMarkdownProps {
  content: string;
}

export const CoachMarkdown = React.memo(function CoachMarkdown({ content }: CoachMarkdownProps) {
  const { dir } = useI18n();
  return (
    <div className="coach-md" dir={dir === 'rtl' || textDir(content) === 'rtl' ? textDir(content) : undefined}>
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
          table: ({ children }) => <div className="coach-table"><table>{children}</table></div>,
          th: ({ children, style }) => <th style={style}>{renderInlineChildren(children)}</th>,
          td: ({ children, style }) => <td style={style}>{renderInlineChildren(children)}</td>,
          code: ({ className, children }) => {
            const value = String(children ?? '');
            // ReactMarkdown already wraps fenced code in a pre element.
            if (className || value.includes('\n')) return <code className={className}>{value}</code>;
            const raw = value.replace(/`+/g, '').trim();
            const notation = moveCode(raw);
            if (notation) {
              return (
                <span className="inline-move" title={raw}>
                  <span className="move-label" dir="ltr">{raw}</span>
                  <MoveNotation notation={notation} size="sm" />
                </span>
              );
            }
            return <code>{raw}</code>;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
