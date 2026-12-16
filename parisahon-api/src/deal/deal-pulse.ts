import { CLOSING_STAGE_KINDS } from '../deal_stage/stage-kind';

/**
 * The pulse of a deal (TA-1), as the leaders' CRMs show it on a card: is there a next step (an open
 * task), and is the deal «застряла» — nothing happened in it for the days of its stage (Pipedrive's
 * «rotting»): deal_stage.stuck_days, DEAL_STUCK_DAYS of .env when the stage says nothing (7), 0 — never.
 * Used by the deals list and board (DealService.withPulse), the «Застрявшие» filter and the analytics.
 */
/** «Застряла» after this many days without anything happening in the deal, unless its stage says otherwise. */
export function defaultStuckDays(): number {
  const days = Number(process.env.DEAL_STUCK_DAYS ?? 7);
  return Number.isFinite(days) && days >= 0 ? Math.floor(days) : 7;
}

/**
 * SQL: the days after which the open deal `d` (alias) of the stage `s` is «застряла»: NULL for a closed
 * deal or a closing stage, 0 — never.
 */
export function stuckAfterSql(d: string, s: string): string {
  const closing = CLOSING_STAGE_KINDS.map((k) => `'${k}'`).join(', ');
  return `CASE WHEN ${d}.closed_at IS NOT NULL OR COALESCE(${s}.kind, '') IN (${closing}) THEN NULL
               ELSE COALESCE(${s}.stuck_days, ${defaultStuckDays()}) END`;
}

/** SQL: the last thing that happened in the deal `d`: its newest history entry, or its creation. */
export function lastActivitySql(d: string): string {
  return `COALESCE((SELECT MAX(le.created_at) FROM event le WHERE le.deal_id = ${d}.id), ${d}.created_at)`;
}

