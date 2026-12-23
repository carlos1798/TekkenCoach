/** Builds a command tap by tap: "df", then "2" makes df+2, and another "1" makes the string df+2,1. */
export const PAD_MOTIONS = ['qcf', 'qcb', 'ws'] as const;
export const PAD_BUTTONS = ['1', '2', '3', '4', '1+2', '3+4', '2+3', '1+4'] as const;
export const TORNADO_MARK = 'T!';

const MARK = / T!$/;
const lastWord = (text: string) => text.match(/[a-z]+$/i)?.[0].toLowerCase();
const isMotion = (word?: string) => PAD_MOTIONS.includes(word as (typeof PAD_MOTIONS)[number]);

export function tapPad(text: string, tap: string): string {
  const mark = MARK.test(text) ? ` ${TORNADO_MARK}` : '';
  const command = text.replace(MARK, '').trim();
  if (tap === TORNADO_MARK) return command && !mark ? `${command} ${TORNADO_MARK}` : command;
  if (!command) return tap;
  const word = lastWord(command);
  if (/^[1-4]/.test(tap)) return `${command}${word ? '+' : ','}${tap}${mark}`;
  // Only plain directions chain, as in f,f or f,n,d,df. A motion replaces what came before it.
  const chains = !word || (!isMotion(word) && !isMotion(tap));
  return (chains ? `${command},${tap}` : command.slice(0, -word!.length) + tap) + mark;
}

/** Takes back the last tap. */
export const untapPad = (text: string): string =>
  text.trim().replace(/(?:\s*T!|[+,~]?(?:[1-4](?:\+[1-4])*|[a-z]+)|.)$/i, '').trim();
