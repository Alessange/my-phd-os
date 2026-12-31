import { addDays, instantToWallTime, type ZoneInput } from '../dates'
import { parseLocal } from './local'
import { actionsSchema, type VoiceAction } from './types'

function number(raw: string): number {
  const arabic = raw.replace(/[零〇一二两三四五六七八九]/g, (c) =>
    String('零一二三四五六七八九'.indexOf(c.replace('两', '二').replace('〇', '零')))
  )
  if (/^\d{1,4}$/.test(arabic)) return Number(arabic)
  const tens = /^([1-9]?)十(\d?)$/.exec(arabic)
  return tens ? Number(tens[1] || 1) * 10 + Number(tens[2]) : NaN
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Only accept explicit clock readings. Bare "nine" and "九点" do not imply AM. */
function clock(reading: string, period = ''): string | null {
  const match =
    /^([\d零〇一二两三四五六七八九十]{1,3})(?::(\d{2})|点(?:钟|半|([零〇一二两三四五六七八九十\d]{1,3})分?)?)?\s*(am|pm)?$/i.exec(
      reading
    )
  if (!match) return null
  const [, hh, colon, mm, meridiem] = match
  const part = period || meridiem?.toLowerCase()
  let hour = number(hh)
  const minute = reading.endsWith('半') ? 30 : number(mm || colon || '0')
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return null
  if (!part && !colon && (hour < 12 || !reading.includes('点'))) return null
  if (part && (hour > 12 || (!hour && part !== '凌晨'))) return null
  if (part === '中午' && hour !== 12) return null
  if (part === '晚上' && hour === 12) return null
  if ((part === '下午' || part === '晚上' || part === 'pm') && hour < 12) hour += 12
  if ((part === '凌晨' || part === 'am') && hour === 12) hour = 0
  return pad(hour) + ':' + pad(minute)
}

function usable(title: string): boolean {
  return (
    !!title.trim() &&
    !/^(?:半|钟|分|到|至|[\d零〇一二两三四五六七八九十]+分?$)/.test(title) &&
    !/^(?:再到|之一|之前|以后|左右)|[零〇一二两三四五六七八九十\d]点|\b(?:at \d+(?:am|pm)?|in \d+ (?:minutes?|hours?)|or)\b/i.test(
      title
    ) &&
    !/[,;。!?]|提醒我|然后|还要|以及|并且|再帮我|再加|还有|同时|今天|明天|后天|\d:\d|\b(?:and|then|also|remind|tomorrow|today|yesterday|every|next)\b/i.test(
      title
    )
  )
}

function later(title: string, minutes: number, now: string, zone: ZoneInput): VoiceAction | null {
  if (!usable(title) || !Number.isInteger(minutes) || minutes <= 0 || minutes > 1440) return null
  const at = instantToWallTime(
    new Date(Math.ceil(Date.parse(now) / 60000 + minutes) * 60000).toISOString(),
    zone
  ).localIso.slice(0, 16)
  return { type: 'reminder', at, title }
}

function calendar(
  title: string,
  date: string,
  start: string | null,
  end: string | null
): VoiceAction | null {
  if (!usable(title) || !start || !end || start >= end) return null
  return { type: 'event', title, start: date + 'T' + start, end: date + 'T' + end }
}

const dayPart = '(凌晨|早上|上午|中午|下午|晚上)?'
const zhTime =
  '([\\d零〇一二两三四五六七八九十]{1,3}(?:点(?:半|钟|[零〇一二两三四五六七八九十\\d]{1,3}分?)?|:\\d{2}))'
const range = new RegExp('^' + dayPart + zhTime + '(?:到|至|-)' + dayPart + zhTime + ',?(.+)$')
const exact = new RegExp('^' + dayPart + zhTime + ',?(.+)$')

function chinese(raw: string, today: string, now: string, zone: ZoneInput): VoiceAction | null {
  // Remove dictation pauses around the time while preserving spaces in mixed-language titles.
  const text = raw
    .replace(/^(?:请)?(?:帮我|麻烦你)?/, '')
    .replace(/(?<![a-z])\s+|\s+(?![a-z])/gi, '')
  const leading = text.startsWith('提醒我')
  const rest = text.replace(/^(?:提醒我|安排(?:一下)?)/, '')
  const relative =
    /^([零〇一二两三四五六七八九十\d]{1,4})(分钟|小时)(?:以|之)?后,?(?:提醒我)?(.+)$/.exec(rest)
  if (relative && text.includes('提醒我'))
    return later(relative[3], number(relative[1]) * (relative[2] === '小时' ? 60 : 1), now, zone)
  const day = /^(今天|明天|后天|今晚|明早)/.exec(rest)?.[1] ?? ''
  const date = addDays(today, day === '后天' ? 2 : day.startsWith('明') ? 1 : 0)
  const implied = day === '今晚' ? '晚上' : day === '明早' ? '早上' : ''
  const body = rest.slice(day.length).replace(/^,|^安排(?:一下)?/, '')
  const event = range.exec(body)
  if (event && !text.includes('提醒我')) {
    const [, part, start, secondPart, end, title] = event
    if (implied && part) return null
    const period = part || implied
    return calendar(title, date, clock(start, period), clock(end, secondPart || period))
  }
  const match = exact.exec(body)
  if (!match || (!leading && !match[3].startsWith('提醒我')) || (implied && match[1])) return null
  const at = clock(match[2], match[1] || implied)
  const title = leading ? match[3] : match[3].slice('提醒我'.length)
  if (!at || !usable(title) || /^[到至:半钟分\d]/.test(title)) return null
  return { type: 'reminder', title, at: date + 'T' + at }
}

const enTime = '(\\d{1,2}(?::\\d{2})?(?:\\s*(?:am|pm))?)'
const enEvent = new RegExp(
  '^(?:schedule|book|add) (?:a |an )?(.+?) (today|tomorrow) from ' + enTime + ' to ' + enTime + '$',
  'i'
)
const enWhen = '(?:(today|tomorrow) )?at ' + enTime + '(?: (today|tomorrow))?'
const before = new RegExp('^' + enWhen + ' to (.+)$', 'i')
const after = new RegExp('^to (.+?) ' + enWhen + '$', 'i')

function english(raw: string, today: string, now: string, zone: ZoneInput): VoiceAction | null {
  const text = raw.replace(/^please /i, '').replace(/\b([ap])\.m\.?/gi, '$1m')
  const date = (word?: string): string => addDays(today, word?.toLowerCase() === 'tomorrow' ? 1 : 0)
  const event = enEvent.exec(text)
  if (event) return calendar(event[1], date(event[2]), clock(event[3]), clock(event[4]))
  if (!/^remind me /i.test(text)) return null
  const rest = text.slice('remind me '.length)
  const relative = /^in (\d{1,4}) (minutes?|hours?) to (.+)$/i.exec(rest)
  const trailing = /^to (.+?) in (\d{1,4}) (minutes?|hours?)$/i.exec(rest)
  const offset = (value: string, unit: string): number =>
    Number(value) * (/^hour/i.test(unit) ? 60 : 1)
  if (relative) return later(relative[3], offset(relative[1], relative[2]), now, zone)
  if (trailing) return later(trailing[1], offset(trailing[2], trailing[3]), now, zone)
  const first = before.exec(rest)
  const last = after.exec(rest)
  const match = first ?? last
  if (!match) return null
  const i = first ? 1 : 2
  const at = clock(match[i + 1])
  const title = match[first ? 4 : 1]
  if (!at || !usable(title) || (match[i] && match[i + 2])) return null
  return { type: 'reminder', title, at: date(match[i] || match[i + 2]) + 'T' + at }
}

export function parseCommand(
  text: string,
  now: string,
  zone: ZoneInput,
  currency: string
): VoiceAction[] | null {
  if (!text.trim() || text.length > 1200) return null
  const today = instantToWallTime(now, zone).date
  const normalized = text
    .normalize('NFKC')
    .trim()
    .replace(/[。.!]$/, '')
    .replace(/\s+/g, ' ')
  const raw = normalized.replace(/\?$/, '').replace(/\s/g, '')
  if (
    /^(?:我)?(?:今天|明天|现在|今日)(?:有|该|要|应该|最该|有什么|有哪些|应该先|先|最应该)?(?:做什么|干什么|做啥|安排|日程|计划|什么安排|什么会议|什么事|任务安排)$|^(?:帮我)?(?:安排|规划)(?:一下)?(?:今天|明天)(?:的日程|的工作)?$|^(?:what[’']?snext|whatshouldido(?:now|today|tomorrow)?|(?:plan|show)(?:my)?(?:day|today|tomorrow|schedule)|what[’']?sonmycalendar(?:today|tomorrow)?)$/i.test(
      raw
    ) ||
    /^(?:doihave(?:any)?|arethere(?:any)?|show(?:me)?(?:my)?)?(?:calendar|schedule|meeting|time)?conflicts?(?:today|tomorrow)?$/i.test(
      raw
    ) ||
    /^(?:帮我看看|查看|看看)?(?:我)?(?:今天|明天|今日)?(?:我的|我|的)?(?:日程|会议|时间|安排|日历)?(?:有没有|是否有|有|有什么|有哪些)?(?:时间|日程|会议)?冲突(?:吗|没)?$/.test(
      raw
    )
  )
    return [{ type: 'plan', date: addDays(today, /明天|tomorrow/i.test(raw) ? 1 : 0) }]
  const plan =
    /^(?:查看|打开|看看|看一下|帮我看看)?(今天|明天|后天)(?:的|有|有什么|有哪些)?(?:任务|待办|待办事项|要做的事)$/.exec(
      raw
    )
  if (plan)
    return [{ type: 'plan', date: addDays(today, ['今天', '明天', '后天'].indexOf(plan[1])) }]
  const blocked =
    /别|不|没|取消|删除|改成|能否|可以|如果|假设|要是|[?]|吗$|每[天周月]|\b(?:not|never|cancel|delete|every|\w+n['’]t)\b/i.test(
      normalized
    )
  const action = blocked
    ? null
    : /[\u4e00-\u9fff]/.test(normalized)
      ? chinese(normalized, today, now, zone)
      : english(normalized, today, now, zone)
  const result = actionsSchema.safeParse(action ? [action] : parseLocal(text, today, currency))
  return result.success ? result.data : null
}
