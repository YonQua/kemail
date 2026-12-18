import { listSent } from './list.js'
import { validBodyHtml, validMessageId } from './format.js'
import { jsonResponse } from '../http/response.js'
import { createCredentialCodec } from '../shared/credential-codec.js'
import { createResend, ResendError } from './providers/resend.js'

const fail = (code, status = 400) => jsonResponse({ ok: false, error: code, code }, status)
const conflict = () => fail('MESSAGE_CHANGED', 409)
const address = /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const fields = `id,sender,recipient,subject,
  CASE WHEN status='sending' AND provider_id IS NULL AND unixepoch(updated_at)<unixepoch()-120
    THEN 'unknown' ELSE status END AS status,failure,updated_at,provider_id`

async function read(db, params) {
  const id = params.get('id')
  if (params.has('id')) {
    if (params.size !== 1 || !validMessageId(id)) return fail('INVALID_INPUT')
    const message = await db.prepare(`SELECT ${fields},body,html_body,reply_id FROM outbound_messages WHERE id=?`).bind(id).first()
    return message ? jsonResponse({ ok: true, message }) : fail('NOT_FOUND', 404)
  }
  return listSent(db, params, fields)
}

function validContent({ sender, recipient, subject, body, html_body, reply_id }) {
  return [sender, recipient, subject].every(v => typeof v === 'string' && v.length <= 500 && !/[\r\n\0]/.test(v)) &&
      typeof body === 'string' && body.length <= 100000 && validBodyHtml(html_body) &&
      (reply_id == null || (typeof reply_id === 'string' && /^<[^<>\s]{1,500}>$/.test(reply_id)))
}

async function provider(env, account) {
  const codec = await createCredentialCodec(env.RESEND_ENCRYPTION_KEY)
  const key = await codec.decode(JSON.parse(account.credential), account.account_id, 'resend')
  return createResend(key)
}

async function send(env, message) {
  if (!validContent(message)) return fail('INVALID_INPUT')
  const db = env.DB
  const { id, sender, recipient, subject, body, reply_id, html_body } = message
  if (!address.test(sender) || !address.test(recipient) || !subject.trim() || !body.trim()) return fail('INVALID_MESSAGE')
  const domain = sender.split('@')[1].toLowerCase()
  const account = await db.prepare(`SELECT a.id AS account_id,a.credential,a.revision FROM resend_sendable b
    JOIN resend_accounts a ON a.id=b.account_id
    WHERE b.domain=?`).bind(domain).first()
  if (!account) return fail('SENDER_UNAVAILABLE', 409)
  const client = await provider(env, account)
  // Recheck the binding atomically with the claim. Only its winner may call Resend.
  const binding = `EXISTS (SELECT 1 FROM resend_accounts a JOIN resend_sendable b ON b.account_id=a.id
    WHERE a.id=? AND a.revision=? AND b.domain=?)`
  const now = new Date().toISOString()
  const guard = [account.account_id, account.revision, domain]
  const claimed = await db.prepare(`INSERT INTO outbound_messages
      (id,sender,recipient,subject,body,html_body,reply_id,status,account_id,updated_at)
      SELECT ?,?,?,?,?,?,?,'sending',?,? WHERE ${binding} ON CONFLICT(id) DO NOTHING`)
    .bind(id, sender, recipient, subject, body, html_body || null, reply_id ?? null, account.account_id, now, ...guard)
    .run()
  if (!claimed.meta.changes) return conflict()
  let providerId = null
  let failure = null
  let status = 'accepted'
  try {
    const result = await client.send({
      from: sender, to: recipient, subject, text: body, html: html_body || undefined,
      inReplyTo: reply_id ?? undefined, references: reply_id ?? undefined,
    }, 'kemail/' + id)
    providerId = result.id
  } catch (error) {
    failure = error instanceof ResendError ? error.code : 'RESULT_UNKNOWN'
    status = ['RESULT_UNKNOWN', 'IDEMPOTENCY_CONFLICT'].includes(failure) ? 'unknown' : 'failed'
  }
  try {
    await db.prepare('UPDATE outbound_messages SET status=?,provider_id=?,failure=?,updated_at=? WHERE id=?')
      .bind(status, providerId, failure, new Date().toISOString(), id).run()
  } catch {
    return fail('RESULT_UNKNOWN', 503)
  }
  return jsonResponse({ ok: true, status, failure })
}

async function checkStatus(env, id) {
  const row = await env.DB.prepare(`SELECT m.status,m.account_id,m.provider_id,a.credential FROM outbound_messages m
    JOIN resend_accounts a ON m.account_id=a.id WHERE m.id=? AND m.provider_id IS NOT NULL`).bind(id).first()
  if (!row) return fail('SENDER_UNAVAILABLE', 409)
  const { status } = await (await provider(env, row)).getStatus(row.provider_id)
  if (!/^[a-z_]+$/.test(status)) return fail('UPSTREAM_ERROR', 502)
  const updated = await env.DB.prepare('UPDATE outbound_messages SET status=? WHERE id=? AND status=?')
    .bind(status,id,row.status).run()
  const current = updated.meta.changes ? status : (await env.DB.prepare('SELECT status FROM outbound_messages WHERE id=?').bind(id).first()).status
  return jsonResponse({ ok: true, status: current })
}

export async function outbound({ request, env }) {
  try {
    if (request.method === 'GET') return await read(env.DB, new URL(request.url).searchParams)
    const input = await request.json().catch(() => null)
    const { id } = input ?? {}
    if (!validMessageId(id)) return fail('INVALID_INPUT')
    if (input.action === 'status') return await checkStatus(env, id)
    if (input.action === 'deliver') return await send(env, input)
    return fail('INVALID_INPUT')
  } catch (error) {
    if (/no such table|no such column: html_body|no column named html_body/.test(error.message)) return fail('MIGRATION_REQUIRED', 503)
    if (error instanceof ResendError) return fail(error.code, 502)
    return fail('PERSISTENCE_FAILED', 500)
  }
}
