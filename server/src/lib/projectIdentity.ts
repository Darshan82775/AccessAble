import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Produces a canonical comparison key for URL projects without collapsing
 * distinct paths or query parameters.
 *
 * Examples:
 * - "HTTPS://Example.COM" and "https://example.com/" -> "https://example.com"
 * - "https://www.w3.org/WAI/demos/bad/" and "https://www.w3.org/WAI/demos/bad" -> "https://www.w3.org/wai/demos/bad" (Wait: path case is preserved! Only scheme + host lowercased.)
 * - "https://www.w3.org/WAI/demos/bad/before/home.html" remains distinct from ".../bad"
 */
export function canonicalizeProjectUrl(rawUrl: string): {
  normalizedUrl: string;
  canonicalKey: string;
} {
  const parsed = new URL(rawUrl.trim());
  parsed.hash = '';
  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  const port =
    (protocol === 'http:' && parsed.port === '80') ||
    (protocol === 'https:' && parsed.port === '443')
      ? ''
      : parsed.port;

  const origin = `${protocol}//${hostname}${port ? `:${port}` : ''}`;
  const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '';
  const canonicalKey = `${origin}${normalizedPath}${parsed.search}`;

  // Preserve trailing slash for root or directory-style URL if supplied, while standardizing origin
  const normalizedUrl = `${origin}${parsed.pathname || '/'}${parsed.search}`;
  return { normalizedUrl, canonicalKey };
}

export async function findOrCreateUrlProject(params: {
  db: SupabaseClient;
  userId: string;
  projectName: string;
  targetUrl: string;
  explicitProjectId?: string;
}): Promise<{ id: string; name: string; reused: boolean }> {
  const { db, userId, projectName, targetUrl, explicitProjectId } = params;
  const { normalizedUrl, canonicalKey } = canonicalizeProjectUrl(targetUrl);

  if (explicitProjectId) {
    const { data: existing } = await db
      .from('projects')
      .select('id, name')
      .eq('id', explicitProjectId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existing) {
      await db
        .from('projects')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      return { id: existing.id as string, name: existing.name as string, reused: true };
    }
  }

  const { data: userProjects, error } = await db
    .from('projects')
    .select('id, name, target_url, created_at')
    .eq('user_id', userId)
    .eq('source_type', 'url')
    .order('created_at', { ascending: true });

  if (error) {
    throw new Error(`Failed to query existing projects: ${error.message}`);
  }

  const match = (userProjects ?? []).find((row) => {
    if (!row.target_url) return false;
    try {
      return canonicalizeProjectUrl(row.target_url as string).canonicalKey === canonicalKey;
    } catch {
      return false;
    }
  });

  if (match) {
    await db
      .from('projects')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', match.id);
    return { id: match.id as string, name: match.name as string, reused: true };
  }

  const { data: created, error: createErr } = await db
    .from('projects')
    .insert({
      user_id: userId,
      name: projectName,
      source_type: 'url',
      target_url: normalizedUrl,
    })
    .select('id, name')
    .single();

  if (createErr || !created) {
    throw new Error(createErr?.message ?? 'Failed to create project.');
  }

  return { id: created.id as string, name: created.name as string, reused: false };
}

export async function findOrCreateArchiveProject(params: {
  db: SupabaseClient;
  userId: string;
  projectName: string;
  explicitProjectId?: string;
}): Promise<{ id: string; name: string; reused: boolean }> {
  const { db, userId, projectName, explicitProjectId } = params;

  if (explicitProjectId) {
    const { data: existing } = await db
      .from('projects')
      .select('id, name')
      .eq('id', explicitProjectId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existing) {
      await db
        .from('projects')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      return { id: existing.id as string, name: existing.name as string, reused: true };
    }
  }

  const normalizedName = projectName.trim().toLowerCase();
  const { data: existingArchives } = await db
    .from('projects')
    .select('id, name, created_at')
    .eq('user_id', userId)
    .eq('source_type', 'archive')
    .order('created_at', { ascending: true });

  const match = (existingArchives ?? []).find(
    (row) => (row.name as string).trim().toLowerCase() === normalizedName,
  );

  if (match) {
    await db
      .from('projects')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', match.id);
    return { id: match.id as string, name: match.name as string, reused: true };
  }

  const { data: created, error } = await db
    .from('projects')
    .insert({
      user_id: userId,
      name: projectName.trim(),
      source_type: 'archive',
    })
    .select('id, name')
    .single();

  if (error || !created) {
    throw new Error(error?.message ?? 'Failed to create archive project.');
  }

  return { id: created.id as string, name: created.name as string, reused: false };
}

export async function findOrCreateGitHubProject(params: {
  db: SupabaseClient;
  userId: string;
  projectName: string;
  repositorySlug: string;
  defaultBranch: string;
  installationId: string;
  explicitProjectId?: string;
}): Promise<{ id: string; name: string; reused: boolean }> {
  const {
    db,
    userId,
    projectName,
    repositorySlug,
    defaultBranch,
    installationId,
    explicitProjectId,
  } = params;
  const normalizedSlug = repositorySlug.trim().toLowerCase();

  if (explicitProjectId) {
    const { data: existing } = await db
      .from('projects')
      .select('id, name')
      .eq('id', explicitProjectId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existing) {
      await db
        .from('projects')
        .update({
          github_installation_id: installationId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id);
      return { id: existing.id as string, name: existing.name as string, reused: true };
    }
  }

  const { data: existingRepos, error: queryErr } = await db
    .from('projects')
    .select('id, name, repository_slug, created_at')
    .eq('user_id', userId)
    .eq('source_type', 'github')
    .order('created_at', { ascending: true });

  if (queryErr) {
    throw new Error(`Failed to query existing GitHub projects: ${queryErr.message}`);
  }

  const match = (existingRepos ?? []).find(
    (row) => (row.repository_slug as string | null)?.trim().toLowerCase() === normalizedSlug,
  );

  if (match) {
    await db
      .from('projects')
      .update({
        github_installation_id: installationId,
        default_branch: defaultBranch,
        updated_at: new Date().toISOString(),
      })
      .eq('id', match.id);
    return { id: match.id as string, name: match.name as string, reused: true };
  }

  const { data: created, error } = await db
    .from('projects')
    .insert({
      user_id: userId,
      name: projectName.trim(),
      source_type: 'github',
      repository_slug: repositorySlug.trim(),
      default_branch: defaultBranch,
      github_installation_id: installationId,
    })
    .select('id, name')
    .single();

  if (error || !created) {
    throw new Error(error?.message ?? 'Failed to create GitHub project.');
  }

  return { id: created.id as string, name: created.name as string, reused: false };
}
