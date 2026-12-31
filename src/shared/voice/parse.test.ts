import { describe, expect, it } from 'vitest'
import { parseCommand } from './parse'
import type { VoiceAction } from './types'
const parse = (text: string): VoiceAction[] | null =>
  parseCommand(text, '2028-02-29T15:50:00.000Z', 'Asia/Shanghai', 'CNY')

describe('voice schedule commands', () => {
  it.each([
    '明天上午九点到十点开组会',
    '明天上午9:00到10:00开组会',
    '帮我安排明天上午 9:00 到 10:00 开组会。'
  ])('extracts both endpoints of %s', (text) => {
    expect(parse(text)).toEqual([
      { type: 'event', title: '开组会', start: '2028-03-01T09:00', end: '2028-03-01T10:00' }
    ])
  })
  it('supports an English meeting using explicit meridiems', () => {
    expect(parse('schedule a lab meeting tomorrow from 9 am to 10 am')).toEqual([
      { type: 'event', title: 'lab meeting', start: '2028-03-01T09:00', end: '2028-03-01T10:00' }
    ])
  })
  it('supports changes of period in a Chinese meeting', () => {
    expect(parse('后天上午十一点半到下午一点参加讲座')).toEqual([
      { type: 'event', title: '参加讲座', start: '2028-03-02T11:30', end: '2028-03-02T13:00' }
    ])
  })
  it('handles Mandarin dictation with spaces and punctuation', () => {
    expect(parse('今天中午吃饭花了 38块')).toEqual([
      { type: 'expense', date: '2028-02-29', note: '中午吃饭', amountCents: 3800, currency: 'CNY' }
    ])
    expect(parse('明天上午 9:00提醒我提交论文。')).toEqual([
      { type: 'reminder', title: '提交论文', at: '2028-03-01T09:00' }
    ])
    expect(parse('明天下午三点半提醒我交报告。')).toEqual([
      { type: 'reminder', title: '交报告', at: '2028-03-01T15:30' }
    ])
  })
  it.each([
    'Remind me to submit the paper tomorrow at 9 a.m.',
    'Remind me tomorrow at 9 am to submit the paper',
    'Remind me at 09:00 tomorrow to submit the paper'
  ])('recognizes %s', (text) => {
    expect(parse(text)).toEqual([
      { type: 'reminder', title: 'submit the paper', at: '2028-03-01T09:00' }
    ])
  })
  it.each([
    'Remind me to call in 15 minutes',
    'Remind me in 15 minutes to call',
    '十五分钟后提醒我call'
  ])('rolls date forward for %s', (text) => {
    expect(parse(text)).toEqual([{ type: 'reminder', title: 'call', at: '2028-03-01T00:05' }])
  })
  it.each([
    'do I have conflicts today',
    'Do I have any calendar conflicts today?',
    '今天有冲突吗？',
    '今天会议有没有时间冲突',
    '今天我的日程有哪些冲突？'
  ])('opens a read-only brief for %s', (text) => {
    expect(parse(text)).toEqual([{ type: 'plan', date: '2028-02-29' }])
  })
  it('uses tomorrow for future conflicts', () =>
    expect(parse('明天有时间冲突吗')).toEqual([{ type: 'plan', date: '2028-03-01' }]))
  it('preserves the words of mixed-language titles', () => {
    expect(parse('明天上午 9:00 提醒我提交 ICML paper。')).toEqual([
      { type: 'reminder', at: '2028-03-01T09:00', title: '提交ICML paper' }
    ])
    expect(parse('午饭吃了 30 块。')).toMatchObject([{ amountCents: 3000, note: '午饭' }])
  })
  it.each([
    '我打算今晚花30块',
    '今天想花30元',
    '添加待办明天提交论文再帮我记账午饭三十块',
    '明天提交论文然后开会',
    '明天下午三点到四点再到五点开会',
    'Remind me to call in 5 minutes at 9 pm',
    'Remind me at 9 am to call at 10 am',
    'Add a task to submit in 3 hours',
    '明天九点到十点开组会',
    '明天上午九点开组会',
    '明天上午十点到九点开组会',
    '明天上午九点到十点',
    '明天上午九点到十点半',
    '不要明天上午九点到十点开组会',
    '明天上午9:00到10:00开组会，然后提醒我提交报告',
    '明天下午三点提醒我写论文，还要修改代码',
    '不要提醒我明天上午九点起床',
    '明天上午九点提醒我',
    '明天上午九点六十分提醒我上课',
    '明天25:00提醒我开会',
    'schedule a meeting tomorrow from 9 to 10',
    'schedule a meeting tomorrow from 9 am to 8 am',
    'Remind me to call tomorrow at 9',
    'Remind me in 0 minutes to leave',
    'Remind me tomorrow at 9 am to call and then add lunch',
    'Do not remind me in 15 minutes to leave'
  ])('does not guess for %s', (text) => expect(parse(text)).toBeNull())
})
