import { expect, it } from 'vitest'

import { probeIsStale } from './types.ts'

it('counts a probed fact as stale only after 90 days', () => {
  expect(probeIsStale('2026-10-23', new Date('2027-01-21T00:00:00.000Z'))).toBe(
    false,
  )
  expect(probeIsStale('2026-10-23', new Date('2027-01-22T00:00:00.000Z'))).toBe(
    true,
  )
})
