import { describe, expect, it } from 'vitest'
import { parseLocal } from './local'
import { actionsSchema, type VoiceAction } from './types'

const today = '2028-03-01'
const parse = (text: string, currency = 'USD'): VoiceAction[] | null =>
  parseLocal(text, today, currency)
const expense = (
  note: string,
  amountCents: number,
  currency = 'CNY',
  date = today
): VoiceAction => ({
  type: 'expense',
  note,
  amountCents,
  currency,
  date
})

describe('local voice commands', () => {
  it('understands spoken Chinese and punctuation without using the default currency for yuan', () => {
    expect(parse('帮我记一下，昨天，我花了三十八块钱买午饭。')).toEqual([
      expense('午饭', 3800, 'CNY', '2028-02-29')
    ])
    expect(parse('我今天花了二十五块钱买了一杯咖啡。')).toEqual([expense('咖啡', 2500)])
    expect(parse('记一笔午饭三十八块。')).toEqual([expense('午饭', 3800)])
    expect(parse('帮我记一下今天咖啡二十五元')).toEqual([expense('咖啡', 2500)])
    expect(parse('今天中午吃饭花了38，晚上打车25，买了个显示器1899块。', 'CNY')).toEqual([
      expense('中午吃饭', 3800),
      expense('晚上打车', 2500),
      expense('显示器', 189900)
    ])
  })

  it('handles ordinary spoken amounts, carrying an explicit date through a batch', () => {
    expect(parse('昨天咖啡十块五，打车三十二元五角八分，晚饭２８．９９元')).toEqual([
      expense('咖啡', 1050, 'CNY', '2028-02-29'),
      expense('打车', 3258, 'CNY', '2028-02-29'),
      expense('晚饭', 2899, 'CNY', '2028-02-29')
    ])
    expect(parse('昨天工资到账八千元。')).toEqual([
      { type: 'income', date: '2028-02-29', note: '工资', amountCents: 800000, currency: 'CNY' }
    ])
    expect(parse('午饭花了两百零五点零三元')).toEqual([expense('午饭', 20503)])
    expect(parse('打车三十五', 'CAD')).toEqual([expense('打车', 3500, 'CAD')])
  })

  it('recognizes simple English amounts with explicit currencies and dates', () => {
    expect(parse('I spent $12.50 on lunch yesterday.')).toEqual([
      expense('lunch', 1250, 'USD', '2028-02-29')
    ])
    expect(parse('Log expense of €1,299 for laptop')).toEqual([expense('laptop', 129900, 'EUR')])
    expect(parse('Paid 15 CAD for dinner.')).toEqual([expense('dinner', 1500, 'CAD')])
    expect(parse('I earned £120 from tutoring today.')).toEqual([
      { type: 'income', date: today, note: 'tutoring', amountCents: 12000, currency: 'GBP' }
    ])
  })

  it('proposes dated or undated to-dos and validates a mixed batch', () => {
    expect(parse('帮我添加一个待办明天改论文。')).toEqual([
      { type: 'todo', title: '改论文', dueDate: '2028-03-02' }
    ])
    expect(parse('Add a task to review results tomorrow')).toEqual([
      { type: 'todo', title: 'review results', dueDate: '2028-03-02' }
    ])
    expect(parse('新增任务：更新 CV')).toEqual([{ type: 'todo', title: '更新 CV' }])
    const mixed = parse('打车18元，然后后天提交报告')
    expect(mixed).toEqual([
      expense('打车', 1800),
      { type: 'todo', title: '提交报告', dueDate: '2028-03-03' }
    ])
    expect(actionsSchema.safeParse(mixed).success).toBe(true)
  })

  it('treats summary questions as read-only', () => {
    expect(parse('今天花了多少钱？')).toEqual([{ type: 'summary', period: 'day' }])
    expect(parse('Show my spending this week.')).toEqual([{ type: 'summary', period: 'week' }])
    expect(parse('查看这个月的收支')).toEqual([{ type: 'summary', period: 'month' }])
  })

  it.each([
    '今天打车花了20元吗？',
    '昨晚打车花了35元',
    '收入增长30',
    '添加待办 2028-03-04 开会',
    'Add a task to call Dan Friday',
    '今天我打车花了负十元',
    '昨天没有打车花20块',
    '昨天写了论文',
    '今天完成了论文',
    '不要记一笔午饭三十块',
    '撤销咖啡25元',
    '打车十八块，忘了后面多少钱',
    '吃饭35元，机场',
    '咖啡 18，',
    '明天打车20块',
    '添加待办',
    '添加待办明天下午三点开会',
    '明天提醒我改论文',
    '今天上午10:30开会',
    '咖啡一百二元',
    '打车十十块',
    '咖啡-12元',
    '打车0元',
    '打车3.456元',
    '打车12港币',
    'Spent $12.50 on lunch and paid',
    'I didn’t spend $20 on dinner',
    'Expense $9.993 for lunch',
    'Spent $4 or $5',
    'Spent $200 USD on lunch',
    'Spent £15 on lunch last week',
    'Add task at 9am',
    '今天收入和支出500元',
    '打车90071992547410元',
    'Log 300',
    '三十五',
    ''
  ])('declines ambiguous, partial or unsupported command %s', (text) => {
    expect(parse(text)).toBeNull()
  })
})
