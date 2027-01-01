import { describe, expect, it } from 'vitest'
import { homepageRequestSchema, homepageUrlSchema } from './homepage'

describe('personal homepage', () => {
  it('normalizes public HTTPS homepages and preserves their path', () => {
    expect(homepageUrlSchema.parse(' https://EXAMPLE.github.io ')).toBe(
      'https://example.github.io/'
    )
    expect(homepageUrlSchema.parse('https://example.org/work/')).toBe('https://example.org/work/')
  })

  it.each([
    'http://example.org',
    'javascript:alert(1)',
    'file:///tmp/site',
    'https://name:secret@example.org',
    'https://@example.org',
    'https://localhost',
    'https://host.localhost',
    'https://host.local',
    'https://127.0.0.1',
    'https://192.168.10.1',
    'https://[::1]/',
    'https://2130706433',
    'https://example.org:443',
    'https://example.org:8080/',
    'https://example.org/?token=secret',
    'https://example.org/#fragment',
    'https://-invalid.org/',
    'https://bad%test/'
  ])('rejects %s', (url) => {
    expect(homepageUrlSchema.safeParse(url).success).toBe(false)
  })

  it('accepts URL changes only via set and requires bounded geometry for a specific viewer', () => {
    const id = crypto.randomUUID()
    const url = 'https://example.github.io/'
    const bounds = { x: 16, y: 60, width: 920, height: 600 }
    const accepts = (request: unknown): boolean => homepageRequestSchema.safeParse(request).success
    expect(accepts({ action: 'get' })).toBe(true)
    expect(accepts({ action: 'set', url })).toBe(true)
    expect(accepts({ action: 'set', url: null })).toBe(true)
    expect(accepts({ action: 'open', id, bounds, url })).toBe(false)
    expect(accepts({ action: 'open', id, bounds })).toBe(true)
    expect(accepts({ action: 'focus', id })).toBe(true)
    expect(accepts({ action: 'close', id: 'stale' })).toBe(false)
    expect(accepts({ action: 'resize', id, bounds: { ...bounds, x: -1 } })).toBe(false)
    expect(accepts({ action: 'resize', id, bounds: { ...bounds, width: 0 } })).toBe(false)
  })
})
