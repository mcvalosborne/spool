import { query } from "./db";
import { randomId } from "./ids";

/**
 * What AI requests made with the owner's key used, and what they cost. Claude prices are known
 * (per million tokens, Anthropic API list prices); other providers' prices vary, so only their
 * token counts are recorded and capped.
 */

export const CLAUDE_PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  // Models a refusal fallback can land on.
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 2, output: 10 },
};

export interface Usage {
  /** The model that actually answered (a fallback can differ from the one asked for). */
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** A callback the provider call fills in with the request's usage. */
export type Meter = (u: Usage) => void;

export function costOf(u: Usage): number | null {
  const p = CLAUDE_PRICES[u.model];
  if (!p) return null;
  return (u.inputTokens * p.input + u.outputTokens * p.output) / 1_000_000;
}

/** Typical tokens for one hour of speech: ~9,000 words plus line times in, moments and reasoning out. */
export const HOUR_TOKENS = { input: 20_000, output: 5_000 };

/** Estimated dollars to tag one hour of video on a Claude model, or null for unknown prices. */
export function estimatePerHour(model: string): number | null {
  return costOf({ model, inputTokens: HOUR_TOKENS.input, outputTokens: HOUR_TOKENS.output });
}

export async function recordRun(run: {
  kind: "tag" | "themes" | "test";
  videoId?: string | null;
  videoSec?: number;
  provider: string;
  usage: Usage;
}): Promise<number | null> {
  const cost = costOf(run.usage);
  await query(
    `insert into ai_runs (id, kind, video_id, video_sec, provider, model, input_tokens, output_tokens, cost_usd)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      randomId(16),
      run.kind,
      run.videoId ?? null,
      run.videoSec ?? 0,
      run.provider,
      run.usage.model,
      Math.round(run.usage.inputTokens),
      Math.round(run.usage.outputTokens),
      cost,
    ],
  );
  return cost;
}

export interface UsageSummary {
  /** Calendar month so far (UTC). */
  monthRuns: number;
  monthTokens: number;
  monthCost: number;
  /** Runs this month whose cost is unknown (non-Claude providers). */
  monthUnpriced: number;
  /** Measured dollars per hour of video from all tagging runs with a known cost, or null. */
  perHour: number | null;
  /** Hours of video those measurements cover. */
  hoursMeasured: number;
  lastRun: { model: string; inputTokens: number; outputTokens: number; cost: number | null; at: string } | null;
}

/** Usage this month, and the measured rate per hour of video (for `model` when given). */
export async function usageSummary(model?: string): Promise<UsageSummary> {
  const month = await query<{ runs: number; tokens: number; cost: number; unpriced: number }>(
    `select count(*)::int as runs,
            coalesce(sum(input_tokens + output_tokens), 0)::float8 as tokens,
            coalesce(sum(cost_usd), 0)::float8 as cost,
            count(*) filter (where cost_usd is null)::int as unpriced
       from ai_runs where created_at >= date_trunc('month', now())`,
  );
  const rate = await query<{ cost: number; sec: number }>(
    `select coalesce(sum(cost_usd), 0)::float8 as cost, coalesce(sum(video_sec), 0)::float8 as sec
       from ai_runs where kind = 'tag' and cost_usd is not null and video_sec > 0
        and ($1::text is null or model = $1::text)`,
    [model ?? null],
  );
  const last = await query<Record<string, unknown>>(`select * from ai_runs order by created_at desc limit 1`);
  const m = month[0]!;
  const r = rate[0]!;
  const hours = Number(r.sec) / 3600;
  const l = last[0];
  return {
    monthRuns: Number(m.runs),
    monthTokens: Number(m.tokens),
    monthCost: Number(m.cost),
    monthUnpriced: Number(m.unpriced),
    // Short videos carry fixed overhead; wait for 10 minutes of video before quoting a rate.
    perHour: hours >= 1 / 6 ? Number(r.cost) / hours : null,
    hoursMeasured: hours,
    lastRun: l
      ? {
          model: String(l.model),
          inputTokens: Number(l.input_tokens),
          outputTokens: Number(l.output_tokens),
          cost: l.cost_usd == null ? null : Number(l.cost_usd),
          at: new Date(l.created_at as string).toISOString(),
        }
      : null,
  };
}

/** Spend and tokens so far this month, for the cap. */
export async function monthSpend(): Promise<{ cost: number; tokens: number }> {
  const s = await usageSummary();
  return { cost: s.monthCost, tokens: s.monthTokens };
}
