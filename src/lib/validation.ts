export interface ValidationResult {
  valid: boolean;
  error?: string;
}

const ALLOWED_ARCHIVE_EXTENSIONS = ['.zip', '.tar.gz', '.tgz'];
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MB

export function validateAssessmentUrl(rawUrl: string): ValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter a target website URL (including https://).' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'URL must be valid and include a protocol (e.g. https://example.com).' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http:// and https:// URLs are supported.' };
  }

  if (!parsed.hostname || parsed.hostname.length < 3) {
    return { valid: false, error: 'Enter a complete hostname.' };
  }

  return { valid: true };
}

export function validateArchiveFile(file: File | null): ValidationResult {
  if (!file) {
    return { valid: false, error: 'Select a project archive (.zip, .tar.gz, or .tgz).' };
  }

  const lowerName = file.name.toLowerCase();
  const hasAllowedExtension = ALLOWED_ARCHIVE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasAllowedExtension) {
    return {
      valid: false,
      error: `Unsupported file type. Allowed archives: ${ALLOWED_ARCHIVE_EXTENSIONS.join(', ')}.`,
    };
  }

  if (file.size === 0) {
    return { valid: false, error: 'Selected archive is empty (0 bytes).' };
  }

  if (file.size > MAX_ARCHIVE_BYTES) {
    return { valid: false, error: 'Archive exceeds the 50 MB upload limit.' };
  }

  return { valid: true };
}

export function validateGitHubRepoSlug(slug: string): ValidationResult {
  const trimmed = slug.trim();
  if (!trimmed) {
    return { valid: false, error: 'Specify a repository in owner/repository format.' };
  }

  const pattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
  if (!pattern.test(trimmed)) {
    return {
      valid: false,
      error: 'Repository slug must match owner/repository (e.g. acme-org/web-app).',
    };
  }

  return { valid: true };
}
