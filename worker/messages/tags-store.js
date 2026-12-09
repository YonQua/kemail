import { RECIPIENT_TAG_IDS } from './query.js'

const RECIPIENT_SUBQUERY =
  '(SELECT recipient_key FROM emails WHERE id = ? AND recipient_domain IS NOT NULL)'

const SELECT_RECIPIENT_TAGS_SQL = `SELECT recipient_key,
  ${RECIPIENT_TAG_IDS}
  FROM emails WHERE id = ? AND recipient_domain IS NOT NULL`

function parseRecipientTagRow(result) {
  const row = result?.results?.[0]
  if (!row) return null
  return {
    recipient_key: row.recipient_key,
    tag_ids: JSON.parse(row.tag_ids),
  }
}

export async function selectAllTags(env) {
  const { results } = await env.DB.prepare(
    'SELECT id, name, COUNT(recipient_key) AS recipient_count FROM tags LEFT JOIN recipient_tags ON tag_id = id GROUP BY id ORDER BY name'
  ).all()
  return results || []
}

export async function selectRecipientDomains(env) {
  const { results } = await env.DB.prepare(
    'SELECT DISTINCT recipient_domain AS domain FROM emails WHERE recipient_domain IS NOT NULL ORDER BY recipient_domain'
  ).all()
  return (results || []).map(({ domain }) => domain)
}

export async function attachRecipientTagRecord(env, mailId, name) {
  const [, , result] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tags(name) SELECT ? WHERE ${RECIPIENT_SUBQUERY} IS NOT NULL ON CONFLICT(name) DO NOTHING`
    ).bind(name, mailId),
    env.DB.prepare(
      `INSERT INTO recipient_tags SELECT ${RECIPIENT_SUBQUERY}, id FROM tags WHERE name = ? AND ${RECIPIENT_SUBQUERY} IS NOT NULL ON CONFLICT DO NOTHING`
    ).bind(mailId, name, mailId),
    env.DB.prepare(SELECT_RECIPIENT_TAGS_SQL).bind(mailId),
  ])
  return parseRecipientTagRow(result)
}

export async function detachRecipientTagRecord(env, mailId, tagId) {
  const [, result] = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM recipient_tags WHERE recipient_key = ${RECIPIENT_SUBQUERY} AND tag_id = ?`
    ).bind(mailId, tagId),
    env.DB.prepare(SELECT_RECIPIENT_TAGS_SQL).bind(mailId),
  ])
  return parseRecipientTagRow(result)
}

export async function updateTagName(env, tagId, name) {
  const result = await env.DB.prepare('UPDATE OR IGNORE tags SET name = ? WHERE id = ?')
    .bind(name, tagId)
    .run()
  if (result?.meta?.changes) return 'updated'
  const exists = await env.DB.prepare('SELECT id FROM tags WHERE id = ?').bind(tagId).first()
  return exists ? 'conflict' : 'not_found'
}

export async function deleteTagRecord(env, tagId) {
  await env.DB.prepare('DELETE FROM tags WHERE id = ?').bind(tagId).run()
}
