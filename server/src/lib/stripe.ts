import crypto from 'node:crypto';

/**
 * Stripe webhook signature check without pulling in the SDK.
 * Matches Stripe's `t=<timestamp>,v1=<signature>` scheme.
 */
export interface StripeEvent {
  id: string;
  type: string;
  userId: string | null;
  subscriptionId: string | null;
  currentPeriodEnd: string | null;
}

export function constructEvent(rawBody: string, header: string, secret: string): StripeEvent {
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const [key, value] = part.split('=');
      return [key?.trim() ?? '', value?.trim() ?? ''];
    })
  );

  const timestamp = parts['t'];
  const provided = parts['v1'];
  if (!timestamp || !provided) throw new Error('Missing Stripe signature headers.');

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Stripe signature did not match.');
  }

  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (Number.isFinite(age) && age > 300) throw new Error('Stripe event is too old.');

  const parsed = JSON.parse(rawBody) as {
    id?: string;
    type?: string;
    data?: {
      object?: {
        metadata?: { userId?: string };
        subscription?: string;
        id?: string;
        current_period_end?: number;
      };
    };
  };

  const object = parsed.data?.object;
  return {
    id: parsed.id ?? '',
    type: parsed.type ?? '',
    userId: object?.metadata?.userId ?? null,
    subscriptionId: object?.subscription ?? object?.id ?? null,
    currentPeriodEnd: object?.current_period_end
      ? new Date(object.current_period_end * 1000).toISOString()
      : null
  };
}
