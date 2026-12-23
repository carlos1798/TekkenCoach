import { useState } from 'react';
import type { CharacterGuide } from '../../shared/types';
import { assetUrl } from '../lib/assets';

const ART_FOLDERS = { portrait: 'fighters', render: 'renders', bust: 'busts' } as const;

/**
 * Official Tekken 8 character art:
 * - `portrait` (default): in-game character select portrait (`/fighters/<id>.webp`)
 * - `render`: transparent full-body official Tekken 8 render (`/renders/<id>.webp`)
 * - `bust`: waist-up cut of that render (`/busts/<id>.webp`). Every head sits at the same place and
 *   size in the frame, so one CSS rule fits all 43 fighters.
 */
export function FighterArt({ fighter, alt = '', variant = 'portrait' }: {
  fighter: Pick<CharacterGuide, 'id' | 'portraitUrl'>;
  alt?: string;
  variant?: keyof typeof ART_FOLDERS;
}) {
  const [failedKey, setFailedKey] = useState('');
  const key = `${variant}:${fighter.id}`;
  const failed = failedKey === key;
  const primary = `/${ART_FOLDERS[variant]}/${fighter.id}.webp`;
  const fallback = fighter.portraitUrl ?? `/fighters/${fighter.id}.webp`;
  return (
    <img
      className="fighter-art"
      src={assetUrl(failed ? fallback : primary)}
      alt={alt}
      draggable={false}
      data-variant={failed ? 'portrait' : variant}
      onError={() => {
        if (!failed) setFailedKey(key);
      }}
    />
  );
}

/** Short, arcade-style name: "devil jin", "jack 8". */
export const rosterName = (id: string) => id.replaceAll('-', ' ');
