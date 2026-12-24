import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';

const execFileAsync = promisify(execFile);

export const MAX_ARCHIVE_FILES = 2000;
export const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB

export type DetectedFramework = 'static-html' | 'react-vite' | 'javascript-node' | 'unknown';

export interface WorkspaceInspection {
  framework: DetectedFramework;
  serveRoot: string;
  hasPackageJson: boolean;
  hasBuildScript: boolean;
  hasCompiledDist: boolean;
  usesUnbuiltModuleEntry: boolean;
  entryHtmlPath?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

const SOURCE_EXTENSIONS = new Set(['.html', '.htm', '.jsx', '.tsx', '.js', '.ts', '.css']);

export function resolveSafeInside(rootDir: string, relativeEntry: string): string {
  const normalized = relativeEntry.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Unsafe archive entry path: ${relativeEntry}`);
  }
  const segments = normalized.split('/');
  if (segments.some((s) => s === '..')) {
    throw new Error(`Path traversal rejected in archive entry: ${relativeEntry}`);
  }

  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`Entry escapes sandbox root: ${relativeEntry}`);
  }
  return resolvedTarget;
}

export async function extractZipSafely(zipBuffer: Uint8Array, destDir: string): Promise<string[]> {
  const entries = unzipSync(zipBuffer);
  const entryNames = Object.keys(entries);

  if (entryNames.length === 0) {
    throw new Error('Uploaded zip archive is empty.');
  }
  if (entryNames.length > MAX_ARCHIVE_FILES) {
    throw new Error(`Archive exceeds maximum allowed file count (${MAX_ARCHIVE_FILES}).`);
  }

  let totalBytes = 0;
  const writtenFiles: string[] = [];

  for (const name of entryNames) {
    if (name.endsWith('/')) continue; // directory entry
    const normalizedSegments = name.replace(/\\/g, '/').replace(/^\/+/, '').split('/');
    const baseName = normalizedSegments[normalizedSegments.length - 1] ?? '';
    if (
      normalizedSegments.includes('.git') ||
      baseName === '.npmrc' ||
      baseName === '.yarnrc' ||
      baseName === '.yarnrc.yml' ||
      baseName === '.env' ||
      baseName.startsWith('.env.')
    ) {
      continue; // Never materialize repo .git hooks, npmrc, or .env files in sandbox
    }

    const data = entries[name];
    totalBytes += data.byteLength;
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds uncompressed size limit (150 MB).');
    }

    const targetPath = resolveSafeInside(destDir, name);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, data);
    writtenFiles.push(path.relative(destDir, targetPath).replace(/\\/g, '/'));
  }

  return writtenFiles;
}

export async function createIsolatedTempDir(prefix = 'accessable-work-'): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function removeDirSafe(dirPath: string): Promise<void> {
  await fs.rm(dirPath, { recursive: true, force: true });
}

/**
 * Normalizes extracted root when an archive wraps everything in a single top-level folder.
 */
export async function findProjectRoot(extractedDir: string): Promise<string> {
  const entries = await fs.readdir(extractedDir, { withFileTypes: true });
  if (
    entries.length === 1 &&
    entries[0].isDirectory() &&
    entries[0].name !== 'node_modules' &&
    entries[0].name !== '__MACOSX'
  ) {
    return path.join(extractedDir, entries[0].name);
  }
  return extractedDir;
}

export async function inspectExtractedProject(projectRoot: string): Promise<WorkspaceInspection> {
  const pkgPath = path.join(projectRoot, 'package.json');
  let hasPackageJson = false;
  let hasBuildScript = false;
  let framework: DetectedFramework = 'unknown';

  try {
    const rawPkg = await fs.readFile(pkgPath, 'utf8');
    hasPackageJson = true;
    const pkg = JSON.parse(rawPkg) as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    hasBuildScript = Boolean(pkg.scripts?.build);
    const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    if (allDeps.react || allDeps['react-dom']) {
      framework = 'react-vite';
    } else {
      framework = 'javascript-node';
    }
  } catch {
    // No package.json
  }

  const distIndex = path.join(projectRoot, 'dist', 'index.html');
  const buildIndex = path.join(projectRoot, 'build', 'index.html');
  const rootIndex = path.join(projectRoot, 'index.html');

  for (const [candidate, serveRoot] of [
    [distIndex, path.join(projectRoot, 'dist')],
    [buildIndex, path.join(projectRoot, 'build')],
  ] as const) {
    try {
      await fs.access(candidate);
      if (framework === 'unknown') framework = 'static-html';
      return {
        framework,
        serveRoot,
        hasPackageJson,
        hasBuildScript,
        hasCompiledDist: true,
        usesUnbuiltModuleEntry: false,
        entryHtmlPath: candidate,
      };
    } catch {
      // Try next
    }
  }

  try {
    await fs.access(rootIndex);
    const rootHtml = await fs.readFile(rootIndex, 'utf8');
    const usesUnbuiltModuleEntry =
      /<script\b[^>]*\btype\s*=\s*["']module["'][^>]*\bsrc\s*=\s*["'][^"']*\.(tsx?|jsx)\b/i.test(
        rootHtml,
      );
    if (framework === 'unknown' && !usesUnbuiltModuleEntry) {
      framework = 'static-html';
    }
    return {
      framework,
      serveRoot: projectRoot,
      hasPackageJson,
      hasBuildScript,
      hasCompiledDist: false,
      usesUnbuiltModuleEntry,
      entryHtmlPath: rootIndex,
    };
  } catch {
    // No root index.html
  }

  return {
    framework,
    serveRoot: projectRoot,
    hasPackageJson,
    hasBuildScript,
    hasCompiledDist: false,
    usesUnbuiltModuleEntry: false,
  };
}

export function buildSanitizedEnv(sandboxHomeDir?: string): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP']) {
    const val = process.env[key];
    if (val) safe[key] = val;
  }
  if (sandboxHomeDir) {
    safe.HOME = sandboxHomeDir;
    safe.USERPROFILE = sandboxHomeDir;
    safe.npm_config_cache = path.join(sandboxHomeDir, '.npm-cache');
    safe.npm_config_userconfig = path.join(sandboxHomeDir, '.npmrc-empty');
  }
  safe.NODE_ENV = 'production';
  safe.CI = 'true';
  safe.npm_config_ignore_scripts = 'true';
  return safe;
}

export async function runIsolatedBuild(
  projectRoot: string,
  timeoutMs = 60000,
): Promise<{ ok: boolean; output: string }> {
  const inspection = await inspectExtractedProject(projectRoot);
  if (!inspection.hasPackageJson || !inspection.hasBuildScript) {
    // Static HTML/CSS/JS projects require no build compilation step; verify index.html exists.
    if (inspection.entryHtmlPath) {
      return { ok: true, output: 'Static web project validated (no build script required).' };
    }
    return {
      ok: false,
      output: 'No index.html or package.json build script found in project root.',
    };
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let sandboxHome: string | null = null;
  try {
    const nodeModulesPath = path.join(projectRoot, 'node_modules');
    let hasNodeModules = false;
    try {
      await fs.access(nodeModulesPath);
      hasNodeModules = true;
    } catch {
      hasNodeModules = false;
    }

    if (!hasNodeModules) {
      return {
        ok: false,
        output:
          'Repository contains package.json with a build script but no pre-built dist/ or build/ directory; untrusted npm install is disabled in the API sandbox.',
      };
    }

    sandboxHome = await createIsolatedTempDir('accessable-npm-home-');
    const { stdout, stderr } = await execFileAsync(npmCmd, ['run', 'build', '--ignore-scripts'], {
      cwd: projectRoot,
      env: buildSanitizedEnv(sandboxHome),
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { ok: true, output: `${stdout}\n${stderr}`.trim() };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Isolated build failed.';
    return { ok: false, output: message };
  } finally {
    if (sandboxHome) {
      await removeDirSafe(sandboxHome).catch(() => undefined);
    }
  }
}

export async function startEphemeralStaticServer(
  serveRoot: string,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    try {
      const reqPath = (req.url ?? '/').split('?')[0];
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      let filePath = resolveSafeInside(serveRoot, rel);

      try {
        const stat = await fs.stat(filePath);
        if (stat.isDirectory()) {
          filePath = path.join(filePath, 'index.html');
        }
      } catch {
        // SPA fallback to root index.html if present
        filePath = path.join(serveRoot, 'index.html');
      }

      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      res.end(content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral project preview server.');
  }

  return {
    url: `http://127.0.0.1:${addr.port}/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function locateIssueInSource(
  projectRoot: string,
  domSnippet: string,
  selector: string,
): Promise<{ filePath: string; lineNumber: number } | null> {
  const candidateTokens: string[] = [];
  const idMatch = /#([A-Za-z0-9_-]+)/.exec(selector);
  if (idMatch) {
    candidateTokens.push(`id="${idMatch[1]}"`, `id='${idMatch[1]}'`);
  }

  const ariaMatch = /\baria-label\s*=\s*["']([^"']{3,60})["']/i.exec(domSnippet);
  if (ariaMatch?.[1]) candidateTokens.push(ariaMatch[1]);

  const altMatch = /\balt\s*=\s*["']([^"']{3,60})["']/i.exec(domSnippet);
  if (altMatch?.[1]) candidateTokens.push(altMatch[1]);

  const snippetSample = domSnippet.trim().slice(0, 60);
  if (snippetSample.length >= 8) {
    candidateTokens.push(snippetSample);
    // JSX uses className= where compiled DOM uses class=
    if (snippetSample.includes('class=')) {
      candidateTokens.push(snippetSample.replace(/\bclass=/g, 'className=').slice(0, 60));
    }
  }

  // Fallback on src=/href=/name= attributes, selector class names, or compact tag tokens for short DOM snippets (< 8 chars such as <img>)
  const attrValMatch = /\b(?:src|href|name|placeholder|role)\s*=\s*["']([^"']{3,60})["']/i.exec(domSnippet);
  if (attrValMatch?.[1]) candidateTokens.push(attrValMatch[1]);

  const classMatch = /\.([A-Za-z0-9_-]{3,})/.exec(selector);
  if (classMatch?.[1]) candidateTokens.push(classMatch[1]);

  if (candidateTokens.length === 0) {
    const tagMatch = /^<([a-z][a-z0-9-]*)/i.exec(snippetSample) ?? /^([a-z][a-z0-9-]*)/i.exec(selector);
    if (tagMatch?.[1]) {
      candidateTokens.push(`<${tagMatch[1].toLowerCase()}`);
    }
  }

  if (candidateTokens.length === 0) return null;

  async function walk(dir: string): Promise<{ filePath: string; lineNumber: number } | null> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const nested = await walk(fullPath);
        if (nested) return nested;
      } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        const stat = await fs.stat(fullPath);
        if (stat.size > 1_048_576) continue;
        const text = await fs.readFile(fullPath, 'utf8');
        for (const token of candidateTokens) {
          const idx = text.indexOf(token);
          if (idx !== -1) {
            const lineNumber = text.slice(0, idx).split('\n').length;
            return {
              filePath: path.relative(projectRoot, fullPath).replace(/\\/g, '/'),
              lineNumber,
            };
          }
        }
      }
    }
    return null;
  }

  return walk(projectRoot);
}
