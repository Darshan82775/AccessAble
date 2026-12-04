import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT_DIR = path.resolve(currentDir, '../..');
export const LOCAL_PLAYWRIGHT_BROWSERS_DIR = path.join(SERVER_ROOT_DIR, '.playwright-browsers');

if (!process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() && fs.existsSync(LOCAL_PLAYWRIGHT_BROWSERS_DIR)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = LOCAL_PLAYWRIGHT_BROWSERS_DIR;
}
