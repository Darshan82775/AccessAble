import type { NextFunction, Request, Response } from 'express';
import { isSupabaseConfigured } from '../config/env.ts';
import { getSupabaseServiceClient } from '../lib/supabase.ts';

export interface AuthenticatedRequest extends Request {
  userId?: string;
  userEmail?: string;
  accessToken?: string;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!isSupabaseConfigured()) {
    res.status(503).json({
      code: 'BACKEND_NOT_CONFIGURED',
      message: 'Supabase authentication and database credentials are not configured on the server.',
      details: 'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) in server/.env.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message: 'Authentication required. Provide a valid Supabase Bearer token.',
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const client = getSupabaseServiceClient();
  if (!client) {
    res.status(503).json({
      code: 'BACKEND_NOT_CONFIGURED',
      message: 'Supabase client unavailable.',
    });
    return;
  }

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message: 'Invalid or expired authentication session.',
    });
    return;
  }

  const isEmailUser =
    data.user.app_metadata?.provider === 'email' ||
    (Array.isArray(data.user.app_metadata?.providers) &&
      data.user.app_metadata.providers.includes('email'));
  if (isEmailUser && !data.user.email_confirmed_at && !data.user.confirmed_at) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message: 'Email verification is required before accessing protected workspace resources.',
    });
    return;
  }

  req.userId = data.user.id;
  req.userEmail = data.user.email;
  req.accessToken = token;
  next();
}
