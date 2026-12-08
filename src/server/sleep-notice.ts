import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { logFailure } from './failure-log.ts';

export function createSleepNotice({
  pool,
  ownerId,
  refresh,
}: {
  pool: Pool;
  ownerId: string;
  refresh(): void;
}) {
  async function pending() {
    try {
      const { rows } = await pool.query<{ due: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM schedules WHERE owner_id=$1 AND enabled AND next_run_at IS NOT NULL AND default_key IS DISTINCT FROM 'first-brief')
           AND NOT COALESCE((SELECT sleep_notice_seen FROM preferences WHERE owner_id=$1),false) AS due`,
        [ownerId],
      );
      return rows[0]?.due === true;
    } catch (error) {
      logFailure('sleep_notice_check_failed', error);
      return false;
    }
  }

  function registerRoutes(app: FastifyInstance) {
    app.post('/api/sleep-notice', async () => {
      await pool.query(
        `INSERT INTO preferences(owner_id,sleep_notice_seen) VALUES($1,true)
         ON CONFLICT(owner_id) DO UPDATE SET sleep_notice_seen=true`,
        [ownerId],
      );
      refresh();
      return { ok: true };
    });
  }

  return { pending, registerRoutes };
}
