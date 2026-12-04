import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');

if (
  process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD === '1' ||
  process.env.PLAYWRIGHT_SKIP_POSTINSTALL === '1'
) {
  process.exit(0);
}

const browsersPath =
  process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() ||
  path.join(serverRoot, '.playwright-browsers');

process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;

const env = {
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: browsersPath,
};

// Skip download when Playwright's Chromium binary already exists in browsersPath
try {
  const pwModule = await import('playwright');
  const chromium = pwModule.default?.chromium ?? pwModule.chromium;
  if (chromium) {
    const expectedPath = chromium.executablePath();
    if (expectedPath && fs.existsSync(expectedPath)) {
      process.exit(0);
    }
  }
} catch {
  // Proceed to install if Playwright executable check fails before setup
}

const cliPath = path.join(serverRoot, 'node_modules', 'playwright', 'cli.js');
if (!fs.existsSync(cliPath)) {
  console.warn('[playwright] Playwright CLI not found yet; skipping browser install.');
  process.exit(0);
}

console.log(`[playwright] Installing Chromium into ${browsersPath}...`);
execFileSync(process.execPath, [cliPath, 'install', 'chromium'], {
  cwd: serverRoot,
  env,
  stdio: 'inherit',
});
