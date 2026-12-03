import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorPayload, ApiResponse } from '@/types/api';

export type ResourceStatus = 'loading' | 'ready' | 'empty' | 'not_configured' | 'error';

export interface BackendResourceState<T> {
  status: ResourceStatus;
  data: T | null;
  error: ApiErrorPayload | null;
  reload: () => Promise<void>;
}

export function isArrayEmpty<T>(items: T[]): boolean {
  return items.length === 0;
}

export function useBackendResource<T>(
  fetcher: () => Promise<ApiResponse<T>>,
  isEmpty?: (data: T) => boolean,
): BackendResourceState<T> {
  const [status, setStatus] = useState<ResourceStatus>('loading');
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiErrorPayload | null>(null);

  const isEmptyRef = useRef(isEmpty);
  isEmptyRef.current = isEmpty;

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setStatus('loading');
    setError(null);

    const response = await fetcher();
    if (!mountedRef.current || reqId !== requestIdRef.current) {
      return;
    }

    if (!response.ok) {
      setData(null);
      setError(response.error ?? null);
      if (response.error?.code === 'BACKEND_NOT_CONFIGURED') {
        setStatus('not_configured');
      } else {
        setStatus('error');
      }
      return;
    }

    const value = response.data as T;
    if (
      value === null ||
      value === undefined ||
      (isEmptyRef.current && isEmptyRef.current(value))
    ) {
      setData(value);
      setStatus('empty');
      return;
    }

    setData(value);
    setStatus('ready');
  }, [fetcher]);

  useEffect(() => {
    void load();
  }, [load]);

  return { status, data, error, reload: load };
}
