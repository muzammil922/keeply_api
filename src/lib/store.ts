import { FREE_LIMITS, PLUS_DAYS, PLUS_LIMITS } from "./limits";
import { ensureSchema, query } from "./db";

export type PlanId = "free" | "plus";

function today() {
  return new Date().toISOString().slice(0, 10);
}

function monthKey() {
  return new Date().toISOString().slice(0, 7);
}

function plusUntilFromNow() {
  return new Date(Date.now() + PLUS_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

function limitsFor(plan: PlanId) {
  return plan === "plus" ? PLUS_LIMITS : FREE_LIMITS;
}

export async function getPlan(deviceId: string): Promise<PlanId> {
  await ensureSchema();
  const result = await query<{ plan: string; plus_until: Date | string | null }>(
    "SELECT plan, plus_until FROM keeply_plans WHERE id = $1 LIMIT 1",
    [deviceId],
  );
  const plan = result.rows[0]?.plan;
  const until = result.rows[0]?.plus_until ? new Date(String(result.rows[0].plus_until)).getTime() : 0;
  if (plan === "plus" && (!until || until > Date.now())) return "plus";
  if (plan === "plus" && until && until <= Date.now()) await setPlan(deviceId, "free");
  return "free";
}

export async function getPlusUntil(deviceId: string) {
  await ensureSchema();
  const result = await query<{ plus_until: Date | string | null }>("SELECT plus_until FROM keeply_plans WHERE id = $1 LIMIT 1", [deviceId]);
  return result.rows[0]?.plus_until ? new Date(String(result.rows[0].plus_until)).toISOString() : null;
}

export async function setPlan(deviceId: string, plan: PlanId) {
  await ensureSchema();
  const plusUntil = plan === "plus" ? plusUntilFromNow() : null;
  await query(
    `INSERT INTO keeply_plans (id, plan, plus_until, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE SET plan = $2, plus_until = $3, updated_at = NOW()`,
    [deviceId, plan, plusUntil],
  );
  await query("UPDATE keeply_accounts SET plan = $2, plus_until = $3, updated_at = NOW() WHERE id = $1", [deviceId, plan, plusUntil]);
}

async function readUsage(deviceId: string, plan: PlanId) {
  const day = today();
  const askPeriod = plan === "plus" ? monthKey() : day;
  const describe = await query<{ used: number }>(
    "SELECT used FROM keeply_usage WHERE user_id = $1 AND kind = 'describe' AND period = $2 LIMIT 1",
    [deviceId, day],
  );
  const ask = await query<{ used: number }>(
    "SELECT used FROM keeply_usage WHERE user_id = $1 AND kind = 'ask' AND period = $2 LIMIT 1",
    [deviceId, askPeriod],
  );
  return {
    describeUsed: Number(describe.rows[0]?.used ?? 0),
    askUsed: Number(ask.rows[0]?.used ?? 0),
    day,
    askPeriod,
  };
}

export async function getQuota(deviceId: string) {
  const plan = await getPlan(deviceId);
  const usage = await readUsage(deviceId, plan);
  const limits = limitsFor(plan);
  const reset = new Date();
  if (plan === "plus") {
    reset.setUTCMonth(reset.getUTCMonth() + 1, 1);
    reset.setUTCHours(0, 0, 0, 0);
  } else {
    reset.setUTCHours(24, 0, 0, 0);
  }
  return {
    plan,
    adsEnabled: plan !== "plus",
    describeUsed: usage.describeUsed,
    describeLimit: limits.describe,
    askUsed: usage.askUsed,
    askLimit: limits.ask,
    noteLimit: plan === "plus" ? 100 : 10,
    resetAt: reset.toISOString(),
    planEndsAt: plan === "plus" ? await getPlusUntil(deviceId) : null,
    askPeriod: plan === "plus" ? "month" : "day",
  };
}

export async function consumeQuota(deviceId: string, kind: "describe" | "ask") {
  const quota = await getQuota(deviceId);
  const used = kind === "describe" ? quota.describeUsed : quota.askUsed;
  const limit = kind === "describe" ? quota.describeLimit : quota.askLimit;
  if (used >= limit) {
    return { ok: false as const, quota };
  }

  const day = today();
  const askPeriod = quota.plan === "plus" ? monthKey() : day;
  const period = kind === "ask" ? askPeriod : day;
  await ensureSchema();
  await query(
    `INSERT INTO keeply_usage (user_id, kind, period, used, updated_at)
     VALUES ($1, $2, $3, 1, NOW())
     ON CONFLICT (user_id, kind, period)
     DO UPDATE SET used = keeply_usage.used + 1, updated_at = NOW()`,
    [deviceId, kind, period],
  );

  return { ok: true as const, quota: await getQuota(deviceId) };
}
