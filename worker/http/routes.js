import { listRuns, listDeletions, deletionSummary } from '../governance/audit.js'
import { outbound } from '../sending/outbound.js'
import { resendAccounts } from '../sending/http.js'
import { DUCK_ADMIN_ROUTES, duckAdminHandler } from '../duck/http.js'
import { issueInboxTicket, openInboxSocket, verifyInboxUpgrade } from '../messages/inbox-push.js'
import { API_AUTH_LEVEL, API_RATE_LIMIT_CLASS } from './policy.js'
import { listTags, listRecipientDomains, attachRecipientTag, detachRecipientTag, renameTag, deleteTag } from '../messages/tags.js'
import { APP_VERSION, APP_RELEASE_TAG } from '../../version.js'
import { jsonResponse } from './response.js'
import { handleAdminMessageBatchDeleteRequest, getAdminMessage, deleteAdminMessage, handleAdminMessageListRequest, handleAdminMessageReadRequest, handleMessagesNextRequest } from '../messages/http.js'
import { handleAnalysisSendersRequest, handleAnalysisSummaryRequest, handleAnalysisTrendRequest } from '../analysis/http.js'
import { handleAdminOpenApiRequest } from './docs.js'
import { handleIssuableDomainsRequest, handleMailboxCreateRequest, handleManagedDomainBatchPolicyRequest, handleManagedDomainPolicyRequest, handleManagedDomainsRequest, handleManagedDomainSyncRequest } from '../domains/http.js'
import { updateCleanupRuleRequest, deleteCleanupRuleRequest, handleCleanupRulePreviewRequest, handleCleanupRuleRunRequest, getCleanupRules, createCleanupRule, handleCleanupRulesRunRequest, handleGovernanceRetentionRunRequest, getGovernanceSettings, updateGovernanceSettingsRequest, handleGovernanceStatusRequest } from '../governance/http.js'

function defineRoute(definition) {
  return Object.freeze(definition)
}

