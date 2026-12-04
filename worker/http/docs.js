import adminOpenapi from '../../.generated/admin-openapi.json' with { type: 'json' }
import { jsonResponse } from './response.js'

export function handleAdminOpenApiRequest() {
  return jsonResponse(adminOpenapi)
}
