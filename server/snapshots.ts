import fs from 'node:fs';
import path from 'node:path';

export const MAX_SNAPSHOTS = 40;

/** Deletes the oldest captures and uploads, except those still waiting in the replay queue. */
export function pruneSnapshots(dir: string, inUse: string[] = [], keep = MAX_SNAPSHOTS) {
  const used = new Set(inUse.map(file => path.basename(file)));
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return;
  }
  // The name carries the creation time, and other files in the folder are not ours to delete.
  const taken = files.flatMap(name => {
    const time = /^(?:capture|upload)-(\d+)\.png$/.exec(name)?.[1];
    return time ? [{ name, time: Number(time) }] : [];
  }).sort((a, b) => b.time - a.time);
  for (const { name } of taken.slice(keep)) {
    if (used.has(name)) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch {
      // Still open in another program: the next capture tries again
    }
  }
}
