import { addDays, isAllDayDate } from '../dates/allDay'
import { MONEY_CURRENCIES } from '../types/activity'
import type { VoiceAction } from './types'

const offsets: Record<string, number> = {
  前天: -2,
  昨天: -1,
  今天: 0,
  明天: 1,
  后天: 2,
  yesterday: -1,
  today: 0,
  tomorrow: 1
}

const currencyNames: Record<string, string> = {
  人民币: 'CNY',
  块: 'CNY',
  元: 'CNY',
  '¥': 'CNY',
  YUAN: 'CNY',
  RMB: 'CNY',
  美元: 'USD',
  美金: 'USD',
  US$: 'USD',
  加元: 'CAD',
  加币: 'CAD',
  CA$: 'CAD',
  英镑: 'GBP',
  '£': 'GBP',
  欧元: 'EUR',
  '€': 'EUR'
}

const digits = (s: string): string =>
  s.replace(/[零〇一二两三四五六七八九]/g, (d) =>
    String('零一二三四五六七八九'.indexOf(d.replace('两', '二').replace('〇', '零')))
  )

/** Accept complete place values. "一百二" could be 102 or 120, so decline it. */
function whole(s: string): number | undefined {
  if (/^\d+$/.test(s)) return Number(s)
  const normalized = digits(s).replace(/^十/, '1十')
  const places: Record<string, number> = { 万: 10000, 千: 1000, 百: 100, 十: 10, '': 1 }
  let value = 0
  let previous = 0
  let consumed = 0
  for (const m of normalized.matchAll(/(0?)([1-9])([万千百十]?)/g)) {
    const unit = places[m[3]]
    if (previous && unit >= previous) return
    const skippedPlace = previous > 10 * unit
    if (Boolean(m[1]) !== skippedPlace) return
    consumed += m[0].length
    value += Number(m[2]) * unit
    previous = unit
  }
  if (normalized === '0') return 0
  return consumed === normalized.length ? value : undefined
}

const price =
  /(US\$|CA\$|USD|CAD|CNY|RMB|EUR|GBP|人民币|[$¥£€])?\s*([\d零〇一二两三四五六七八九十百千万]+)(?:[.点]([\d零〇一二两三四五六七八九]+))?\s*(人民币|美元|美金|欧元|英镑|加元|加币|块|元|USD|CAD|CNY|RMB|EUR|GBP|yuan\b|dollars?\b)?/i
const expense =
  /(?:支出|花费?了?|消费了?|付款|支付了?|付了)$|^(?:我?买了|支出|(?:I\s+)?(?:spent|paid|expense)(?: of)?$)/i
const everyday =
  /^(?:上午|早上|中午|下午|晚上)?(?:打车|吃饭|午饭|晚饭|早饭|午餐|晚餐|早餐|咖啡|外卖|地铁|公交|房租)(?:费)?$/
const income =
  /(?:收入|入账|赚了?|到账|收到|工资|奖金)$|^(?:收入|(?:I\s+)?(?:income|earned|received)(?: of)?$)/i

function money(text: string, date: string, fallback: string): VoiceAction | null {
  // A planned or capped spend is not a transaction.
  if (/打算|想花|要花|准备花|计划|最多|至少|将要|可能|也许|应该|大概|估计|可不可以/.test(text))
    return null
  const body = text
    .replace(/^我/, '')
    .replace(/买了一(?:个|杯|份|张)/g, '买了')
    .replace(/(早饭|午饭|晚饭|早餐|午餐|晚餐)吃了/, '$1花了')
  const match = price.exec(body)
  if (!match) return null
  const [, prefix, amount, fraction, suffix] = match
  if (prefix && suffix) return null
  const symbol = (prefix ?? suffix ?? '').toUpperCase()
  const currency = /^(?:\$|DOLLARS?)$/.test(symbol)
    ? fallback === 'CAD'
      ? 'CAD'
      : 'USD'
    : symbol
      ? (currencyNames[symbol] ?? symbol)
      : fallback
  if (!MONEY_CURRENCIES.some((code) => code === currency)) return null
  const integer = whole(amount)
  if (integer === undefined || (fraction && fraction.length > 2)) return null
  let minor = digits(fraction ?? '')
  let tail = body.slice(match.index + match[0].length).trim()
  if (symbol === '块' || symbol === '元') {
    tail = tail.replace(/^钱/, '')
    const change = /^(\d)([毛角分]?)(?:(\d)分?)?$/.exec(digits(tail))
    if (change) {
      if (fraction || (change[3] && !/[毛角]/.test(change[2]))) return null
      minor = change[2] === '分' ? '0' + change[1] : change[1] + (change[3] ?? '')
      tail = ''
    }
  }
  const amountCents = integer * 100 + Number(minor.padEnd(2, '0'))
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return null

  const left = body.slice(0, match.index).trim()
  if (/[负−+~-]|大于|小于|超过|增长|减少|上涨|涨了|降了|左右|还剩|余额/.test(left)) return null
  if (tail && !/^(?:for\s+|on\s+|from\s+|买了?)/i.test(tail)) return null
  const isIncome = income.test(left)
  const isExpense = expense.test(left) || everyday.test(left)
  if (isIncome === isExpense) return null
  const note = [
    left
      .replace(
        /^(?:I\s+)?(?:支出|收入|买了?个?|(?:spent|paid|income|earned|received|expense)(?:\s+of)?\b)/i,
        ''
      )
      .replace(/(?:花费?了?|消费了?|付款|支付了?|付了|赚了?|到账|收到)$/, '')
      .trim(),
    tail.replace(/^(?:for\s+|on\s+|from\s+|买了?个?)/i, '').trim()
  ]
    .filter(Boolean)
    .join(' ')
  if (
    note.length > 200 ||
    /[\d零〇一二两三四五六七八九十百千万.\-+~$¥£€]|元|块|币|美金|毛|英镑|美元/i.test(note)
  )
    return null
  return { type: isIncome ? 'income' : 'expense', amountCents, currency, date, note }
}