const API_ROUTE_DEFINITIONS = Object.freeze([
  defineRoute({
    path: '/api/admin/governance/deletion-summary',
    operations: {
      GET: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: deletionSummary },
    },
  }),
  defineRoute({
    path: '/api/admin/governance/runs',
    operations: {
      GET: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: listRuns },
    },
  }),
  defineRoute({
    path: '/api/admin/governance/deletions',
    operations: {
      POST: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: listDeletions },
    },
  }),
  defineRoute({
    path: '/api/admin/outbound',
    operations: {
      GET: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: outbound },
      POST: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: outbound },
    },
  }),
  defineRoute({
    path: '/api/admin/resend/accounts',
    operations: {
      GET: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: resendAccounts },
      POST: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: resendAccounts },
      DELETE: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: resendAccounts },
    },
  }),
  ...DUCK_ADMIN_ROUTES.map(([path, action, readOnly]) => defineRoute({
    path: `/api/admin/duck/${path}`,
    operations: { POST: {
      auth: API_AUTH_LEVEL.ADMIN,
      rateLimit: readOnly
        ? API_RATE_LIMIT_CLASS.ADMIN_READ : API_RATE_LIMIT_CLASS.WRITE,
      run: duckAdminHandler(action),
    } },
  })),
  defineRoute({
    path: '/api/version',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.NONE,
        rateLimit: API_RATE_LIMIT_CLASS.NONE,
        run: () => jsonResponse({ ok: true, version: APP_VERSION, release_tag: APP_RELEASE_TAG }),
      },
    },
  }),
  defineRoute({
    path: '/api/messages/next',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleMessagesNextRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/domains',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.READ,
        run: handleIssuableDomainsRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/mailboxes',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleMailboxCreateRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/messages',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: handleAdminMessageListRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/messages/read',
    operations: {
      PUT: {
        auth: API_AUTH_LEVEL.CONSUME,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleAdminMessageReadRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/tags',
    operations: {
      GET: { auth: API_AUTH_LEVEL.READ, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: listTags },
    },
  }),
  defineRoute({
    path: '/api/admin/inbox/push-ticket',
    operations: {
      POST: { auth: API_AUTH_LEVEL.READ, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: issueInboxTicket },
    },
  }),
  defineRoute({
    path: '/api/admin/inbox/push',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        readCredential: verifyInboxUpgrade,
        run: ({ env }) => openInboxSocket(env),
      },
    },
  }),
  defineRoute({
    path: '/api/admin/messages/domains',
    operations: {
      GET: { auth: API_AUTH_LEVEL.READ, rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ, run: listRecipientDomains },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/tags\/(\d+)$/,
    params: (match) => ({ tagId: Number(match[1]) }),
    operations: {
      PUT: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: renameTag },
      DELETE: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: deleteTag },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/messages\/(\d+)\/tags$/,
    params: (match) => ({ id: Number(match[1]) }),
    operations: {
      POST: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: attachRecipientTag },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/messages\/(\d+)\/tags\/(\d+)$/,
    params: (match) => ({ id: Number(match[1]), tagId: Number(match[2]) }),
    operations: {
      DELETE: { auth: API_AUTH_LEVEL.ADMIN, rateLimit: API_RATE_LIMIT_CLASS.WRITE, run: detachRecipientTag },
    },
  }),
  defineRoute({
    path: '/api/admin/messages/delete',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.CONSUME,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleAdminMessageBatchDeleteRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/analysis/summary',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.ANALYSIS,
        run: handleAnalysisSummaryRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/analysis/trend',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.ANALYSIS,
        run: handleAnalysisTrendRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/analysis/senders',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.ANALYSIS,
        run: handleAnalysisSendersRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/domains',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: handleManagedDomainsRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/openapi',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: handleAdminOpenApiRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/domains/sync',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleManagedDomainSyncRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/domains/batch',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleManagedDomainBatchPolicyRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/governance/settings',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: getGovernanceSettings,
      },
      PUT: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: updateGovernanceSettingsRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/governance/status',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: handleGovernanceStatusRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/governance/retention/run',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleGovernanceRetentionRunRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/cleanup-rules',
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: getCleanupRules,
      },
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: createCleanupRule,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/cleanup-rules/preview',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleCleanupRulePreviewRequest,
      },
    },
  }),
  defineRoute({
    path: '/api/admin/cleanup-rules/run',
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleCleanupRulesRunRequest,
      },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/messages\/(\d+)$/,
    params: (match) => ({
      id: parseInt(match[1], 10),
    }),
    operations: {
      GET: {
        auth: API_AUTH_LEVEL.READ,
        rateLimit: API_RATE_LIMIT_CLASS.ADMIN_READ,
        run: getAdminMessage,
      },
      DELETE: {
        auth: API_AUTH_LEVEL.CONSUME,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: deleteAdminMessage,
      },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/domains\/([^/]+)$/,
    params: (match) => ({
      zoneId: match[1],
    }),
    operations: {
      PUT: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleManagedDomainPolicyRequest,
      },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/cleanup-rules\/(\d+)\/run$/,
    params: (match) => ({
      id: parseInt(match[1], 10),
    }),
    operations: {
      POST: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: handleCleanupRuleRunRequest,
      },
    },
  }),
  defineRoute({
    pattern: /^\/api\/admin\/cleanup-rules\/(\d+)$/,
    params: (match) => ({
      id: parseInt(match[1], 10),
    }),
    operations: {
      PUT: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: updateCleanupRuleRequest,
      },
      DELETE: {
        auth: API_AUTH_LEVEL.ADMIN,
        rateLimit: API_RATE_LIMIT_CLASS.WRITE,
        run: deleteCleanupRuleRequest,
      },
    },
  }),
])

const STATIC_ROUTE_MAP = new Map()
const PATTERN_ROUTES = []
for (const route of API_ROUTE_DEFINITIONS) {
  if (typeof route.path === 'string') {
    STATIC_ROUTE_MAP.set(route.path, route)
  } else if (route.pattern instanceof RegExp) {
    PATTERN_ROUTES.push(route)
  }
}

function buildResolvedRoute(route, params, method) {
  const { operations } = route
  const operation = Object.hasOwn(operations, method) ? operations[method] : null
  return {
    operation,
    params,
    allowedMethods: operation ? undefined : Object.keys(operations),
  }
}

export function listApiRouteDefinitions() {
  return API_ROUTE_DEFINITIONS
}

export function resolveApiRoute(path, method) {
  const staticRoute = STATIC_ROUTE_MAP.get(path)
  if (staticRoute) {
    return buildResolvedRoute(staticRoute, {}, method)
  }

  for (const route of PATTERN_ROUTES) {
    const match = path.match(route.pattern)
    if (!match) continue
    const params = typeof route.params === 'function' ? route.params(match) : {}
    return buildResolvedRoute(route, params, method)
  }

  return null
}
