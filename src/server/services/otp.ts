import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { OtpDispatchResult, UserProfile } from '../../shared/types.js';

const APP_NAME = 'Twiggy · Genie';
const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function hashOtp(otp: string, confirmationId: string): string {
  return crypto.createHash('sha256').update(`${confirmationId}:${otp}`).digest('hex');
}

export function buildOtpMessage(params: {
  otp: string;
  restaurantName: string;
  total: number;
  confirmationId: string;
}): { subject: string; body: string } {
  const subject = `${APP_NAME} — Your Order Confirmation OTP`;
  const body = `${APP_NAME}: Your OTP to confirm order #${params.confirmationId} (₹${params.total} from ${params.restaurantName}) is ${params.otp}. Valid for 5 minutes. Never share this code with anyone.`;
  return { subject, body };
}

export function isConfirmationOtpVerified(db: DatabaseSync, userId: string, confirmationId: string): boolean {
  const row = db
    .prepare(
      `SELECT id FROM order_otps
       WHERE user_id = ? AND confirmation_id = ? AND verified_at IS NOT NULL
       LIMIT 1`,
    )
    .get(userId, confirmationId) as { id: string } | undefined;
  return Boolean(row);
}

export async function sendOrderOtp(
  db: DatabaseSync,
  user: UserProfile,
  input: {
    confirmation_id: string;
    channel: 'email' | 'sms';
    destination?: string;
  },
): Promise<{ ok: boolean; data?: OtpDispatchResult; error?: string }> {
  const conf = db
    .prepare(
      `SELECT c.id, c.user_id, c.total, c.expires_at, c.used_at, r.name as restaurant_name
       FROM order_confirmations c
       JOIN restaurants r ON r.id = c.restaurant_id
       WHERE c.id = ? AND c.user_id = ?`,
    )
    .get(input.confirmation_id, user.id) as
    | {
        id: string;
        user_id: string;
        total: number;
        expires_at: string;
        used_at: string | null;
        restaurant_name: string;
      }
    | undefined;

  if (!conf) {
    return { ok: false, error: 'Order preview not found for your account. Click Preview order first.' };
  }
  if (conf.used_at) {
    return { ok: false, error: 'This order preview has already been used.' };
  }
  if (new Date(conf.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: 'Order preview expired. Generate a fresh preview first.' };
  }

  const destination = (
    input.destination?.trim() ||
    (input.channel === 'sms' ? user.phone ?? '' : user.email)
  ).trim();

  if (!destination) {
    return {
      ok: false,
      error:
        input.channel === 'sms'
          ? 'Please enter a mobile number (e.g. +91 9876543210) to receive the SMS OTP.'
          : 'Please enter an email address to receive the OTP.',
    };
  }

  if (input.channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (input.channel === 'sms' && destination.replace(/\D/g, '').length < 10) {
    return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashOtp(otp, conf.id);
  const { subject, body } = buildOtpMessage({
    otp,
    restaurantName: conf.restaurant_name,
    total: conf.total,
    confirmationId: conf.id,
  });

  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  const otpId = `OTP_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

  // Invalidate any prior unverified OTPs for the same confirmation
  db.prepare(`DELETE FROM order_otps WHERE user_id = ? AND confirmation_id = ? AND verified_at IS NULL`).run(
    user.id,
    conf.id,
  );

  db.prepare(`
    INSERT INTO order_otps (id, user_id, confirmation_id, channel, destination, otp_hash, subject, message_body, expires_at, verified_at, attempts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)
  `).run(
    otpId,
    user.id,
    conf.id,
    input.channel,
    destination,
    otpHash,
    subject,
    body,
    expiresAt.toISOString(),
    now.toISOString(),
  );

  // Optional real delivery providers (configured via env)
  let deliveryMode: OtpDispatchResult['delivery_mode'] = 'in_app_preview';
  if (input.channel === 'email' && process.env.RESEND_API_KEY) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM_EMAIL || `${APP_NAME} <onboarding@resend.dev>`,
          to: [destination],
          subject,
          text: body,
        }),
      });
      if (resp.ok) deliveryMode = 'resend_email';
    } catch {
      // Fallback transparently to in-app preview mode
    }
  } else if (input.channel === 'sms' && process.env.SMS_WEBHOOK_URL) {
    try {
      const resp = await fetch(process.env.SMS_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: destination, title: subject, message: body }),
      });
      if (resp.ok) deliveryMode = 'webhook_sms';
    } catch {
      // Fallback transparently to in-app preview mode
    }
  }

  return {
    ok: true,
    data: {
      ok: true,
      otp_id: otpId,
      channel: input.channel,
      destination,
      subject,
      message_body: body,
      expires_at: expiresAt.toISOString(),
      delivery_mode: deliveryMode,
      ...(deliveryMode === 'in_app_preview' ? { dev_preview_code: otp } : {}),
    },
  };
}

export function verifyOrderOtp(
  db: DatabaseSync,
  user: UserProfile,
  input: { confirmation_id: string; otp: string },
): { ok: boolean; error?: string; verified_at?: string } {
  const code = input.otp.trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: 'OTP must be a 6-digit code.' };
  }

  const row = db
    .prepare(
      `SELECT id, otp_hash, expires_at, verified_at, attempts
       FROM order_otps
       WHERE user_id = ? AND confirmation_id = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(user.id, input.confirmation_id) as
    | { id: string; otp_hash: string; expires_at: string; verified_at: string | null; attempts: number }
    | undefined;

  if (!row) {
    return { ok: false, error: 'No OTP found for this preview. Send an OTP first.' };
  }
  if (row.verified_at) {
    return { ok: true, verified_at: row.verified_at };
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: 'OTP expired. Request a new code.' };
  }
  if (row.attempts >= MAX_OTP_ATTEMPTS) {
    return { ok: false, error: 'Too many wrong attempts. Request a new OTP.' };
  }

  const expected = Buffer.from(row.otp_hash, 'hex');
  const candidate = Buffer.from(hashOtp(code, input.confirmation_id), 'hex');
  const matches = expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate);

  if (!matches) {
    db.prepare('UPDATE order_otps SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    const left = Math.max(0, MAX_OTP_ATTEMPTS - (row.attempts + 1));
    return { ok: false, error: `Incorrect OTP. ${left} attempt(s) remaining.` };
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE order_otps SET verified_at = ? WHERE id = ?').run(now, row.id);
  return { ok: true, verified_at: now };
}