function summary(text: string): VoiceAction | null {
  const zh =
    /^(?:查看|看看|查一下)?(今天|本周|这周|本月|这个月)(?:的)?(?:收支|账单|支出|花销|花了多少(?:钱)?|收入(?:多少)?)$/.exec(
      text
    )
  const en =
    /^(?:show (?:me )?(?:my )?)?(?:spending|income|expenses|money summary) (today|this week|this month)$/i.exec(
      text
    )
  const when = zh?.[1] ?? en?.[1]
  if (!when) return null
  const period = /周|week/i.test(when) ? 'week' : /月|month/i.test(when) ? 'month' : 'day'
  return { type: 'summary', period }
}

const record = /^(?:记一笔|记账|记一下|记录(?:一下)?|log\b|record\b)[:\s]*/i
const task =
  /^(?:(?:添加|创建|新增|加)(?:一?个)?(?:待办事项|待办|任务)|待办|(?:add|create) (?:a )?(?:to[- ]?do|task)(?: to)?\b)[:\s]*/i
const relative =
  /^(今天|昨天|前天|明天|后天|today\b|tomorrow\b|yesterday\b)\s*|\s+\b(today|tomorrow|yesterday)$/gi

/**
 * Match only complete, unambiguous commands. The caller previews the entire batch or
 * handles the original text elsewhere. Never return a partial result for a failed clause.
 */
export function parseLocal(text: string, today: string, currency: string): VoiceAction[] | null {
  if (!isAllDayDate(today) || !text || text.length > 1000) return null
  const input = text
    .normalize('NFKC')
    .trim()
    .replace(/[。!.]+$/, '')
    .replace(/’/g, "'")
    .replace(/^(?:请)?(?:帮我|给我|please\s+)?/i, '')
    .replace(
      /(记一笔|记一下|记账|添加待办|添加任务|今天|昨天|明天|后天|前天|^yesterday|^tomorrow|^today),\s*(?=.)/gi,
      '$1 '
    )
    .trim()
  const report = summary(input.replace(/\?$/, ''))
  if (report) return [report]
  const uncertain =
    /[?]|不|没|别|取消|撤销|删除|修改成|改成|如果|预算|预计|大概|大约|多少|能否|吗|怎么|查询|假设|要是|\b(?:\w+n't|not|never|cancel|delete|remove|undo|if|how|what|when|could|would|should)\b/i
  const schedule =
    /提醒|通知|上周|下周|星期|周[一二三四五六日末]|[上下]个?月|[昨明前][晚早]|[上下去明]年|每[天周月]|[\d零一二三四五六七八九十][年月日号时:]|\d[-/]\d|\b(?:remind|alarm|last|next|every|at|am|pm|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i
  if (uncertain.test(input) || schedule.test(input)) return null
  const clauses = input
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
    .split(/[,;。]|\s+and\s+(?=spent|paid|earned|received|add\b)/i)
  if (clauses.length > 12) return null
  const actions: VoiceAction[] = []
  let moneyDate = today
  for (const clause of clauses) {
    let body = clause
      .trim()
      .replace(/^(?:然后|再|还有|另外)/, '')
      .trim()
    const isTask = task.test(body)
    body = body
      .replace(task, '')
      .replace(record, '')
      .replace(/^我(?=[今明昨后前]天)/, '')
    const dates = [...body.matchAll(relative)]
    if (dates.length > 1) return null
    const when = dates[0]?.[0].trim().toLowerCase()
    const date = when ? addDays(today, offsets[when]) : undefined
    if (date && !isAllDayDate(date)) return null
    body = body.replace(relative, '').trim().replace(record, '')
    if (/然后|再帮我|还要|以及|并且|同时|\b(?:and then|and also|then add)\b/i.test(body))
      return null
    if (!body || /今天|昨天|前天|明天|后天|\b(?:yesterday|today|tomorrow)\b/i.test(body))
      return null
    if (
      isTask ||
      task.test(body) ||
      (date &&
        date >= today &&
        !/了|已/.test(body) &&
        /^(?:我要|要|需要|记得)?(?:完成|提交|写|改论文|修改|整理|复习|跑实验|去健身)/.test(body))
    ) {
      const title = body
        .replace(task, '')
        .replace(/^(?:我要|要|需要|记得)/, '')
        .trim()
      if (
        !title ||
        title.length > 500 ||
        /点|上午|下午|晚上|早上|分钟后|小时后|\bin \d+ (?:minutes?|hours?|days?)\b|\d\s*(?:am|pm)\b/i.test(
          title
        )
      )
        return null
      actions.push(date ? { type: 'todo', title, dueDate: date } : { type: 'todo', title })
      continue
    }
    if (date) moneyDate = date
    if (moneyDate > today) return null
    const item = money(body, moneyDate, currency)
    if (!item) return null
    actions.push(item)
  }
  return actions
}
