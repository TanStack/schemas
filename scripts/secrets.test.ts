import { describe, expect, it } from 'vitest'

import {
  envRecord,
  formatEnvFile,
  namedValues,
  parseEnvFile,
  parseEnvFlag,
} from './secrets.ts'

describe('envRecord', () => {
  it('drops empty values and lets a secret win over a variable', () => {
    expect(
      envRecord(
        [
          { name: 'ADMIN_KEY', value: 'secret' },
          { name: 'POSTHOG_PROJECT_KEY', value: 'from-secret' },
          { name: 'EMPTY', value: '' },
        ],
        [
          { name: 'POSTHOG_PROJECT_KEY', value: 'from-variable' },
          { name: 'BETTER_AUTH_URL', value: 'http://localhost:3100' },
          { name: 'BLANK', value: '' },
        ],
      ),
    ).toEqual({
      ADMIN_KEY: 'secret',
      POSTHOG_PROJECT_KEY: 'from-secret',
      BETTER_AUTH_URL: 'http://localhost:3100',
    })
  })
})

describe('namedValues', () => {
  it('returns rows when the array is well formed, including an empty value', () => {
    expect(
      namedValues(
        { secrets: [{ name: 'ADMIN_KEY', value: '' }] },
        'secrets',
        'development',
      ),
    ).toEqual([{ name: 'ADMIN_KEY', value: '' }])
  })

  it('throws when the array is missing, naming the environment', () => {
    expect(() => namedValues({}, 'variables', 'preview')).toThrow(
      'Source preview response has no variables array',
    )
  })

  it('throws when a row is malformed, naming the environment', () => {
    expect(() =>
      namedValues(
        { secrets: [{ name: 'ADMIN_KEY' }] },
        'secrets',
        'development',
      ),
    ).toThrow('Source development secrets row is malformed')
    expect(() =>
      namedValues({ secrets: ['ADMIN_KEY'] }, 'secrets', 'development'),
    ).toThrow('Source development secrets row is malformed')
  })
})

describe('parseEnvFlag', () => {
  it('falls back when --env is absent or valueless', () => {
    expect(parseEnvFlag([], 'development')).toBe('development')
    expect(parseEnvFlag(['--write'], 'development')).toBe('development')
    expect(parseEnvFlag(['--env'], 'development')).toBe('development')
  })

  it('reads the value after --env', () => {
    expect(parseEnvFlag(['--env', 'preview', '--write'], 'development')).toBe(
      'preview',
    )
  })
})

describe('env file codec', () => {
  it('round-trips plain, quoted, and escaped values', () => {
    const secrets = {
      PLAIN: 'sk-abc',
      SPACES: 'hello world',
      QUOTES: `say "hi"`,
      DOLLAR: 'pre$fix',
    }
    const text = formatEnvFile(secrets, ['header'])
    expect(text.startsWith('# header\n\n')).toBe(true)
    expect(parseEnvFile(text)).toEqual(secrets)
  })

  it('skips comments and unknown lines', () => {
    expect(parseEnvFile('# comment\nFOO=1\n\nnot-a-key\nBAR=2\n')).toEqual({
      FOO: '1',
      BAR: '2',
    })
  })
})
