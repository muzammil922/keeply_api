import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { setPlan } from "@/lib/store";

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !webhookSecret) {
    return NextResponse.json({ error: "Webhook is not configured." }, { status: 400 });
  }
  const stripe = new Stripe(secret);
  const raw = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature." }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, webhookSecret);
  } catch {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const deviceId = session.metadata?.deviceId || session.client_reference_id;
    if (deviceId) await setPlan(deviceId, "plus");
  }

  if (event.type === "customer.subscription.deleted") {
    const subscription = event.data.object as Stripe.Subscription;
    const deviceId = subscription.metadata?.deviceId;
    if (deviceId) await setPlan(deviceId, "free");
  }

  return NextResponse.json({ received: true });
}
