import { coachMessage } from '../shared/coachMessages.js';
import type { Button, Direction, InputFrame, LanguageId, ParsedToken } from '../shared/types.js';

// Read commands individually so stance transitions never become part of a button token.
export function parseTekkenNotation(notation: string): ParsedToken[] {
  const cleaned = notation
    .replace(/\(advanced:.*$/i, '')
    .replace(/\((?![1-4])[^)]*\)/g, ' ')
    .replace(/([du])\/([fb])/gi, '$1$2')
    .replace(/\b(?:e?wgf|dark upper)\b/gi, 'f,n,d,df+2')
    .replace(/~(?:df|db|uf|ub|[bfud])\b/gi, ' ')
    .replace(/\b(?:i?ws|fc|wr|qc[fb])\s+(?=[1-4])/gi, s => s.trim() + '+')
    .replace(/\s*\+\s*/g, '+')
    .replace(/\b(?:df|db|uf|ub|[bfud])\s+(?=i?ws\+)/gi, '')
    .replace(/\b(?:[a-z]{2,})[.](?=[dufb])/gi, '')
    .replace(/\b(?:ff+|bf)(?=\+?[1-4])/gi, 'f')
    .replace(/\b(?:[a-z]{2,})(?=[1-4])/gi, prefix =>
      /^(?:df|db|uf|ub|i?ws|fc|wr|qc[fb])$/i.test(prefix) ? prefix : ' ');
  const tokens: ParsedToken[] = [];
  const commands = /\b(?:(qc[fb]|[du][fb]|[fbudn]|i?ws|fc|wr)\+?)?([1-4](?:\+?[1-4])*)|\b([du][fb]|[fbudn]|qc[fb])\b/gi;
  for (const match of cleaned.matchAll(commands)) {
    const prefix = (match[1] ?? match[3] ?? '').toLowerCase();
    const buttons = (match[2]?.replace(/\+/g, '').split('').sort() ?? []) as Button[];
    const motion = prefix === 'qcf' || prefix === 'qcb' ? prefix : undefined;
    if (motion) {
      for (const direction of ['d', motion === 'qcf' ? 'df' : 'db'] as const) {
        tokens.push({ raw: direction, display: direction, direction, buttons: [] });
      }
    }
    const direction: Direction | null = motion === 'qcb' ? 'b'
      : motion || prefix === 'wr' ? 'f'
      : !prefix || /^(?:i?ws|fc)$/.test(prefix) ? null : prefix as Direction;
    const raw = motion ? [direction, ...buttons].join('+') : match[0];
    tokens.push({
      raw, display: raw, direction, buttons,
      isNeutral: direction === 'n' && !buttons.length,
      isWhileStanding: /^(?:i?ws)$/.test(prefix),
      ...(motion && { motionHint: motion }),
    });
  }
  // Some imported guides contain prose-only routes. Keep them displayable,
  // without inventing a playable input or an attack signature.
  if (!tokens.length && notation.includes('>')) {
    for (const raw of notation.split('>').map(part => part.trim())) {
      if (raw && !/^(?:dpd|swa|cd|mor|bao|t!|(?:short|micro)?dash|ss[rl])$/i.test(raw)) {
        tokens.push({ raw, display: raw, direction: null, buttons: [] });
      }
    }
  }
  return tokens;
}

/** Buttons this close together land on the same game frame, so they are always one chord. */
export const SAME_FRAME_MS = 17;
/** About two frames: a chord's second button may still arrive this late while the first is held. */
export const CHORD_WINDOW_MS = 35;

/** Buttons that went down in this frame. Frames list every held button, so holding one is not another press. */
export function pressedButtons(
  frame: Pick<InputFrame, 'buttons'>, previous?: Pick<InputFrame, 'buttons' | 'tap'> | null,
): Button[] {
  const held = previous && !previous.tap ? previous.buttons : [];
  return frame.buttons.filter(b => !held.includes(b));
}

export interface TokenMatchResult {
  matched: boolean;
  reason?: string;
}

/**
 * Checks whether an incoming InputFrame satisfies the expected ParsedToken.
 */
export function matchesToken(frame: InputFrame, token: ParsedToken, language: LanguageId = 'en'): TokenMatchResult {
  if (token.isNeutral) {
    if (frame.direction === 'n' && frame.buttons.length === 0) {
      return { matched: true };
    }
    return { matched: false };
  }

  // Direction-only token (like the first "f" in "f,f+2" or "d" in "f,n,d,df+2")
  if (token.direction && token.buttons.length === 0) {
    if (frame.direction === token.direction) {
      return { matched: true };
    }
    return { matched: false };
  }

  // Button-only token (like "1" in "2,1"): accept regardless of slight neutral/direction drift unless strictly mismatched
  if (!token.direction && token.buttons.length > 0) {
    const hasAll = token.buttons.every((b) => frame.buttons.includes(b));
    const exactCount = frame.buttons.length === token.buttons.length;
    if (hasAll && exactCount) {
      return { matched: true };
    }
    if (frame.buttons.length > 0) {
      return {
        matched: false,
        reason: coachMessage(language, 'missButtons', { got: frame.buttons.join('+'), expected: token.display }),
      };
    }
    return { matched: false };
  }

  // Direction + Button token (like "df+2" or "d+3+4")
  if (token.direction && token.buttons.length > 0) {
    const dirOk = frame.direction === token.direction;
    const btnsOk =
      token.buttons.every((b) => frame.buttons.includes(b)) &&
      frame.buttons.length === token.buttons.length;

    if (dirOk && btnsOk) {
      return { matched: true };
    }

    // Only produce diagnostic when the user actually pressed a button
    if (frame.buttons.length > 0) {
      if (!dirOk && btnsOk) {
        return {
          matched: false,
          reason: coachMessage(language, 'missDirection', { got: formatInputFrame(frame), expected: token.display }),
        };
      }
      if (dirOk && !btnsOk) {
        return {
          matched: false,
          reason: coachMessage(language, 'missAttack', {
            direction: token.direction, got: frame.buttons.join('+'), expected: token.buttons.join('+'),
          }),
        };
      }
      return {
        matched: false,
        reason: coachMessage(language, 'missButtons', { got: formatInputFrame(frame), expected: token.display }),
      };
    }
  }

  return { matched: false };
}

export function formatInputFrame(frame: InputFrame): string {
  const dirPart = frame.direction === 'n' ? '' : frame.direction;
  const btnPart = frame.buttons.join('+');
  if (dirPart && btnPart) return `${dirPart}+${btnPart}`;
  if (dirPart) return dirPart;
  if (btnPart) return btnPart;
  return 'n';
}
