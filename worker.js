import { handleFetch } from './worker/http/entry.js'
import { receiveMail } from './worker/mail/receive.js'
import { runScheduled } from './worker/governance/scheduled.js'

export { InboxPush } from './worker/messages/inbox-push.js'

export default {
  fetch: handleFetch,
  email: receiveMail,
  scheduled: runScheduled,
}
