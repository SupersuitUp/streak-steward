// The steward: given every streak an app tracks, which ones end at midnight if nobody acts today,
// whose move it is, and whether a reminder is due. Pure. With no time zone a day is the phone's own
// day, exactly as streakOf counts it. An app whose streaks are kept in one zone passes that zone,
// on the phone as well as on the server, so the two can never break a streak the other believes in.
import { streaksOf, zonedStreaksOf, zonesOf, type StreakRow, type Streaks, type StreakZones } from './streak.js'
import { minutesOf, zoned } from './zoned.js'

/** One streak an app tracks, declared by the tile that owns it. */
export interface StreakSource {
  id: string
  /** The name of the thing, as a person reads it: "Snaps", "Daily question". */
  label: string
  /** Where the action that saves the streak lives. */
  href: string
  /** What saves it, as a short imperative: "Share a snap". */
  actionLabel: string
  /** The words for a together streak waiting on someone else. Default: "Waiting on <name>". */
  waitingLabel?: (otherName: string) => string
  /** each: every member has their own streak, and you are shown yours. together: one streak, kept by days every member did it. */
  mode: 'each' | 'together'
  members: readonly string[]
  /** ISO times per member that count toward the streak. */
  times: Record<string, string[]>
  /**
   * One missed day in a Monday-to-Sunday week does not break this streak. Declared by the tile, so
   * the band, the reminder and the tile's own screen cannot disagree about it. Default 0.
   */
  freeSkipsPerWeek?: 0 | 1
  /**
   * A grace period: one missed day is held open through the whole day after it, and doing the thing
   * that day keeps the streak. Two missed days in a row end it. Default 0.
   */
  graceDays?: 0 | 1
}

export type WhoseMove = 'you' | 'them' | 'both'

/** A streak nobody has kept yet today. It ends at midnight unless `openTomorrow` is set. */
export interface AtStake {
  id: string; label: string; href: string; actionLabel: string
  count: number
  whoseMove: WhoseMove
  /** The other members who have not done it today, in the source's member order. */
  waitingOn: string[]
  /** Present when missing today does not end it: a grace day or a free skip holds it open through tomorrow. */
  openTomorrow?: true
  waitingLabel?: (otherName: string) => string
}

export interface AtStakeResult {
  /** Longest first, then by label. */
  rows: AtStake[]
  /** Alive and already done today. */
  safe: number
  /** Alive: a count above zero. Always rows.length + safe. */
  total: number
}

export interface AtStakeOptions {
  /**
   * Read the day in a named IANA zone instead of the device's own: one zone for everyone, or the
   * zone each member keeps, in which case a day counts in every zone in play.
   */
  timeZone?: StreakZones
}

function streaksFor(src: StreakSource, now: Date, timeZone?: StreakZones): Streaks {
  const rows: StreakRow[] = src.members.flatMap((m) => (src.times[m] ?? []).map((createdAt) => ({ by: m, createdAt })))
  const skips = src.freeSkipsPerWeek ?? 0
  const grace = src.graceDays ?? 0
  return timeZone ? zonedStreaksOf(rows, now, src.members, timeZone, skips, grace) : streaksOf(rows, now, src.members, skips, grace)
}

// An instant inside the next day, whatever the clock does tonight: from the afternoon 22 hours on, from the morning 26,
// so a day of 23 or 25 hours can be neither missed nor skipped over.
function tomorrowOf(now: Date, timeZone?: StreakZones): Date {
  const hour = timeZone ? minutesOf(zoned(now, zonesOf(timeZone)[0]).hhmm) / 60 : now.getHours()
  return new Date(now.getTime() + (hour >= 12 ? 22 : 26) * 3_600_000)
}

export function atStake(sources: StreakSource[], me: string, now: Date = new Date(), options: AtStakeOptions = {}): AtStakeResult {
  const rows: AtStake[] = []
  let safe = 0
  let total = 0
  for (const src of sources) {
    // A streak that is not yours to keep is not shown to you.
    if (!src.members.includes(me)) continue
    const s = streaksFor(src, now, options.timeZone)
    const streak = src.mode === 'each' ? s[me] : s.together
    // Nothing to lose: a broken or never-started streak is not at stake.
    if (streak.count === 0) continue
    total++
    if (streak.postedToday) { safe++; continue }
    const next = streaksFor(src, tomorrowOf(now, options.timeZone), options.timeZone)
    const openTomorrow = (src.mode === 'each' ? next[me] : next.together).count > 0
    let whoseMove: WhoseMove = 'you'
    let waitingOn: string[] = []
    if (src.mode === 'together') {
      waitingOn = src.members.filter((m) => m !== me && !s[m].postedToday)
      const mine = s[me].postedToday
      whoseMove = mine ? 'them' : waitingOn.length ? 'both' : 'you'
    }
    rows.push({
      id: src.id, label: src.label, href: src.href, actionLabel: src.actionLabel,
      count: streak.count, whoseMove, waitingOn,
      ...(openTomorrow ? { openTomorrow: true as const } : {}),
      ...(src.waitingLabel ? { waitingLabel: src.waitingLabel } : {}),
    })
  }
  rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  return { rows, safe, total }
}

/** The day (YYYY-MM-DD) and the time (HH:MM, 24-hour) in a named time zone. */
export function localClock(now: Date, timeZone: string): { day: string; time: string } {
  const z = zoned(now, timeZone)
  return { day: z.dayKey, time: z.hhmm }
}

export interface ReminderInput {
  rows: AtStake[]
  /** The person's own time now, HH:MM. */
  localTime: string
  /** When they asked to be reminded, HH:MM. */
  remindAt: string
  /** The day a reminder was last sent to them, YYYY-MM-DD. */
  lastRemindedDay?: string
  /** Their own day now, YYYY-MM-DD. */
  today: string
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`)

/** "a", "a and b", "a, b and c". */
export function listOf(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

// One reminder a day at most, however many streaks are at risk, and only for streaks the person
// can save themselves: a together streak waiting only on someone else is not theirs to act on. A
// malformed time is never due, so one bad stored setting cannot stop a job that loops over people.
export function reminderDue(input: ReminderInput): { due: boolean; text?: string } {
  const { rows, localTime, remindAt, lastRemindedDay, today } = input
  const mine = rows.filter((r) => r.whoseMove !== 'them')
  if (!mine.length) return { due: false }
  if (!HHMM.test(localTime) || !HHMM.test(remindAt)) return { due: false }
  if (minutesOf(localTime) < minutesOf(remindAt)) return { due: false }
  if (lastRemindedDay === today) return { due: false }
  // Only a streak that missing today really ends is said to end at midnight.
  const named = (rs: AtStake[]) => listOf(rs.map((r) => `${r.label} (${days(r.count)})`))
  const ending = mine.filter((r) => !r.openTomorrow)
  const open = mine.filter((r) => r.openTomorrow)
  if (!ending.length) {
    const r = open[0]
    return {
      due: true,
      text: open.length === 1
        ? `Keep your ${r.count} day ${r.label} streak today or tomorrow. ${sentence(r.actionLabel)}`
        : `${open.length} streaks to keep today or tomorrow: ${named(open)}.`,
    }
  }
  const first = ending.length === 1
    ? `Your ${ending[0].count} day ${ending[0].label} streak ends at midnight. ${sentence(ending[0].actionLabel)}`
    : `${ending.length} streaks end at midnight: ${named(ending)}.`
  return { due: true, text: open.length ? `${first} You can still save tomorrow: ${named(open)}.` : first }
}
