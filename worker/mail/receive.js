import { notifyInbox } from '../messages/inbox-push.js'
import { resolveOriginalMailAddresses } from './forwarding.js'
import { invalidateAnalysisMemoryCache } from '../analysis/cache.js'
import {
  MAX_PARSE_EMAIL_BYTES,
  MAX_RAW_EMAIL_BYTES,
  MAX_STORED_SOURCE_BYTES,
  RAW_EMAIL_PARSE_SKIPPED_NOTICE,
  RAW_EMAIL_SOURCE_SKIPPED_NOTICE,
  RAW_EMAIL_TOO_LARGE_NOTICE,
} from '../shared/constants.js'
import { insertMessage } from '../messages/store.js'
import {
  buildStoredMessageForPartialParse,
  normalizeIncomingEmail,
} from './content.js'
import { incrementReceivedMetrics } from '../analysis/store.js'
import { decodeRawEmailBytes, readRawEmailBytes } from './parser.js'
import { appendReadableNotice, normalizeAddress } from '../shared/text.js'
import { logError } from '../shared/logging.js'

export async function receiveMail(message, env, ctx) {
  const recipient = normalizeAddress(message.to)
  const fallbackSender = message.from || 'Unknown'
  const fallbackSubject = (message.headers && message.headers.get('subject')) || 'No Subject'

  if (!recipient) {
    logError('Email worker rejected', 'Missing recipient address', {
      fallbackSender,
      fallbackSubject,
    })
    return
  }

  try {
    const rawEmail = await readRawEmailBytes(
      message.raw,
      MAX_RAW_EMAIL_BYTES,
      Math.max(MAX_PARSE_EMAIL_BYTES, MAX_STORED_SOURCE_BYTES)
    )
    const receivedAt = new Date().toISOString()
    let storedMessage = null

    if (rawEmail.truncated) {
      storedMessage = buildStoredMessageForPartialParse({
        recipient,
        sender: fallbackSender,
        subject: fallbackSubject,
        receivedAt,
        textBody: RAW_EMAIL_TOO_LARGE_NOTICE,
        sourceTruncated: true,
        parseStatus: 'too_large',
      })
    } else {
      const canParseBody = rawEmail.byteLength <= MAX_PARSE_EMAIL_BYTES
      const canStoreSource = rawEmail.byteLength <= MAX_STORED_SOURCE_BYTES

      if (canParseBody) {
        const rawSource = decodeRawEmailBytes(rawEmail.bytes)
        const normalized = await normalizeIncomingEmail(rawSource, fallbackSender, fallbackSubject)
        storedMessage = {
          recipient,
          ...normalized,
          raw_source: canStoreSource ? normalized.raw_source : '',
          source_available: canStoreSource ? 1 : 0,
          source_truncated: canStoreSource ? 0 : 1,
          parse_status: canStoreSource ? 'parsed' : 'parsed_source_truncated',
          received_at: receivedAt,
        }
      } else {
        const readableNotice = canStoreSource
          ? RAW_EMAIL_PARSE_SKIPPED_NOTICE
          : appendReadableNotice(RAW_EMAIL_PARSE_SKIPPED_NOTICE, RAW_EMAIL_SOURCE_SKIPPED_NOTICE)
        storedMessage = buildStoredMessageForPartialParse({
          recipient,
          sender: fallbackSender,
          subject: fallbackSubject,
          receivedAt,
          rawSource: canStoreSource ? decodeRawEmailBytes(rawEmail.bytes) : '',
          textBody: readableNotice,
          sourceAvailable: canStoreSource,
          sourceTruncated: !canStoreSource,
          parseStatus: canStoreSource ? 'parse_skipped' : 'parse_skipped_source_truncated',
        })
      }
    }

    await insertMessage(env, {
      ...storedMessage,
      ...resolveOriginalMailAddresses(message.headers, storedMessage.sender),
    })
    if (env.INBOX_PUSH) {
      const notification = notifyInbox(env).catch(error => logError('Inbox push failed', error))
      if (ctx?.waitUntil) ctx.waitUntil(notification)
      else await notification
    }
    await incrementReceivedMetrics(env, {
      receivedAt,
      sender: storedMessage.sender,
    })
    invalidateAnalysisMemoryCache()
  } catch (err) {
    logError('Email worker error', err, { recipient, fallbackSender, fallbackSubject })
  }
}
