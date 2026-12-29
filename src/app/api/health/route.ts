import { json } from "@/lib/http";
import { db, ensureSchema } from "@/lib/db";

export async function GET() {
  let database = false;
  try {
    if (db()) {
      await ensureSchema();
      database = true;
    }
  } catch {
    database = false;
  }
  return json({
    ok: true,
    service: "keeply-api",
    ai: Boolean(process.env.AI_API_KEY),
    database,
    billing: process.env.STRIPE_SECRET_KEY ? "stripe" : process.env.DEMO_BILLING === "true" ? "demo" : "off",
  });
}
