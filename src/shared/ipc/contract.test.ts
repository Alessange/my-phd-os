import { describe, expect, it } from 'vitest'
import { channelNames, channels, isChannelName } from './contract'
import { ENTITY_NAMES, EVENT_NAMES, isEntityName, isEventName } from './events'

describe('IPC contract', () => {
  it('registers every channel under its own name', () => {
    for (const [key, definition] of Object.entries(channels)) {
      expect(definition.name).toBe(key)
      expect(/^[a-z][A-Za-z]*:[a-z][A-Za-z]*$/.test(key)).toBe(true)
      expect(typeof definition.request.safeParse).toBe('function')
    }
  })

  it('covers every feature domain', () => {
    const domains = new Set(channelNames.map((name) => name.split(':')[0]))
    expect([...domains].sort()).toEqual(
      [
        'app',
        'calendar',
        'conferences',
        'data',
        'focus',
        'habits',
        'milestones',
        'money',
        'personalDeadlines',
        'reminders',
        'settings',
        'todos',
        'voice'
      ].sort()
    )
    expect(channelNames.length).toBeGreaterThanOrEqual(60)
  })

  it('guards channel names', () => {
    expect(isChannelName('calendar:listEvents')).toBe(true)
    expect(isChannelName('calendar:dropTables')).toBe(false)
    expect(isChannelName('toString')).toBe(false)
    expect(isChannelName(42)).toBe(false)
  })

  it('validates a request through the channel schema', () => {
    const ok = channels['calendar:updateEvent'].request.safeParse({
      id: 'e1',
      patch: { title: 'New' }
    })
    expect(ok.success).toBe(true)
    const bad = channels['calendar:updateEvent'].request.safeParse({ id: '', patch: {} })
    expect(bad.success).toBe(false)
    expect(
      channels['data:clearAllData'].request.safeParse({ confirmation: 'delete' }).success
    ).toBe(false)
    expect(
      channels['data:clearAllData'].request.safeParse({ confirmation: 'DELETE ALL DATA' }).success
    ).toBe(true)
  })

  it('trims to-do titles and validates dates and edits before writing', () => {
    const create = channels['todos:create'].request
    const update = channels['todos:update'].request
    expect(channels['todos:list'].request.safeParse(undefined).success).toBe(true)
    expect(create.parse({ title: '  Follow up  ' })).toEqual({ title: 'Follow up' })
    expect(create.safeParse({ title: ' ' }).success).toBe(false)
    expect(create.safeParse({ title: 'x'.repeat(501) }).success).toBe(false)
    expect(create.safeParse({ title: 'Paper', dueDate: '2026-02-29' }).success).toBe(false)
    expect(create.safeParse({ title: 'Paper', dueDate: '2028-02-29' }).success).toBe(true)
    expect(update.safeParse({ id: 't1', dueDate: '2026-05-01T00:00:00Z' }).success).toBe(false)
    expect(update.safeParse({ id: 't1', dueDate: null }).success).toBe(true)
    expect(create.safeParse({ title: 'Draft', linkedMilestoneId: '' }).success).toBe(false)
    expect(update.parse({ id: 't1', linkedMilestoneId: 'm1' }).linkedMilestoneId).toBe('m1')
    expect(update.parse({ id: 't1', linkedMilestoneId: null }).linkedMilestoneId).toBeNull()
    expect(update.safeParse({ id: 't1', completed: false }).success).toBe(true)
    expect(update.safeParse({ id: 't1' }).success).toBe(false)
  })

  it('accepts undefined for payload-less channels', () => {
    expect(channels['settings:get'].request.safeParse(undefined).success).toBe(true)
    expect(channels['conferences:refresh'].request.safeParse(undefined).success).toBe(true)
    expect(channels['conferences:refresh'].request.safeParse({ force: true }).success).toBe(true)
    expect(channels['habits:list'].request.safeParse({ includeArchived: true }).success).toBe(true)
  })
})

describe('IPC events', () => {
  it('names the six push events and sixteen entities', () => {
    expect(EVENT_NAMES).toEqual([
      'data:changed',
      'conferences:refreshStatus',
      'app:command',
      'app:homepageEvent',
      'app:navigate',
      'voice:listening'
    ])
    expect(ENTITY_NAMES).toHaveLength(16)
    expect(isEntityName('reminderLinks')).toBe(true)
    expect(isEntityName('todos')).toBe(true)
    expect(isEntityName('calendarEvents')).toBe(true)
    expect(isEntityName('users')).toBe(false)
    expect(isEventName('app:navigate')).toBe(true)
    expect(isEventName('app:quit')).toBe(false)
  })
})
