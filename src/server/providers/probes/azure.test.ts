import { describe, expect, it } from 'vitest'

import {
  azureDeploymentMap,
  azureDeploymentsUrl,
  azureOrigin,
  parseDeploymentMap,
  readAzureDeployments,
} from './azure.ts'
import { chatProbeUrl } from './chat-completions.ts'
import { chatProbeFor } from './index.ts'

const azure = chatProbeFor('azure')!

function asUrl(url: RequestInfo | URL): string {
  if (typeof url === 'string') return url
  if (url instanceof URL) return url.href
  return url.url
}

describe('azure probe url', () => {
  it('builds the v1 chat route from the resource endpoint', () => {
    expect(
      chatProbeUrl(azure, {
        AZURE_OPENAI_ENDPOINT: 'https://contoso.openai.azure.com/',
      }),
    ).toEqual({
      url: 'https://contoso.openai.azure.com/openai/v1/chat/completions',
    })
    expect(
      chatProbeUrl(azure, {
        AZURE_OPENAI_ENDPOINT: 'https://contoso.openai.azure.com/openai/v1',
      }),
    ).toEqual({
      url: 'https://contoso.openai.azure.com/openai/v1/chat/completions',
    })
  })

  it('skips a missing or non-https endpoint', () => {
    expect(chatProbeUrl(azure, {})).toEqual({
      skip: 'AZURE_OPENAI_ENDPOINT is not set',
    })
    expect(
      chatProbeUrl(azure, {
        AZURE_OPENAI_ENDPOINT: 'http://contoso.openai.azure.com',
      }),
    ).toEqual({ skip: 'AZURE_OPENAI_ENDPOINT must be https' })
  })
})

describe('azure deployment map', () => {
  it('reads deployment=rawId and refuses a bare name', () => {
    expect(
      parseDeploymentMap(' my-deploy = gpt-4o-mini , other=gpt-4o '),
    ).toEqual({
      deployments: new Map([
        ['gpt-4o-mini', 'my-deploy'],
        ['gpt-4o', 'other'],
      ]),
    })
    expect(parseDeploymentMap('gpt-4o-mini')).toEqual({
      error: 'a deployment pair must be deployment=rawId, not "gpt-4o-mini"',
    })
  })

  it('uses a stated model field and ignores an id with no model', () => {
    expect(
      readAzureDeployments(
        JSON.stringify({
          data: [
            { id: 'my-deploy', model: 'gpt-4o-mini' },
            { id: 'gpt-4o', object: 'deployment' },
          ],
        }),
      ),
    ).toEqual({
      deployments: new Map([['gpt-4o-mini', 'my-deploy']]),
      unstated: 1,
    })
    expect(readAzureDeployments('{"data":[{"id":"only-a-name"}]}')).toEqual({
      deployments: new Map(),
      unstated: 1,
    })
    expect(readAzureDeployments('not json')).toBeNull()
  })

  it('prefers the env map and does not call the list', async () => {
    const fetched: Array<string> = []
    const mapped = await azureDeploymentMap(
      'https://contoso.openai.azure.com',
      'key',
      { AZURE_OPENAI_DEPLOYMENTS: 'my-deploy=gpt-4o-mini' },
      'AZURE_OPENAI_DEPLOYMENTS',
      (url) => {
        fetched.push(asUrl(url))
        return Promise.resolve(new Response(''))
      },
    )
    expect(fetched).toEqual([])
    expect(mapped).toEqual({
      deployments: new Map([['gpt-4o-mini', 'my-deploy']]),
      source: 'env',
    })
  })

  it('maps the data-plane list and skips a list that states no model', async () => {
    const listed = await azureDeploymentMap(
      'https://contoso.openai.azure.com',
      'key',
      {},
      'AZURE_OPENAI_DEPLOYMENTS',
      () =>
        Promise.resolve(
          Response.json({ data: [{ id: 'my-deploy', model: 'gpt-4o-mini' }] }),
        ),
    )
    expect(listed).toMatchObject({
      source: 'list',
      deployments: new Map([['gpt-4o-mini', 'my-deploy']]),
    })
    expect(azureDeploymentsUrl('https://contoso.openai.azure.com')).toBe(
      'https://contoso.openai.azure.com/openai/deployments?api-version=2024-10-21',
    )
    const unnamed = await azureDeploymentMap(
      'https://contoso.openai.azure.com',
      'key',
      {},
      undefined,
      () => Promise.resolve(Response.json({ data: [{ id: 'gpt-4o-mini' }] })),
    )
    expect(unnamed).toEqual({ skip: 'deployments list states no model id' })
  })

  it('sends api-key and reports a 401', async () => {
    const headers: Array<string> = []
    const mapped = await azureDeploymentMap(
      'https://contoso.openai.azure.com',
      'key',
      {},
      undefined,
      (_url, init) => {
        const header = new Headers(init?.headers)
        headers.push(header.get('api-key') ?? header.get('authorization') ?? '')
        return Promise.resolve(new Response('no', { status: 401 }))
      },
    )
    expect(headers).toEqual(['key'])
    expect(mapped).toEqual({
      failed: {
        status: 401,
        url: 'https://contoso.openai.azure.com/openai/deployments?api-version=2024-10-21',
        message: 'deployments list: 401',
      },
    })
  })
})

describe('azureOrigin', () => {
  it('keeps only an https origin', () => {
    expect(azureOrigin('https://contoso.openai.azure.com/openai/v1')).toEqual({
      origin: 'https://contoso.openai.azure.com',
    })
    expect(azureOrigin('not a url')).toEqual({ error: 'is not a URL' })
  })
})
