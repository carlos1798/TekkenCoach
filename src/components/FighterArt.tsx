import { useState } from 'react';
import type { CharacterGuide } from '../../shared/types';
import { assetUrl } from '../lib/assets';

/** Matching key art for every fighter, with the square portrait as a backup. */
export function FighterArt({ fighter, alt = '' }: {
  fighter: Pick<CharacterGuide, 'id' | 'portraitUrl'>;
  alt?: string;
}) {
  const [failedId, setFailedId] = useState('');
  const failed = failedId === fighter.id;
  return (
    <img
      className="fighter-art"
      src={assetUrl(failed ? fighter.portraitUrl ?? `/fighters/${fighter.id}.webp` : `/banners/${fighter.id}.webp`)}
      alt={alt}
      draggable={false}
      data-portrait={failed || undefined}
      onError={() => setFailedId(fighter.id)}
    />
  );
}

/** Short, arcade-style name: "devil jin", "jack 8". */
export const rosterName = (id: string) => id.replaceAll('-', ' ');
