'use strict';
// TOTP two-factor authentication (RFC 6238, SHA-1, 6 digits, 30s) for customers.
const crypto = require('crypto');
const db = require('./db');
const S = require('./secure');
const { HttpError } = S;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;
const PENDING_TTL = 5 * 60 * 1000;

function base32(buf) {
  let bits = 0; let val = 0; let out = '';
  for (const b of buf) {
    val = ((val << 8) | b) & 0xffff; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function unbase32(str) {
  let bits = 0; let val = 0; const out = [];
  for (const ch of str) {
    val = ((val << 5) | B32.indexOf(ch)) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
/** Returns the matching time step (±1 window, never an already used one) or null. */
function matchStep(secret, code, lastStep) {
  const now = Math.floor(Date.now() / 1000 / STEP);
  for (const s of [now - 1, now, now + 1]) if (s > (lastStep || 0) && S.safeEq(totp(secret, s), code)) return s;
  return null;
}

const row = (id) => db.get('SELECT * FROM customers WHERE id = ?', id);
const enabled = (id) => !!(row(id) || {}).totp_enabled;
const clean = (code) => String(code || '').replace(/[\s-]/g, '').toLowerCase().slice(0, 40);
const badCode = () => new HttpError(403, 'invalid_code', 'That code is not correct.');
const guard = (id) => S.rateGuard('2fa', id, 6, 5 * 60 * 1000);

/** Checks an authenticator code or a one-time recovery code, and consumes it. */
function consume(id, input) {
  guard(id);
  const c = row(id); const code = clean(input);
  if (!c || !c.totp_enabled) throw badCode();
  if (/^\d{6}$/.test(code)) {
    const step = matchStep(S.decrypt(c.totp_secret), code, c.totp_last_step);
    if (step === null) throw badCode();
    db.run('UPDATE customers SET totp_last_step = ? WHERE id = ?', step, id);
  } else {
    const list = JSON.parse(c.totp_recovery || '[]'); const i = list.indexOf(S.sha256(code));
    if (i < 0) throw badCode();
    list.splice(i, 1);
    db.run('UPDATE customers SET totp_recovery = ? WHERE id = ?', JSON.stringify(list), id);
  }
  S.rateReset('2fa', id);
}

function setup(customer) {
  if (customer.totp_enabled) throw new HttpError(409, '2fa_enabled', '2FA is already enabled.');
  const secret = base32(crypto.randomBytes(20));
  db.run('UPDATE customers SET totp_secret = ? WHERE id = ?', S.encrypt(secret), customer.id);
  // keep the label short so the URI fits in the built-in QR encoder
  const issuer = encodeURIComponent((S.getSetting('store_name') || 'Store').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 24) || 'Store');
  const account = encodeURIComponent((customer.mc_username || customer.discord_username || 'account').slice(0, 24));
  return { secret, uri: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}` };
}

function enable(id, input) {
  guard(id);
  const c = row(id);
  if (c.totp_enabled) throw new HttpError(409, '2fa_enabled', '2FA is already enabled.');
  if (!c.totp_secret) throw new HttpError(409, '2fa_not_started', 'Start the 2FA setup first.');
  const step = matchStep(S.decrypt(c.totp_secret), clean(input), 0);
  if (step === null) throw badCode();
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex'));
  db.run('UPDATE customers SET totp_enabled = 1, totp_last_step = ?, totp_recovery = ? WHERE id = ?', step, JSON.stringify(codes.map(S.sha256)), id);
  S.rateReset('2fa', id);
  return codes.map((x) => x.slice(0, 5) + '-' + x.slice(5));
}

function disable(id, input) {
  consume(id, input);
  db.run('UPDATE customers SET totp_enabled = 0, totp_secret = NULL, totp_recovery = NULL, totp_last_step = 0 WHERE id = ?', id);
}

/** Use after a Discord / Minecraft login: full session, or a "waiting for 2FA code" session. */
function signIn(req, res, customerId) {
  const need = enabled(customerId);
  const session = S.rotateSession(req, res, 'customer', need ? null : customerId);
  if (need) db.run('UPDATE sessions SET pending_user_id = ?, pending_until = ? WHERE id = ?', customerId, Date.now() + PENDING_TTL, session.id);
  return { session, need };
}
const pendingUser = (session) => (session && session.pending_user_id && session.pending_until > Date.now() ? session.pending_user_id : null);

module.exports = { totp, unbase32, base32, enabled, setup, enable, disable, consume, signIn, pendingUser };
