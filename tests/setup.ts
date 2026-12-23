import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Fake combos must never reach the player's real progress in .cache.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tekkencoach-tests-'));
process.env.TEKKENCOACH_DATA_DIR = dataDir;
afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));
