import { expect, it } from 'vitest'

import { getProvider, providerRegistry } from './index.ts'

// Two claimants make a namespace ambiguous, and a provider id always beats a
// namespace of the same name: either would silently drop sameAs links.
// Case folds too (#905): `inclusionAI` and `inclusionai` are one claim.
it('claims each model namespace once and never shadows a provider id', () => {
  const ids = new Set(providerRegistry.map((p) => p.id))
  const claimed = providerRegistry.flatMap((p) => p.modelNamespaces ?? [])
  const folded = claimed.map((namespace) => namespace.toLowerCase())
  expect(claimed).toEqual(
    expect.arrayContaining([
      'google',
      'x-ai',
      'xai',
      'spacexai',
      'klingai',
      'typesafe-ai',
      'z-ai',
      'deepseek-ai',
      'mistralai',
      'black-forest-labs',
      'stabilityai',
      'fal-ai',
      'inclusionAI',
    ]),
  )
  expect(new Set(claimed).size).toBe(claimed.length)
  expect(new Set(folded).size).toBe(folded.length)
  expect(claimed.filter((namespace) => ids.has(namespace))).toEqual([])
  expect(folded.filter((namespace) => ids.has(namespace))).toEqual([])
  expect(getProvider('grok')?.modelNamespaces).toContain('spacexai')
  expect(getProvider('kling')?.modelNamespaces).toEqual(['klingai'])
  expect(getProvider('typesafe')?.modelNamespaces).toEqual(['typesafe-ai'])
  expect(getProvider('zai')?.modelNamespaces).toContain('z-ai')
  expect(getProvider('deepseek')?.modelNamespaces).toEqual(['deepseek-ai'])
  expect(getProvider('mistral')?.modelNamespaces).toEqual(['mistralai'])
  expect(getProvider('bfl')?.modelNamespaces).toEqual(['black-forest-labs'])
  expect(getProvider('stability')?.modelNamespaces).toEqual(['stabilityai'])
  expect(getProvider('fal')?.modelNamespaces).toEqual(['fal-ai'])
  expect(getProvider('ant-ling')?.modelNamespaces).toEqual(['inclusionAI'])
})
