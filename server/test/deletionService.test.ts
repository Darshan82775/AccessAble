import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  deleteAssessmentPermanently,
  deleteProjectPermanently,
  isActiveAssessmentStatus,
  removeStorageObjectsSafely,
} from '../src/lib/deletionService.ts';
import { HttpError } from '../src/middleware/errorHandler.ts';

function createMockSupabase(config: {
  project?: Record<string, unknown> | null;
  assessments?: Array<Record<string, unknown>>;
  reports?: Array<Record<string, unknown>>;
  storageError?: string;
  remainingAssessments?: Array<Record<string, unknown>>;
}) {
  const deletedTables: string[] = [];
  const removedStorageCalls: Array<{ bucket: string; paths: string[] }> = [];

  const db = {
    storage: {
      from(bucket: string) {
        return {
          async remove(paths: string[]) {
            removedStorageCalls.push({ bucket, paths });
            if (config.storageError) {
              return { data: null, error: { message: config.storageError } };
            }
            return { data: paths.map((p) => ({ name: p })), error: null };
          },
        };
      },
    },
    async rpc() {
      return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    },
    from(table: string) {
      let mode: 'select' | 'delete' | 'update' | 'insert' = 'select';
      let isCountOrOrder = false;

      const builder: Record<string, unknown> = {
        select() {
          mode = 'select';
          return builder;
        },
        delete() {
          mode = 'delete';
          return builder;
        },
        update() {
          mode = 'update';
          return builder;
        },
        async insert() {
          return { data: null, error: null };
        },
        eq() {
          return builder;
        },
        in() {
          return builder;
        },
        filter() {
          return builder;
        },
        order() {
          isCountOrOrder = true;
          return builder;
        },
        limit() {
          isCountOrOrder = true;
          return builder;
        },
        async maybeSingle() {
          if (table === 'projects') {
            return { data: config.project ?? null, error: null };
          }
          if (table === 'assessments') {
            return { data: config.assessments?.[0] ?? null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve: (val: unknown) => void) {
          if (mode === 'delete') {
            deletedTables.push(table);
            return resolve({ data: null, error: null });
          }
          if (mode === 'update') {
            return resolve({ data: null, error: null });
          }
          if (table === 'assessments') {
            const rows = isCountOrOrder
              ? config.remainingAssessments ?? []
              : config.assessments ?? [];
            return resolve({ data: rows, error: null });
          }
          if (table === 'reports') {
            return resolve({ data: config.reports ?? [], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };

      return builder;
    },
  };

  return {
    db: db as unknown as SupabaseClient,
    deletedTables,
    removedStorageCalls,
  };
}

describe('deletionService safety boundaries', () => {
  it('identifies active queued/running statuses cleanly', () => {
    assert.equal(isActiveAssessmentStatus('queued'), true);
    assert.equal(isActiveAssessmentStatus('running'), true);
    assert.equal(isActiveAssessmentStatus('completed'), false);
    assert.equal(isActiveAssessmentStatus('failed'), false);
  });

  it('aborts with STORAGE_CLEANUP_FAILED when storage removal fails', async () => {
    const { db } = createMockSupabase({ storageError: 'Bucket unreachable' });

    await assert.rejects(
      () =>
        removeStorageObjectsSafely(db, [
          { bucket: 'project-archives', path: 'u1/archive.zip' },
        ]),
      (err: unknown) =>
        err instanceof HttpError &&
        err.status === 502 &&
        err.code === 'STORAGE_CLEANUP_FAILED',
    );
  });

  it('rejects project deletion if an assessment is currently running', async () => {
    const { db, deletedTables, removedStorageCalls } = createMockSupabase({
      project: { id: 'proj-1', user_id: 'user-1' },
      assessments: [{ id: 'a-1', status: 'running', archive_storage_path: 'u/x.zip' }],
    });

    await assert.rejects(
      () => deleteProjectPermanently({ db, userId: 'user-1', projectId: 'proj-1' }),
      (err: unknown) => err instanceof HttpError && err.status === 409 && err.code === 'CONFLICT',
    );
    assert.equal(deletedTables.length, 0);
    assert.equal(removedStorageCalls.length, 0);
  });

  it('prevents database deletion when storage cleanup fails during project deletion', async () => {
    const { db, deletedTables } = createMockSupabase({
      project: { id: 'proj-1', user_id: 'user-1' },
      assessments: [{ id: 'a-1', status: 'completed', archive_storage_path: 'u/x.zip' }],
      storageError: 'Permission denied',
    });

    await assert.rejects(
      () => deleteProjectPermanently({ db, userId: 'user-1', projectId: 'proj-1' }),
      (err: unknown) => err instanceof HttpError && err.code === 'STORAGE_CLEANUP_FAILED',
    );
    assert.equal(deletedTables.length, 0);
  });

  it('deletes single assessment without deleting parent project and returns remaining latest id', async () => {
    const { db, deletedTables, removedStorageCalls } = createMockSupabase({
      assessments: [
        {
          id: 'a-del',
          project_id: 'proj-1',
          user_id: 'user-1',
          status: 'completed',
          archive_storage_path: 'u/archive.zip',
        },
      ],
      reports: [{ storage_path: 'u/report.pdf' }],
      remainingAssessments: [{ id: 'a-remaining' }],
    });

    const result = await deleteAssessmentPermanently({
      db,
      userId: 'user-1',
      assessmentId: 'a-del',
    });

    assert.equal(result.deletedAssessmentId, 'a-del');
    assert.equal(result.projectId, 'proj-1');
    assert.equal(result.remainingLatestAssessmentId, 'a-remaining');
    assert.equal(result.deletedStorageObjects, 2);
    assert.equal(removedStorageCalls.length, 2);
    assert.ok(deletedTables.includes('assessments'));
    assert.ok(!deletedTables.includes('projects'));
  });
});
