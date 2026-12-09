import { parseJsonPayload } from '../http/request-input.js'
import { jsonResponse } from '../http/response.js'
import {
  attachRecipientTagRecord,
  deleteTagRecord,
  detachRecipientTagRecord,
  selectAllTags,
  selectRecipientDomains,
  updateTagName,
} from './tags-store.js'

const reply = (fields = {}) => jsonResponse({ ok: true, ...fields })
const failure = (error, status) => jsonResponse({ ok: false, error }, status)

function recipientTagResponse(record) {
  if (!record) return failure('Recipient not found', 404)
  return reply(record)
}

async function readValidTagName(request, path) {
  const body = await parseJsonPayload(request, path, 'Tag payload')
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  return name.length <= 64 && !/[\x00-\x1f\x7f]/.test(name) ? name : ''
}

export async function listTags({ env }) {
  const tags = await selectAllTags(env)
  return reply({ tags })
}

export async function listRecipientDomains({ env }) {
  const domains = await selectRecipientDomains(env)
  return reply({ domains })
}

export async function attachRecipientTag({ env, request, url, params: { id } }) {
  const name = await readValidTagName(request, url?.pathname || '/api/admin/messages/:id/tags')
  if (!name) return failure('Invalid tag name', 400)
  const record = await attachRecipientTagRecord(env, id, name)
  return recipientTagResponse(record)
}

export async function detachRecipientTag({ env, params: { id, tagId } }) {
  const record = await detachRecipientTagRecord(env, id, tagId)
  return recipientTagResponse(record)
}

export async function renameTag({ env, request, url, params: { tagId } }) {
  const name = await readValidTagName(request, url?.pathname || '/api/admin/tags/:tagId')
  if (!name) return failure('Invalid tag name', 400)
  const outcome = await updateTagName(env, tagId, name)
  if (outcome === 'updated') return reply()
  return outcome === 'conflict'
    ? failure('Tag name already exists', 409)
    : failure('Tag not found', 404)
}

export async function deleteTag({ env, params: { tagId } }) {
  await deleteTagRecord(env, tagId)
  return reply()
}
