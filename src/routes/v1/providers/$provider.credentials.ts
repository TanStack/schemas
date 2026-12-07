import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { getDb } from '#/db/index.ts'
import { jsonError } from '#/server/admin.ts'
import { getProviderCredentials } from '#/server/credentials/serve.ts'
import { cachedJson, catalogCache } from '#/server/http-cache.ts'

export const Route = createFileRoute('/v1/providers/$provider/credentials')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const db = getDb(env, { replica: true })
        const result = await getProviderCredentials(db, params.provider)
        if (!result.ok) {
          return jsonError(
            404,
            'unknown_provider',
            `Unknown provider '${params.provider}'. Valid providers: ${result.ids.join(', ')}.`,
          )
        }
        return cachedJson(request, result.body, catalogCache())
      },
    },
  },
})
