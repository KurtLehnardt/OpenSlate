/** Days and times as people say them. The rules for a printed time are in lib/dates.ts, and these words are made from it. */
import { dayKeyForms, formatHHmm, formatTimeSpan, type TimeFormatPreference } from '../dates'
import { addDaysTo } from '../today/agenda'

/** 'HH:mm' as it is said: "3 PM", "3:30 PM", "noon", "midnight", and "15:00" for a household with 24 hours. */
export function spokenTime(value: string, format: TimeFormatPreference): string {
  const text = formatHHmm(value, format)
  // The words behind a full hour. A clock of 24 hours has none.
  const [, hour, after] = /^(\d{1,2}):00(\s\D+)$/.exec(text) ?? []
  if (!after) return text
  return value === '12:00' ? 'noon' : value === '00:00' ? 'midnight' : `${hour}${after}`
}

/** Minutes. */
const MAX_NIGHT = 16 * 60

/** "Wednesday, December 30", and the year when it is not the present one. */
const date = (day: string, today: string): string => `${dayKeyForms(day)[0]}${day.slice(0, 4) === today.slice(0, 4) ? '' : `, ${day.slice(0, 4)}`}`

/** "today, Tuesday, December 29", "tomorrow, Wednesday, December 30", "Monday, May 3, 2027". Always with the date. */
export function spokenDay(day: string, today: string): string {
  const near = [['yesterday', -1], ['today', 0], ['tomorrow', 1]] as const
  const word = near.find(([, n]) => addDaysTo(today, n) === day)?.[0]
  return `${word ? `${word}, ` : ''}${date(day, today)}`
}

/** When an event is, from its wall-clock strings. `end` is null when nobody said one. */
export function spokenWhen(start: string, end: string | null, allDay: boolean, today: string, format: TimeFormatPreference): string {
  const [first, last] = [start.slice(0, 10), (end ?? start).slice(0, 10)]
  if (allDay) return first === last ? `${spokenDay(first, today)}, all day` : `from ${date(first, today)}, to ${date(last, today)}, all day`
  const from = spokenTime(start.slice(11, 16), format)
  const on = spokenDay(first, today)
  // "At midnight" alone could be the end of the day too.
  if (!end) return `${on}, at ${from}${start.slice(11, 16) === '00:00' ? ', when the day begins' : ''}`
  const to = spokenTime(end.slice(11, 16), format)
  // Until some hour of the next night needs no day: "from 10 PM to 1 AM". "From 3 to 2 PM" would not be understood.
  const minutes = (wall: string) => Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16))
  const overnight = last === addDaysTo(first, 1) && minutes(end) + 24 * 60 - minutes(start) <= MAX_NIGHT
  return last > first && !overnight ? `${on}, from ${from} to ${date(last, today)}, ${to}` : `${on}, from ${formatTimeSpan(from, to)}`
}
