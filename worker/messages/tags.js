import { RECIPIENT_TAG_IDS } from './query.js'
import { jsonResponse } from '../http/response.js'

const reply = (fields = {}) => jsonResponse({ ok: true, ...fields })
const failure = (error, status) => jsonResponse({ ok: false, error }, status)
const recipient = '(SELECT recipient_key FROM emails WHERE id = ? AND recipient_domain IS NOT NULL)'
const recipientTags = `SELECT recipient_key,
  ${RECIPIENT_TAG_IDS}
  FROM emails WHERE id = ? AND recipient_domain IS NOT NULL`

function recipientTagResponse(result) {
  const row = result.results[0]
  if (!row) return failure('Recipient not found', 404)
  return reply({ recipient_key: row.recipient_key, tag_ids: JSON.parse(row.tag_ids) })
}

export async function listTags({ env }) {
  const { results } = await env.DB.prepare(
    'SELECT id, name, COUNT(recipient_key) AS recipient_count FROM tags LEFT JOIN recipient_tags ON tag_id = id GROUP BY id ORDER BY name'
  ).all()
  return reply({ tags: results })
}

export async function listRecipientDomains({ env }) {
  const { results } = await env.DB.prepare(
    'SELECT DISTINCT recipient_domain AS domain FROM emails WHERE recipient_domain IS NOT NULL ORDER BY recipient_domain'
  ).all()
  return reply({ domains: results.map(({ domain }) => domain) })
}

async function readName(request) {
  const body = await request.json().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  return name.length <= 64 && !/[\x00-\x1f\x7f]/.test(name) ? name : ''
}

export async function attachRecipientTag({ env, request, params: { id } }) {
  const name = await readName(request)
  if (!name) return failure('Invalid tag name', 400)
  const [, , result] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO tags(name) SELECT ? WHERE ${recipient} IS NOT NULL ON CONFLICT(name) DO NOTHING`).bind(name, id),
    env.DB.prepare(`INSERT INTO recipient_tags SELECT ${recipient}, id FROM tags WHERE name = ? AND ${recipient} IS NOT NULL ON CONFLICT DO NOTHING`).bind(id, name, id),
    env.DB.prepare(recipientTags).bind(id),
  ])
  return recipientTagResponse(result)
}

export async function detachRecipientTag({ env, params: { id, tagId } }) {
  const [, result] = await env.DB.batch([
    env.DB.prepare(`DELETE FROM recipient_tags WHERE recipient_key = ${recipient} AND tag_id = ?`).bind(id, tagId),
    env.DB.prepare(recipientTags).bind(id),
  ])
  return recipientTagResponse(result)
}

export async function renameTag({ env, request, params: { tagId } }) {
  const name = await readName(request)
  if (!name) return failure('Invalid tag name', 400)
  const result = await env.DB.prepare('UPDATE OR IGNORE tags SET name = ? WHERE id = ?').bind(name, tagId).run()
  if (result.meta.changes) return reply()
  const exists = await env.DB.prepare('SELECT id FROM tags WHERE id = ?').bind(tagId).first()
  return exists ? failure('Tag name already exists', 409) : failure('Tag not found', 404)
}

export async function deleteTag({ env, params: { tagId } }) {
  await env.DB.prepare('DELETE FROM tags WHERE id = ?').bind(tagId).run()
  return reply()
}
