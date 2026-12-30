import { describe, expect, it } from 'vitest'
import { readSpokenEvent, type SaidWhen } from './spoken-event'

/**
 * What the reader makes of whole sentences. A row is "what was said => what comes of it": the title in brackets with the day
 * and the time, or the question. An end is only written where one was said, or where an event lasts several days. Without a
 * time it is the whole day.
 *
 * A change of the reader may move a row from an event to a question. It must never move one to a wrong event, and no word
 * about time may be in a title or be missing where nobody would notice it.
 */
interface Sentences {
  /** The clock of the household when it was said. 2026-12-29 is a Tuesday. */
  said: string
  about: string
  rows: string
}

const SENTENCES: readonly Sentences[] = [
  {
    said: '2026-12-29 10:00',
    about: 'day words',
    rows: `
      Dentist tonight at three => [Dentist] 2026-12-30 03:00
      Dentist tonight at 7 => [Dentist] 2026-12-29 19:00
      Dentist tonight at one => [Dentist] 2026-12-30 01:00
      Party tonight at midnight => [Party] 2026-12-30 00:00
      Party tonight at twelve => [Party] 2026-12-30 00:00
      Movie tomorrow night at twelve => [Movie] 2026-12-31 00:00
      Flight tomorrow at midnight => [Flight] 2026-12-30 00:00
      Flight at midnight tomorrow => [Flight] 2026-12-30 00:00
      Dentist this weekend => day [Dentist]
      Hike on the weekend => day [Hike]
      Dentist next Tuesday => [Dentist] 2027-01-05
      Dentist this Tuesday => [Dentist] 2026-12-29
      Dentist on Tuesday at nine => [Dentist] 2027-01-05 09:00
      Dentist Tuesday at nine => [Dentist] 2027-01-05 09:00
      Dentist next week Tuesday at 4 => [Dentist] 2027-01-05 16:00
      Dentist next month => day [Dentist]
      Dentist in a month => again
      Dentist in two months => again
      Dentist a week from today at 3 => [Dentist] 2027-01-05 15:00
      Dentist a week today => again
      Dentist Tuesday week => again
      Dentist in a fortnight => [Dentist] 2027-01-12
      Dentist in ten days at four => [Dentist] 2027-01-08 16:00
      Dentist in fifteen days => [Dentist] 2027-01-13
      Dentist in twenty days => [Dentist] 2027-01-18
      Dentist in 2 weeks => [Dentist] 2027-01-12
      Dentist two weeks from Friday at 9 => [Dentist] 2027-01-15 09:00
      Dentist this coming Friday at 9 => [Dentist] 2027-01-01 09:00
      Dentist Friday after next at 9 => again
      Dentist the Friday after next => again
      Dentist first Monday in February => [Dentist] 2027-02-01
      Dentist on the first Monday of February => [Dentist] 2027-02-01
      Dentist on New Year's Eve => [Dentist] 2026-12-31
      Dentist on Christmas => [Dentist] 2027-12-25
      Dentist on January 5 => [Dentist] 2027-01-05
      Dentist Jan 5 at 3 => [Dentist] 2027-01-05 15:00
      Dentist January 5 at 3 => [Dentist] 2027-01-05 15:00
      Dentist January 5th 2027 at 3 => [Dentist] 2027-01-05 15:00
      Dentist on January 5, 2028 => [Dentist] 2028-01-05
      Dentist on January 5 2029 => again
      Dentist on the 5th at 3 => [Dentist] 2027-01-05 15:00
      Dentist on the fifth at three => [Dentist] 2027-01-05 15:00
      Dentist the 5th at 3 => [Dentist] 2027-01-05 15:00
      Dentist 5 January at 3 => [Dentist] 2027-01-05 15:00
      Dentist on 5 January at 3 => [Dentist] 2027-01-05 15:00
      Dentist on the 5 of January at 3 => [Dentist] 2027-01-05 15:00
      Dentist on January fifth at three => [Dentist] 2027-01-05 15:00
      Dentist December 28 => [Dentist] 2027-12-28
      Dentist on December 28 at 3 => [Dentist] 2027-12-28 15:00
      Dentist on 12/28 => [Dentist] 2027-12-28
      Dentist on 1/5 at 3 => [Dentist] 2027-01-05 15:00
      Dentist on 1/5/27 at 3 => [Dentist] 2027-01-05 15:00
      Dentist February 29 at 9 => again
      Dentist on Wednesday, January 5 at 3 => again
      Dentist on Tuesday January 5 at 3 => [Dentist] 2027-01-05 15:00
      Dentist Tuesday the 5th at 3 => [Dentist] 2027-01-05 15:00
      Dentist on Tuesday the 5th at 3 => [Dentist] 2027-01-05 15:00
      Dentist on Friday the 15th at 3 => [Dentist] 2027-01-15 15:00
      Dentist on Monday the fourth at three => [Dentist] 2027-01-04 15:00
      Dentist on the 5th of next month at 3 => [Dentist] 2027-01-05 15:00
      Dentist next Friday at 3 => [Dentist] 2027-01-08 15:00
      Dentist this Friday at 3 => [Dentist] 2027-01-01 15:00
      Dentist last Friday => again
      Dentist Sunday next week => [Dentist] 2027-01-03
      Dentist next Sunday => [Dentist] 2027-01-03
      Dentist tomorrow morning at 11 => [Dentist] 2026-12-30 11:00
      Dentist tomorrow afternoon at 3 => [Dentist] 2026-12-30 15:00
      Dentist Friday morning at 9 => [Dentist] 2027-01-01 09:00
      Dentist Friday morning => time [Dentist]
      Dentist Friday evening at 7 => [Dentist] 2027-01-01 19:00
      Dentist Friday night at 11 => [Dentist] 2027-01-01 23:00
      Dentist Friday night at 1 => [Dentist] 2027-01-02 01:00
      Dentist on Friday at 3 in the afternoon => [Dentist] 2027-01-01 15:00
      Dentist on Friday afternoon at 3 => [Dentist] 2027-01-01 15:00
      Dentist early tomorrow at 6 => again
      Dentist the day after tomorrow at 3 => [Dentist] 2026-12-31 15:00
      Dentist two days from now at 3 => [Dentist] 2026-12-31 15:00
      Dentist in two hours => [Dentist] 2026-12-29 12:00
      Dentist in an hour => [Dentist] 2026-12-29 11:00
      Dentist in half an hour => [Dentist] 2026-12-29 10:30
      Dentist in 30 minutes => [Dentist] 2026-12-29 10:30
      Dentist in twenty minutes => [Dentist] 2026-12-29 10:20
      Dentist now => again
      Dentist today in two hours => [Dentist] 2026-12-29 12:00
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'times',
    rows: `
      Dentist tomorrow at 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at 3 30 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 330 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 3.30 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 3:30 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 1530 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 15 30 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 15:00 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at fifteen => again
      Dentist tomorrow at fifteen hundred => again
      Dentist tomorrow at 1500 hours => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at 0900 => [Dentist] 2026-12-30 09:00
      Dentist tomorrow at 09:00 => [Dentist] 2026-12-30 09:00
      Dentist tomorrow at 07:00 => [Dentist] 2026-12-30 07:00
      Dentist tomorrow at 7:00 => [Dentist] 2026-12-30 07:00
      Dentist tomorrow at 03:00 => [Dentist] 2026-12-30 03:00
      Dentist tomorrow at 20 => [Dentist] 2026-12-30 20:00
      Dentist tomorrow at twenty => again
      Dentist tomorrow at twenty thirty => again
      Dentist tomorrow at 0:30 => [Dentist] 2026-12-30 00:30
      Dentist tomorrow at 24:00 => again
      Dentist tomorrow at half three => again
      Dentist tomorrow at half past seven => [Dentist] 2026-12-30 07:30
      Dentist tomorrow half past three => [Dentist] 2026-12-30 15:30
      Dentist tomorrow quarter to three => [Dentist] 2026-12-30 14:45
      Dentist tomorrow at a quarter to eight => [Dentist] 2026-12-30 07:45
      Dentist tomorrow at a quarter to one => [Dentist] 2026-12-30 12:45
      Dentist tomorrow at quarter to twelve => [Dentist] 2026-12-30 11:45
      Dentist tomorrow at quarter past twelve => [Dentist] 2026-12-30 12:15
      Dentist tomorrow at quarter to 12 at night => [Dentist] 2026-12-30 23:45
      Dentist tomorrow at 10 to 3 => again
      Dentist tomorrow at 5 to 6 => again
      Dentist tomorrow at ten to three => [Dentist] 2026-12-30 14:50
      Dentist tomorrow at five to four => [Dentist] 2026-12-30 15:55
      Dentist tomorrow at five past four => [Dentist] 2026-12-30 16:05
      Dentist tomorrow at five of four => [Dentist] 2026-12-30 15:55
      Dentist tomorrow at three oh five => [Dentist] 2026-12-30 15:05
      Dentist tomorrow at 3 oh 5 => [Dentist] 2026-12-30 15:05
      Dentist tomorrow at nine thirty => [Dentist] 2026-12-30 09:30
      Dentist tomorrow at eleven thirty => [Dentist] 2026-12-30 11:30
      Dentist tomorrow at seven thirty pm => [Dentist] 2026-12-30 19:30
      Dentist tomorrow at 7 30 pm => [Dentist] 2026-12-30 19:30
      Dentist tomorrow at 730 pm => [Dentist] 2026-12-30 19:30
      Dentist tomorrow at 7:30pm => [Dentist] 2026-12-30 19:30
      Dentist tomorrow at 7 P M => [Dentist] 2026-12-30 19:00
      Dentist tomorrow at noon => [Dentist] 2026-12-30 12:00
      Dentist tomorrow at 12 noon => [Dentist] 2026-12-30 12:00
      Dentist tomorrow at 12 => [Dentist] 2026-12-30 12:00
      Dentist tomorrow at 12:30 => [Dentist] 2026-12-30 12:30
      Dentist tomorrow at 12 PM => [Dentist] 2026-12-30 12:00
      Dentist tomorrow at 12 AM => [Dentist] 2026-12-30 00:00
      Dentist tomorrow at 12 midnight => [Dentist] 2026-12-30 00:00
      Dentist tomorrow at midday => [Dentist] 2026-12-30 12:00
      Dentist tomorrow midday => [Dentist] 2026-12-30 12:00
      Dentist tomorrow at lunchtime => time [Dentist at lunchtime]
      Dentist tomorrow at 3ish => [Dentist] 2026-12-30 15:00
      Dentist tomorrow around 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow about 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow by 3 => again
      Dentist tomorrow before 3 => again
      Dentist tomorrow after 3 => again
      Dentist tomorrow after three => again
      Dentist tomorrow after school => time [Dentist after school]
      Dentist tomorrow after school at 3 => [Dentist after school] 2026-12-30 15:00
      Dentist tomorrow starting at 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow, 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow three => [Dentist] 2026-12-30 15:00
      Dentist tomorrow 3 to 4 => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow three to four => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow 3-4 => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow 11 to 1 => [Dentist] 2026-12-30 11:00 to 13:00
      Dentist tomorrow from 11 to 1 => [Dentist] 2026-12-30 11:00 to 13:00
      Dentist tomorrow from 8 to 3 => [Dentist] 2026-12-30 08:00 to 15:00
      Dentist tomorrow from 7 to 9 => [Dentist] 2026-12-30 07:00 to 09:00
      Dentist tomorrow from 6 to 7 => [Dentist] 2026-12-30 18:00 to 19:00
      Dentist tomorrow from 5 to 8 => [Dentist] 2026-12-30 17:00 to 20:00
      Dentist tomorrow from 9 to 12 => [Dentist] 2026-12-30 09:00 to 12:00
      Dentist tomorrow from 9 to noon => [Dentist] 2026-12-30 09:00 to 12:00
      Dentist tomorrow from noon to 2 => [Dentist] 2026-12-30 12:00 to 14:00
      Dentist tomorrow from noon until two => [Dentist] 2026-12-30 12:00 to 14:00
      Dentist tomorrow from 12 to 1 => [Dentist] 2026-12-30 12:00 to 13:00
      Dentist tomorrow from 10 to 11 => [Dentist] 2026-12-30 10:00 to 11:00
      Dentist tomorrow from ten to three => [Dentist] 2026-12-30 10:00 to 15:00
      Dentist tomorrow from 10 to 3 => [Dentist] 2026-12-30 10:00 to 15:00
      Dentist tomorrow evening from 7 to 9 => [Dentist] 2026-12-30 19:00 to 21:00
      Dentist tomorrow morning from 9 to 11 => [Dentist] 2026-12-30 09:00 to 11:00
      Dentist tomorrow from 7 to 9 PM => [Dentist] 2026-12-30 19:00 to 21:00
      Dentist tomorrow from 7 PM to 9 PM => [Dentist] 2026-12-30 19:00 to 21:00
      Dentist tomorrow from 11 PM to 1 => [Dentist] 2026-12-30 23:00 to 2026-12-31 01:00
      Dentist tomorrow from 3 to 4 PM => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow from 11 AM to 1 PM => [Dentist] 2026-12-30 11:00 to 13:00
      Dentist tomorrow from 8 AM to 5 => [Dentist] 2026-12-30 08:00 to 17:00
      Dentist tomorrow from 14 to 16 => [Dentist] 2026-12-30 14:00 to 16:00
      Dentist tomorrow from 14:00 to 16:00 => [Dentist] 2026-12-30 14:00 to 16:00
      Dentist tomorrow from 9 to 17 => [Dentist] 2026-12-30 09:00 to 17:00
      Dentist tomorrow from 3:30 to 4 => [Dentist] 2026-12-30 15:30 to 16:00
      Dentist tomorrow from three thirty to four => [Dentist] 2026-12-30 15:30 to 16:00
      Dentist tomorrow from half past three to four => [Dentist] 2026-12-30 15:30 to 16:00
      Dentist tomorrow from quarter to three to four => [Dentist] 2026-12-30 14:45 to 16:00
      Dentist tomorrow from 3 to quarter past 4 => [Dentist] 2026-12-30 15:00 to 16:15
      Dentist tomorrow from 3 to half past four => [Dentist] 2026-12-30 15:00 to 16:30
      Dentist tomorrow between 3 and 4 => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow at 3 until 4 => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow at 3 till 5 => [Dentist] 2026-12-30 15:00 to 17:00
      Dentist tomorrow until 5 => again
      Dentist tomorrow until 5 PM => again
      Dentist tomorrow from 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at 3 for 90 minutes => [Dentist] 2026-12-30 15:00 to 16:30
      Dentist tomorrow at 3 for two hours => [Dentist] 2026-12-30 15:00 to 17:00
      Dentist tomorrow at 3 for 2 and a half hours => [Dentist] 2026-12-30 15:00 to 17:30
      Dentist tomorrow at 3 for 1.5 hours => [Dentist] 2026-12-30 15:00 to 16:30
      Dentist tomorrow at 3 for an hour => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow for two hours at 3 => [Dentist] 2026-12-30 15:00 to 17:00
      Dentist tomorrow for two hours => time [Dentist]
      Dentist tomorrow at 3 for 1 hour and 30 minutes => [Dentist] 2026-12-30 15:00 to 16:30
      Dentist tomorrow at 3 for 1 hour 30 minutes => [Dentist] 2026-12-30 15:00 to 16:30
      Dentist tomorrow at 3 for a couple of hours => again
      Dentist tomorrow at 3 for 3 days => again
      Dentist at 3 for the kids tomorrow => [Dentist for the kids] 2026-12-30 15:00
      Lunch tomorrow from noon to 2 => [Lunch] 2026-12-30 12:00 to 14:00
      Lunch tomorrow from noon to two => [Lunch] 2026-12-30 12:00 to 14:00
      Lunch from noon until one tomorrow => [Lunch] 2026-12-30 12:00 to 13:00
      Lunch tomorrow noon to one => [Lunch] 2026-12-30 12:00 to 13:00
      Lunch tomorrow from noon to 1:30 => [Lunch] 2026-12-30 12:00 to 13:30
      Lunch tomorrow from noon to 1 PM => [Lunch] 2026-12-30 12:00 to 13:00
      Lunch tomorrow from 12 to 2 => [Lunch] 2026-12-30 12:00 to 14:00
      Party tomorrow from midnight to 2 => [Party] 2026-12-30 00:00 to 02:00
      Party tomorrow from 9 PM to midnight => [Party] 2026-12-30 21:00 to 2026-12-31 00:00
      Lunch at noon for two hours tomorrow => [Lunch] 2026-12-30 12:00 to 14:00
      Dentist tomorrow at 3 PM to 4 => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow at 3 PM until 4 PM => [Dentist] 2026-12-30 15:00 to 16:00
      Dentist tomorrow at 3 and 30 => again
      Dentist tomorrow 3 30 PM => [Dentist] 2026-12-30 15:30
      Dentist tomorrow at 3 15 => [Dentist] 2026-12-30 15:15
      Dentist tomorrow at 10 45 => [Dentist] 2026-12-30 10:45
      Dentist tomorrow at 10 30 AM => [Dentist] 2026-12-30 10:30
      Dentist tomorrow at 1030 => [Dentist] 2026-12-30 10:30
      Dentist tomorrow at 1030 AM => [Dentist] 2026-12-30 10:30
      Dentist tomorrow at 10.30 => [Dentist] 2026-12-30 10:30
      Dentist tomorrow at 10:30 for 30 => again
      Dentist tomorrow at 3 not 4 => again
      Dentist tomorrow at 3 no 4 => again
      Dentist on May 3 from 3 to 5 => [Dentist] 2027-05-03 15:00 to 17:00
      Dentist May 3, 3 to 5 => [Dentist] 2027-05-03 15:00 to 17:00
      Dentist May 3 3 to 5 PM => [Dentist] 2027-05-03 15:00 to 17:00
      Dentist May 3 at 3 to 5 => [Dentist] 2027-05-03 15:00 to 17:00
      Dentist on May 3 3 PM => [Dentist] 2027-05-03 15:00
      Party July 4 4 to 6 => [Party] 2027-07-04 16:00 to 18:00
      Dentist at 3 January 5 => [Dentist] 2027-01-05 15:00
      Dentist at 3 PM January 5 => [Dentist] 2027-01-05 15:00
      Dentist at 10 January 5 => [Dentist] 2027-01-05 10:00
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'titles',
    rows: `
      Meeting in Room 5 tomorrow => [Meeting in Room 5] 2026-12-30
      Meeting in Room 5 tomorrow at 3 => [Meeting in Room 5] 2026-12-30 15:00
      Room 5 tomorrow at three => [Room 5] 2026-12-30 15:00
      Meeting at Room 5 tomorrow => [Meeting at Room 5] 2026-12-30
      Pizza at 6 tomorrow => [Pizza] 2026-12-30 18:00
      Pizza at 6 => [Pizza] 2026-12-29 18:00
      Pizza at Six Flags tomorrow => [Pizza at Six Flags] 2026-12-30
      Lunch with May tomorrow => [Lunch with May] 2026-12-30
      Lunch with May on Friday => [Lunch with May] 2027-01-01
      Lunch with May => day [Lunch with May]
      Lunch with May at noon => [Lunch with May] 2026-12-29 12:00
      Lunch with May 5 people tomorrow => again
      Lunch with April on Friday at noon => [Lunch with April] 2027-01-01 12:00
      Lunch with June tomorrow at noon => [Lunch with June] 2026-12-30 12:00
      Lunch with Augusta tomorrow => [Lunch with Augusta] 2026-12-30
      Second dentist visit tomorrow at three => [Second dentist visit] 2026-12-30 15:00
      Second dentist visit on Friday => [Second dentist visit] 2027-01-01
      First day of school on Monday => [First day of school] 2027-01-04
      First birthday party tomorrow at 3 => [First birthday party] 2026-12-30 15:00
      Sam's third birthday on May 3 => [Sam's third birthday] 2027-05-03
      Third grade concert tomorrow at 7 => [Third grade concert] 2026-12-30 07:00
      Dentist for Sam and Max tomorrow at three => [Dentist for Sam and Max] 2026-12-30 15:00
      Dinner for two tomorrow at seven => [Dinner for two] 2026-12-30 19:00
      Dinner for 4 tomorrow at 7 => [Dinner for 4] 2026-12-30 19:00
      Dinner for 4 at 7 tomorrow => [Dinner for 4] 2026-12-30 19:00
      Dinner at eight with Sam tomorrow => [Dinner with Sam] 2026-12-30 20:00
      Dinner at Mom's tomorrow => [Dinner at Mom's] 2026-12-30
      Dinner at Mom's tomorrow at 6 => [Dinner at Mom's] 2026-12-30 18:00
      Party at 5 Guys tomorrow at 6 => [Party at 5 Guys] 2026-12-30 18:00
      Lunch at Five Guys tomorrow => [Lunch at Five Guys] 2026-12-30
      Lunch at Five Guys tomorrow at noon => [Lunch at Five Guys] 2026-12-30 12:00
      Meet at 7 Eleven tomorrow at 4 => again
      Dinner at 21 Club tomorrow at 8 => [Dinner at 21 Club] 2026-12-30 20:00
      Movie 1917 tomorrow at 8 => [Movie 1917] 2026-12-30 08:00
      See 101 Dalmatians tomorrow at 4 => [See 101 Dalmatians] 2026-12-30 16:00
      Ocean's Eleven tomorrow at 8 => [Ocean's Eleven] 2026-12-30 08:00
      Watch Friday the 13th tomorrow at 8 => again
      Watch Friday Night Lights tomorrow at 8 => again
      Friday night dinner tomorrow at 7 => again
      Good Friday service on March 26 at 6 => [Good Friday service] 2027-03-26 18:00
      Black Friday shopping tomorrow => [Black Friday shopping] 2026-12-30
      Ash Wednesday mass on February 10 at 7 => [Ash Wednesday mass] 2027-02-10 07:00
      Super Bowl Sunday on February 14 => [Super Bowl Sunday] 2027-02-14
      Sunday roast tomorrow at 1 => [Sunday roast] 2026-12-30 13:00
      Sunday brunch at 11 => [Brunch] 2027-01-03 11:00
      Taco Tuesday at 6 => [Taco Tuesday] 2026-12-29 18:00
      Taco Tuesday tomorrow => [Taco Tuesday] 2026-12-30
      Monday meeting on Tuesday at 3 => [Monday meeting] 2026-12-29 15:00
      Monday meeting tomorrow at 3 => [Monday meeting] 2026-12-30 15:00
      Pick up Sam at three from school tomorrow => [Pick up Sam from school] 2026-12-30 15:00
      Pick up Sam from school at three tomorrow => [Pick up Sam from school] 2026-12-30 15:00
      Pick up kids at 3 from 5 Oak Street tomorrow => [Pick up kids from 5 Oak Street] 2026-12-30 15:00
      Flight 123 tomorrow at 6 AM => [Flight 123] 2026-12-30 06:00
      Flight UA 5 tomorrow at 6 => [Flight UA 5] 2026-12-30 18:00
      Flight to Boston tomorrow at 6 => [Flight to Boston] 2026-12-30 18:00
      Flight from Boston tomorrow at 6 => [Flight from Boston] 2026-12-30 18:00
      Drive to Boston tomorrow => [Drive to Boston] 2026-12-30
      Train to Paris at 9 tomorrow => [Train to Paris] 2026-12-30 09:00
      Bus 12 tomorrow at 8 => [Bus 12] 2026-12-30 08:00
      Gate 4 at 5 tomorrow => [Gate 4] 2026-12-30 17:00
      Team A vs Team B tomorrow at 3 => [Team A vs Team B] 2026-12-30 15:00
      Soccer game 2 tomorrow at 3 => [Soccer game 2] 2026-12-30 15:00
      Chapter 3 test tomorrow => [Chapter 3 test] 2026-12-30
      Chapter 3 to 5 test tomorrow => again
      Grade 5 to 7 concert tomorrow at 6 => [Grade 5 to 7 concert] 2026-12-30 18:00
      Math test on chapters 3 to 5 tomorrow => again
      Buy 2 to 3 apples tomorrow => again
      My birthday tomorrow => [My birthday] 2026-12-30
      Our anniversary on May 3 => [Our anniversary] 2027-05-03
      Your turn tomorrow => [Your turn] 2026-12-30
      The dentist tomorrow at three => [The dentist] 2026-12-30 15:00
      Reminder call the bank tomorrow => [Reminder call the bank] 2026-12-30
      Remind me to call the bank tomorrow at 3 => [Remind me to call the bank] 2026-12-30 15:00
      Reminder to call mom tomorrow at 3 => [Reminder to call mom] 2026-12-30 15:00
      Daily standup tomorrow at nine => [Daily standup] 2026-12-30 09:00
      Daily Mail interview tomorrow at 9 => [Daily Mail interview] 2026-12-30 09:00
      Weekly review tomorrow at 9 => [Weekly review] 2026-12-30 09:00
      Time out tomorrow at 9 => [Time out] 2026-12-30 09:00
      Date night on Friday at seven => [Date night] 2027-01-01 19:00
      Date tomorrow at 7 => [Date] 2026-12-30 07:00
      Date with Sam tomorrow at 7 => [Date with Sam] 2026-12-30 07:00
      Save the date for the wedding on May 3 => [Save the date for the wedding] 2027-05-03
      Join us for dinner tomorrow at 7 => [Join us for dinner] 2026-12-30 19:00
      Hi Mom call tomorrow at 7 => [Hi Mom call] 2026-12-30 07:00
      Dear Evan Hansen tomorrow at 7 => [Dear Evan Hansen] 2026-12-30 07:00
      Dear Evan Hansen, tomorrow at 7 => [Dear Evan Hansen] 2026-12-30 07:00
      Hello Dolly, tomorrow at 7 => [Hello Dolly] 2026-12-30 07:00
      Hey Jude concert, Friday at 8 => [Hey Jude concert] 2027-01-01 08:00
      Come to work party tomorrow at 7 => [Come to work party] 2026-12-30 07:00
      Important: call bank tomorrow => [Important: call bank] 2026-12-30
      Note: call bank tomorrow => [Note: call bank] 2026-12-30
      Location scouting tomorrow at 9 => [Location scouting] 2026-12-30 09:00
      Game night at 7 tomorrow => [Game night] 2026-12-30 19:00
      Night shift tomorrow at 6 => [Night shift] 2026-12-30 18:00
      Morning run tomorrow at 7 => [Morning run] 2026-12-30 07:00
      Morning coffee tomorrow at 1 => [Morning coffee] 2026-12-30 13:00
      Afternoon tea tomorrow at 4 => [Afternoon tea] 2026-12-30 16:00
      Afternoon nap tomorrow at 12 => [Afternoon nap] 2026-12-30 12:00
      Evening class tomorrow at 7 => [Evening class] 2026-12-30 19:00
      Evening class tomorrow => [Evening class] 2026-12-30
      Good morning breakfast tomorrow at 9 => [Good morning breakfast] 2026-12-30 09:00
      Dinner tomorrow at noon => [Dinner] 2026-12-30 12:00
      Dinner tomorrow at 12 => [Dinner] 2026-12-30 12:00
      Dinner tomorrow at 11 => [Dinner] 2026-12-30 23:00
      Dinner at 2 tomorrow => [Dinner] 2026-12-30 14:00
      Lunch tomorrow at 11 => [Lunch] 2026-12-30 11:00
      Lunch tomorrow at 1 => [Lunch] 2026-12-30 13:00
      Bedtime story tomorrow at 7 => [Bedtime story] 2026-12-30 19:00
      Night at the museum tomorrow at 10 => [Night at the museum] 2026-12-30 22:00
      Test tomorrow at 10 => [Test] 2026-12-30 10:00
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'more titles',
    rows: `
      Work out at the gym tomorrow at 7 => [Work out at the gym] 2026-12-30 07:00
      Check in to hotel tomorrow at 3 => [Check in to hotel] 2026-12-30 15:00
      Turn the lights on tomorrow => [Turn the lights on] 2026-12-30
      Log in tomorrow at 3 => [Log in] 2026-12-30 15:00
      Pick Sam up from tomorrow => [Pick Sam up] 2026-12-30
      Drop off kids at 8 and pick up at 3 tomorrow => again
      Soccer at 4 and dinner at 6 tomorrow => again
      Add dentist and doctor tomorrow at three => [Dentist and doctor] 2026-12-30 15:00
      Schedule review tomorrow at 9 => [Review] 2026-12-30 09:00
      Add schedule review tomorrow at 9 => [Schedule review] 2026-12-30 09:00
      Add on fitting tomorrow at 9 => [On fitting] 2026-12-30 09:00
      Add event dentist tomorrow at three => [Dentist] 2026-12-30 15:00
      Add an event dentist tomorrow at three => [Dentist] 2026-12-30 15:00
      New event dentist tomorrow at three => [New event dentist] 2026-12-30 15:00
      Create an event called dentist tomorrow at three => [Dentist] 2026-12-30 15:00
      Put dentist on the calendar tomorrow at three => [Dentist] 2026-12-30 15:00
      Put dentist on my calendar for tomorrow at three => [Dentist] 2026-12-30 15:00
      Dentist on my calendar tomorrow at three => [Dentist] 2026-12-30 15:00
      Can you add dentist tomorrow at three please => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at three please => [Dentist] 2026-12-30 15:00
      um dentist tomorrow at three => [Um dentist] 2026-12-30 15:00
      Dentist, tomorrow, at three => [Dentist] 2026-12-30 15:00
      Dentist. Tomorrow at three. => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at three. => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at three? => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at three at 12 Oak Street => [Dentist at 12 Oak Street] 2026-12-30 15:00
      Dentist tomorrow at three at Oak Street => [Dentist at Oak Street] 2026-12-30 15:00
      Dentist tomorrow at three in Boston => [Dentist in Boston] 2026-12-30 15:00
      Dentist tomorrow at three with Dr. Smith => [Dentist with Dr. Smith] 2026-12-30 15:00
      Dentist tomorrow at three for Sam => [Dentist for Sam] 2026-12-30 15:00
      Dentist tomorrow at three to four => [Dentist] 2026-12-30 15:00 to 16:00
      Birthday party for Sam on Saturday from 2 to 4 at the park => [Birthday party for Sam at the park] 2027-01-02 14:00 to 16:00
      Sam turns 5 tomorrow => [Sam turns 5] 2026-12-30
      Sam turns 5 on Friday => [Sam turns 5] 2027-01-01
      Sam is 5 tomorrow => [Sam is 5] 2026-12-30
      Christmas party on December 24 at 5 => [Christmas party] 2027-12-24 17:00
      Christmas party on the 24th of December at 5 => [Christmas party] 2027-12-24 17:00
      Christmas Eve on December 24 => [Christmas Eve] 2027-12-24
      New Year's party on December 31 at 10 => [New Year's party] 2026-12-31 10:00
      New Year's party on December 31 at 10 PM until 2 => [New Year's party] 2026-12-31 22:00 to 2027-01-01 02:00
      New Year's brunch on January 1 at 11 => [New Year's brunch] 2027-01-01 11:00
      Fourth of July party on July 4 => [Fourth of July party] 2027-07-04
      Fourth of July picnic at noon => [Fourth of July picnic] 2027-07-04 12:00
      Cinco de Mayo on May 5 => [Cinco de Mayo] 2027-05-05
      Conference May 3 to May 5 => [Conference] 2027-05-03 to 2027-05-05
      Conference May 3 to 5 at 9 => again
      Conference from May 3 to 5 => [Conference] 2027-05-03 to 2027-05-05
      Conference from December 30 to January 2 => [Conference] 2026-12-30 to 2027-01-02
      Conference December 30 through January 2 => [Conference] 2026-12-30 to 2027-01-02
      Trip from Friday to next Tuesday => [Trip] 2027-01-01 to 2027-01-05
      Trip Friday to Sunday => [Trip] 2027-01-01 to 2027-01-03
      Trip Saturday and Sunday => [Trip] 2027-01-02 to 2027-01-03
      Trip Friday, Saturday and Sunday => again
      Trip from tomorrow to Friday => [Trip] 2026-12-30 to 2027-01-01
      Trip from tomorrow until Friday => [Trip] 2026-12-30 to 2027-01-01
      Trip from today to Friday => [Trip] 2026-12-29 to 2027-01-01
      Trip until Friday => again
      Trip next week => day [Trip]
      Trip for a week => day [Trip]
      Trip tomorrow for a week => [Trip] 2026-12-30 to 2027-01-05
      Trip on Friday for two weeks => [Trip] 2027-01-01 to 2027-01-14
      Vacation from July 3 for two weeks => [Vacation] 2027-07-03 to 2027-07-16
      Vacation on July 3 for 10 days => [Vacation] 2027-07-03 to 2027-07-12
      Vacation July 3 for ten days => [Vacation] 2027-07-03 to 2027-07-12
      Return library books by Friday => again
      Homework due Friday => [Homework due] 2027-01-01
      Homework due on Friday => [Homework due] 2027-01-01
      Pay rent by the 5th => again
      Pay rent on the 1st => [Pay rent] 2027-01-01
      Rent due on the first => [Rent due] 2027-01-01
      Rent on the 1st of the month => [Rent] 2027-01-01
      Rent monthly on the 1st => repeats [Rent monthly on the 1st]
      Rent on the first of every month => repeats [Rent on the first of every month]
      Piano lessons Tuesdays at 4 => repeats [Piano lessons Tuesdays at 4]
      Piano lessons on Tuesdays at 4 => repeats [Piano lessons on Tuesdays at 4]
      Piano weekly on Tuesday at 4 => repeats [Piano weekly on Tuesday at 4]
      Piano Mondays and Wednesdays at 4 => repeats [Piano Mondays and Wednesdays at 4]
      Piano daily at 4 => repeats [Piano daily at 4]
      Piano every other week on Tuesday => repeats [Piano every other week on Tuesday]
      Piano every 2 weeks on Tuesday => repeats [Piano every 2 weeks on Tuesday]
      Piano every morning => repeats [Piano every morning]
      Every breath you take tomorrow at 9 => [Every breath you take] 2026-12-30 09:00
      Birthday yearly on May 3 => repeats [Birthday yearly on May 3]
      Birthday annually on May 3 => repeats [Birthday annually on May 3]
      Soccer weekdays at 4 => repeats [Soccer weekdays at 4]
      Work weekdays at 9 => repeats [Work weekdays at 9]
      Soccer Monday through Friday at 4 => again
      Soccer Monday to Friday => [Soccer] 2027-01-04 to 2027-01-08
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'days of every kind, with a time',
    rows: `
      Dentist next week at 3 => day [Dentist]
      Dentist next week at three => day [Dentist]
      Dentist this weekend at 3 => day [Dentist]
      Dentist next weekend at 3 => day [Dentist]
      Dentist next month at 3 => day [Dentist]
      Dentist in a month at 3 => again
      Dentist in two months at 3 => again
      Dentist in fifteen days at 3 => [Dentist] 2027-01-13 15:00
      Dentist in 15 days at 3 => [Dentist] 2027-01-13 15:00
      Dentist in twenty days at three => [Dentist] 2027-01-18 15:00
      Dentist in a couple of days at 3 => again
      Dentist in a few days at 3 => again
      Dentist two weeks from now at 3 => [Dentist] 2027-01-12 15:00
      Dentist a week from now at 3 => [Dentist] 2027-01-05 15:00
      Dentist a week later at 3 => again
      Dentist on Christmas at 3 => [Dentist] 2027-12-25 15:00
      Dentist on New Year's Day at 11 => [Dentist] 2027-01-01 11:00
      Dentist 5th January at 3 => [Dentist] 2027-01-05 15:00
      Dentist the 5th January at 3 => [Dentist] 2027-01-05 15:00
      Dentist on the 5th of the month at 3 => [Dentist] 2027-01-05 15:00
      Dentist by the 5th at 3 => again
      Dentist on Friday the fifteenth at 3 => [Dentist] 2027-01-15 15:00
      Dentist Friday the 15th at 3 => [Dentist] 2027-01-15 15:00
      Dentist on Tuesday the fifth at three => [Dentist] 2027-01-05 15:00
      Dentist on Thursday the 14th of January at 3 => [Dentist] 2027-01-14 15:00
      Dentist Thursday January 14 at 3 => [Dentist] 2027-01-14 15:00
      Dentist Thursday January the 14th at 3 => [Dentist] 2027-01-14 15:00
      Dentist Thursday, January 14th at 3 => [Dentist] 2027-01-14 15:00
      Dentist at 3 on the 5th => [Dentist] 2027-01-05 15:00
      Dentist at 3 on Friday the 15th => [Dentist] 2027-01-15 15:00
      Dentist at the end of the month at 3 => again
      Dentist after Christmas at 3 => day [Dentist after Christmas]
      Dentist overmorrow at 3 => again
      Dentist tomorow at 3 => [Dentist tomorow] 2026-12-29 15:00
      Dentist 2 morrow at 3 => [Dentist 2 morrow] 2026-12-29 15:00
      Dentist in two hours at 3 => again
      Dentist later today => again
      Dentist later at 3 => again
      Dentist later => again
      Dentist two Fridays from now at 3 => again
      Dentist a week on Friday at 3 => again
      Dentist Friday week at 3 => again
      Dentist a week Friday at 3 => again
      Dentist the following Friday at 3 => again
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'possessive days',
    rows: `
      Friday's dinner at 7 => [Dinner] 2027-01-01 19:00
      Sunday's game at 3 => [Game] 2027-01-03 15:00
      Tomorrow's meeting at 3 => [Meeting] 2026-12-30 15:00
      Tomorrow's dinner with Ann at 7 => [Dinner with Ann] 2026-12-30 19:00
      Tonight's dinner at 7 => [Dinner] 2026-12-29 19:00
      Today's lunch at noon => [Lunch] 2026-12-29 12:00
      Mother's Day brunch on May 9 at 11 => [Mother's Day brunch] 2027-05-09 11:00
      New Year's Day brunch at 11 => [New Year's Day brunch] 2027-01-01 11:00
      Christmas dinner at 5 => day [Christmas dinner]
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'night and morning',
    rows: `
      Flight tomorrow morning at 3 => [Flight] 2026-12-30 03:00
      Flight tomorrow morning at three => [Flight] 2026-12-30 03:00
      Flight Friday morning at 2 => [Flight] 2027-01-01 02:00
      Flight Friday morning at 1:30 => [Flight] 2027-01-01 01:30
      Flight tomorrow at 3 in the morning => [Flight] 2026-12-30 03:00
      Flight tomorrow morning at 12:30 => again
      Flight tomorrow morning at 5 => [Flight] 2026-12-30 05:00
      Flight tomorrow morning at 4 => [Flight] 2026-12-30 04:00
      Party tonight at 12 => [Party] 2026-12-30 00:00
      Party tonight at one => [Party] 2026-12-30 01:00
      Party Friday night at 12 => [Party] 2027-01-02 00:00
      Party Friday night at midnight => [Party] 2027-01-02 00:00
      Party on Saturday night at 1 => [Party] 2027-01-03 01:00
      Party Friday night at 2 => [Party] 2027-01-02 02:00
      Party tomorrow night at 12:30 => [Party] 2026-12-31 00:30
      Party tomorrow at 12 at night => again
      Party on Saturday at 1 at night => again
      Party tonight from 8 to 12 => [Party] 2026-12-29 20:00 to 2026-12-30 00:00
      Party tonight from 8 to midnight => [Party] 2026-12-29 20:00 to 2026-12-30 00:00
      Party tomorrow night from 10 to 2 => [Party] 2026-12-30 22:00 to 2026-12-31 02:00
      Party tomorrow night from 12 to 2 => [Party] 2026-12-31 00:00 to 02:00
      Feed the baby tonight at 3 => [Feed the baby] 2026-12-30 03:00
      Feed the baby at 3 in the night => again
      Feed the baby at 2 AM => day [Feed the baby]
      Feed the baby tonight at 2 AM => [Feed the baby] 2026-12-30 02:00
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'lengths and ranges',
    rows: `
      Vacation on July 3 for two weeks => [Vacation] 2027-07-03 to 2027-07-16
      Vacation from Saturday for two weeks => [Vacation] 2027-01-02 to 2027-01-15
      Trip on Friday for a week => [Trip] 2027-01-01 to 2027-01-07
      Trip tomorrow for the week => again
      Trip tomorrow for two nights => [Trip] 2026-12-30 to 2027-01-01
      Trip Friday for the weekend => again
      Camp tomorrow for five days => [Camp] 2026-12-30 to 2027-01-03
      Camp Monday through Friday => [Camp] 2027-01-04 to 2027-01-08
      Camp Monday to Friday => [Camp] 2027-01-04 to 2027-01-08
      Soccer camp Monday through Friday => [Soccer camp] 2027-01-04 to 2027-01-08
      Camp Monday until Friday => [Camp] 2027-01-04 to 2027-01-08
      Camp Tuesday through Thursday at 9 => again
      Trip Friday through Sunday => [Trip] 2027-01-01 to 2027-01-03
      Trip Saturday to Tuesday => [Trip] 2027-01-02 to 2027-01-05
      Trip Thursday or Friday => again
      Camp on Monday through Friday => [Camp] 2027-01-04 to 2027-01-08
      Camp on Monday and Tuesday => [Camp] 2027-01-04 to 2027-01-05
      Camp Monday and Tuesday => [Camp] 2027-01-04 to 2027-01-05
      Camp from Monday through Friday => [Camp] 2027-01-04 to 2027-01-08
      Camp, Monday through Friday => [Camp] 2027-01-04 to 2027-01-08
      Camp tomorrow through Friday => [Camp] 2026-12-30 to 2027-01-01
      Camp today and tomorrow => [Camp] 2026-12-29 to 2026-12-30
      Camp tomorrow and Friday => again
      Camp tomorrow, Friday => again
      Camp Monday, Tuesday => again
      Camp January 4 and 5 => again
      Camp January 4 and January 5 => [Camp] 2027-01-04 to 2027-01-05
      Camp January 4 through 8 => [Camp] 2027-01-04 to 2027-01-08
      Camp January 4 to 8 => [Camp] 2027-01-04 to 2027-01-08
      Camp January 4 until 8 => again
      Camp January 4 till the 8th => [Camp] 2027-01-04 to 2027-01-08
      Camp January 4 through the 8th => [Camp] 2027-01-04 to 2027-01-08
      Camp January 4th through 8th => [Camp] 2027-01-04 to 2027-01-08
      Camp from the 4th to the 8th => [Camp] 2027-01-04 to 2027-01-08
      Camp on the 4th through the 8th => [Camp] 2027-01-04 to 2027-01-08
      Camp on the 4th to the 8th => [Camp] 2027-01-04 to 2027-01-08
      Camp on January 4 to the 8 => again
      Camp from January 4 till January 8 => [Camp] 2027-01-04 to 2027-01-08
      Camp the 4th through the 8th at 9 => again
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'repeats',
    rows: `
      Take pills daily at 9 PM => repeats [Take pills daily at 9 PM]
      Piano Tuesdays at 4 => repeats [Piano Tuesdays at 4]
      Piano on Tuesday and Thursday at 4 => again
      Piano Tuesday and Thursday at 4 => again
      Trash weekly on Monday => repeats [Trash weekly on Monday]
      Trash on Monday weekly => repeats [Trash on Monday weekly]
      Rent on the 1st monthly => repeats [Rent on the 1st monthly]
      Birthday on May 3 every year => repeats [Birthday on May 3 every year]
      Work weekdays at 5 => repeats [Work weekdays at 5]
      Church Sundays at 10 => repeats [Church Sundays at 10]
      Church on Sunday at 10 every week => repeats [Church on Sunday at 10 every week]
      Church each Sunday at 10 => repeats [Church each Sunday at 10]
      Church all Sundays at 10 => repeats [Church all Sundays at 10]
      Trash biweekly on Monday => repeats [Trash biweekly on Monday]
      Pills twice a day at 9 => repeats [Pills twice a day at 9]
      Pills once a week on Friday => repeats [Pills once a week on Friday]
      Pills nightly at 9 => repeats [Pills nightly at 9]
      Stretch hourly tomorrow => repeats [Stretch hourly tomorrow]
      Yoga Mon Wed Fri at 6 => again
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'numbers in titles',
    rows: `
      Formula 1 on Sunday at 3 => [Formula 1] 2027-01-03 15:00
      5K run on Saturday at 8 => [5K run] 2027-01-02 08:00
      10K run on Saturday at 8 => [10K run] 2027-01-02 08:00
      1 on 1 with Sam tomorrow at 3 => [1 on 1 with Sam] 2026-12-30 15:00
      One on one with Sam tomorrow at three => [One on one with Sam] 2026-12-30 15:00
      Two hour meeting tomorrow at 3 => [Two hour meeting] 2026-12-30 15:00 to 17:00
      Sam's 5th birthday on May 3 => [Sam's 5th birthday] 2027-05-03
      Grandma's 80th on May 3 => [Grandma's 80th] 2027-05-03
      Party at 7 Oak Lane tomorrow at 6 => [Party at 7 Oak Lane] 2026-12-30 18:00
      Party at 7 Oak tomorrow at 6 => [Party at 7 Oak] 2026-12-30 18:00
      Pizza at 6 with 5 friends tomorrow => [Pizza with 5 friends] 2026-12-30 18:00
      Class of 95 reunion tomorrow at 7 => [Class of 95 reunion] 2026-12-30 07:00
      Boeing 737 tour tomorrow at 9 => [Boeing 737 tour] 2026-12-30 09:00
      Meeting at Pier 39 tomorrow at 9 => [Meeting at Pier 39] 2026-12-30 09:00
      Meeting at Studio 54 tomorrow => [Meeting at Studio 54] 2026-12-30
      Pick up at Terminal 2 tomorrow at 5 => [Pick up at Terminal 2] 2026-12-30 17:00
      Lunch at Two Sisters tomorrow => [Lunch at Two Sisters] 2026-12-30
      Lunch at Two Sisters on Friday => [Lunch at Two Sisters] 2027-01-01
      Dinner at Eleven Madison Park on Friday => [Dinner at Eleven Madison Park] 2027-01-01
      Dinner at One Market on Friday => [Dinner at One Market] 2027-01-01
      Meeting at One World Trade Center tomorrow => [Meeting at One World Trade Center] 2026-12-30
      Dinner at Four Seasons on Friday => [Dinner at Four Seasons] 2027-01-01
      Playdate at Three Oaks Park on Saturday => [Playdate at Three Oaks Park] 2027-01-02
      Playdate at the park on Saturday => [Playdate at the park] 2027-01-02
      Hike at Seven Falls on Saturday => [Hike at Seven Falls] 2027-01-02
      Birthday at Nine Pins on Saturday => [Birthday at Nine Pins] 2027-01-02
      Trip from Six Flags on Saturday => [Trip from Six Flags] 2027-01-02
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'all day, said',
    rows: `
      Dentist tomorrow all day => [Dentist] 2026-12-30
      All day meeting tomorrow => [Meeting] 2026-12-30
      Vacation on Friday, all day => [Vacation] 2027-01-01
      Party tomorrow evening, all day => again
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'answers to a question',
    rows: `
      Dentist in two hours, today => [Dentist] 2026-12-29 12:00
      Dentist, Friday => [Dentist] 2027-01-01
      Dentist, on Friday => [Dentist] 2027-01-01
      Dentist, it's on Friday => [Dentist] 2027-01-01
      Dentist, Friday at 3 => [Dentist] 2027-01-01 15:00
      Dentist, the 5th => [Dentist] 2027-01-05
      Dentist, the fifth => [Dentist] 2027-01-05
      Dentist, January 5th => [Dentist] 2027-01-05
      Dentist, next week => day [Dentist]
      Dentist, next week, Monday => [Dentist] 2027-01-04
      Dentist at 9 AM, tomorrow => [Dentist] 2026-12-30 09:00
      Dentist at 9 AM, Friday the 15th => [Dentist] 2027-01-15 09:00
      Party tonight, 8 => [Party] 2026-12-29 20:00
      Party tonight, eight => [Party] 2026-12-29 20:00
      Party tonight, 8 PM => [Party] 2026-12-29 20:00
      Party tonight, at 8 o'clock => [Party] 2026-12-29 20:00
      Party tonight, 8:30 => [Party] 2026-12-29 20:30
      Party tonight, from 8 to 11 => [Party] 2026-12-29 20:00 to 23:00
      Party tonight, 8 to 11 => [Party] 2026-12-29 20:00 to 23:00
      Party tomorrow evening, half past seven => [Party] 2026-12-30 19:30
      Party tomorrow evening, noon => again
      tomorrow at three, dentist => [Dentist] 2026-12-30 15:00
      tomorrow at three, the dentist => [The dentist] 2026-12-30 15:00
      tomorrow at three, my dentist => [My dentist] 2026-12-30 15:00
      tomorrow at three, call Sam at work => [Call Sam at work] 2026-12-30 15:00
      tomorrow at three, Two Sisters => [Two Sisters] 2026-12-30 15:00
      tomorrow at three, 5K run => [5K run] 2026-12-30 15:00
      on Friday, taco night => [Taco night] 2027-01-01
      on Friday, Monday meeting => again
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'hours said with a part',
    rows: `
      Flight at 3 tomorrow morning => [Flight] 2026-12-30 03:00
      Pick up Sam at 1 in the morning tomorrow => [Pick up Sam] 2026-12-30 01:00
      Medicine tonight at 12:30 => [Medicine] 2026-12-30 00:30
      New Year's Eve party on Thursday night from 9 to 1 => [New Year's Eve party] 2026-12-31 21:00 to 2027-01-01 01:00
      Party on Thursday from 9 to 1 => [Party] 2026-12-31 09:00 to 13:00
      Party on Thursday from 9 to 1 in the evening => again
      Sleepover on Friday from 6 PM to 9 AM => [Sleepover] 2027-01-01 18:00 to 2027-01-02 09:00
      Sleepover from Friday at 6 PM to Saturday at 9 AM => again
      Sleepover Friday 6 PM to Saturday 9 AM => again
      Night shift tomorrow from 10 to 6 => [Night shift] 2026-12-30 22:00 to 2026-12-31 06:00
      Night shift tomorrow from 11 PM to 7 => [Night shift] 2026-12-30 23:00 to 2026-12-31 07:00
      Breakfast tomorrow at 7 to 8 => [Breakfast] 2026-12-30 07:00 to 08:00
      Breakfast tomorrow from 11 to 1 => [Breakfast] 2026-12-30 11:00 to 13:00
      Dinner tomorrow from 5 to 7 => [Dinner] 2026-12-30 17:00 to 19:00
      Dinner tomorrow from 6 to 7:30 => [Dinner] 2026-12-30 18:00 to 19:30
      Dinner tomorrow from 12 to 1 => [Dinner] 2026-12-30 12:00 to 13:00
      Lunch tomorrow from 11:30 to 12:30 => [Lunch] 2026-12-30 11:30 to 12:30
      Lunch tomorrow at 12:30 => [Lunch] 2026-12-30 12:30
      Meeting tomorrow from 9 to 10:30 and lunch => [Meeting and lunch] 2026-12-30 09:00 to 10:30
      School tomorrow from 8 to 2:30 => [School] 2026-12-30 08:00 to 14:30
      Work tomorrow from 9 to 5 => [Work] 2026-12-30 09:00 to 17:00
      Work tomorrow from 7 to 3 => [Work] 2026-12-30 07:00 to 15:00
      Practice tomorrow from 6:30 to 8 => [Practice] 2026-12-30 18:30 to 20:00
      Practice tomorrow at 6:30 => [Practice] 2026-12-30 18:30
      Practice tomorrow from 7 to 8:30 => [Practice] 2026-12-30 07:00 to 08:30
      Practice tomorrow at 7 => [Practice] 2026-12-30 07:00
      Movie tomorrow at 7 => [Movie] 2026-12-30 07:00
      Concert tomorrow at 8 => [Concert] 2026-12-30 08:00
      Game on Friday at 7 => [Game] 2027-01-01 07:00
      Back to school night on Friday at 7 => [Back to school night] 2027-01-01 19:00
      Parents evening tomorrow at 7 => [Parents evening] 2026-12-30 19:00
      Happy hour tomorrow at 5 => [Happy hour] 2026-12-30 17:00
      Sunset cruise tomorrow at 7 => [Sunset cruise] 2026-12-30 07:00
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'other sentences',
    rows: `
      Dentist tomorrow at 3 PM Eastern => again
      Call with London tomorrow at 3 PM London time => again
      Dentist tomorrow at 3 p.m. sharp => [Dentist] 2026-12-30 15:00
      Dentist tomorrow, 3 p.m., Main Street => [Dentist Main Street] 2026-12-30 15:00
      Dentist at three on Friday, not Thursday => again
      Dentist tomorrow no wait Friday at 3 => again
      Take out the trash tonight => time [Take out the trash]
      Take out the trash tonight at 7 => [Take out the trash] 2026-12-29 19:00
      Clean the house this morning => time [Clean the house]
      Clean the house this weekend => day [Clean the house]
      Buy milk today => [Buy milk] 2026-12-29
      Mom's visit from the 3rd to the 7th => [Mom's visit] 2027-01-03 to 2027-01-07
      Mom's visit from January 3rd to the 7th => [Mom's visit] 2027-01-03 to 2027-01-07
      Mom's visit from Sunday to Thursday => [Mom's visit] 2027-01-03 to 2027-01-07
      Mom's visit Sunday to Thursday => [Mom's visit] 2027-01-03 to 2027-01-07
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'everyday sentences',
    rows: `
      Hi Sam, lunch tomorrow at noon => [Hi Sam, lunch] 2026-12-30 12:00
      Dear John letter tomorrow => [Dear John letter] 2026-12-30
      My birthday on May 3 => [My birthday] 2027-05-03
      Thank you party tomorrow at 3 => [Thank you party] 2026-12-30 15:00
      Sign up for camp tomorrow => [Sign up for camp] 2026-12-30
      Kids stay over on Friday => [Kids stay over] 2027-01-01
      Mom's coming over tomorrow => [Mom's coming over] 2026-12-30
      Dad's shift ends tomorrow at 3 => [Dad's shift ends] 2026-12-30 15:00
      Church service on Sunday at 10 and lunch at noon => again
      Soccer practice on Friday at four thirty until six => [Soccer practice] 2027-01-01 16:30 to 18:00
      Soccer practice Friday 4:30 to 6 => [Soccer practice] 2027-01-01 16:30 to 18:00
      Recital Saturday at 2 PM => [Recital] 2027-01-02 14:00
      Dentist appointment for Leo on January 12th at 9:15 AM => [Dentist appointment for Leo] 2027-01-12 09:15
      Dentist appointment for Leo on January 12 at 9:15 => [Dentist appointment for Leo] 2027-01-12 09:15
      PTA meeting next Thursday at 6:30 PM => [PTA meeting] 2027-01-07 18:30
      Vet on Monday at 11 => [Vet] 2027-01-04 11:00
      Haircut on Wednesday at 1 => [Haircut] 2026-12-30 13:00
      Haircut Wednesday at 1:15 => [Haircut] 2026-12-30 13:15
      School concert on the 14th at 6 => [School concert] 2027-01-14 18:00
      Parent teacher conference on February 3rd from 5:30 to 6 => [Parent teacher conference] 2027-02-03 17:30 to 18:00
      Grandma arrives on Saturday => [Grandma arrives] 2027-01-02
      Mia's sleepover on Friday at 5 => [Mia's sleepover] 2027-01-01 17:00
      Movie night on Saturday at 7:30 => [Movie night] 2027-01-02 19:30
      Oil change on Thursday at 8 AM => [Oil change] 2026-12-31 08:00
      Game against Lincoln High on Saturday at 9 => [Game against Lincoln High] 2027-01-02 09:00
      Lunch with Grandma on Sunday at 12:30 => [Lunch with Grandma] 2027-01-03 12:30
      Pick up the cake on Saturday at 10 AM => [Pick up the cake] 2027-01-02 10:00
      No school on Monday => [No school] 2027-01-04
      Trash day on Thursday => [Trash day] 2026-12-31
      Date night Saturday at 8 => [Date night] 2027-01-02 20:00
      Dentist, on the 5th => [Dentist] 2027-01-05
      Dentist, the 5th of January => [Dentist] 2027-01-05
      Dentist, 5th => [Dentist] 2027-01-05
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'more everyday sentences',
    rows: `
      Dentist tomorrow 3 - 4 PM => [Dentist] 2026-12-30 15:00 to 16:00
      Call Sam at 555-1234 tomorrow at 3 => again
      Call 555-1234 tomorrow => again
      Dentist tomorrow at three and five thirty => again
      Dentist tomorrow from three to ten past four => [Dentist] 2026-12-30 15:00 to 16:10
      Dinner with Ann and Bo tomorrow night at 7 => [Dinner with Ann and Bo] 2026-12-30 19:00
      Tomorrow's dinner with Ann => [Dinner with Ann] 2026-12-30
      Take Sam to Friday's game at 7 => [Take Sam to game] 2027-01-01 07:00
      Friday's game => [Game] 2027-01-01
      This Friday's recital at 6 => [Recital] 2027-01-01 18:00
      Christmas Eve dinner at 6 => [Christmas Eve dinner] 2027-12-24 18:00
      Christmas dinner tomorrow at 5 => [Christmas dinner] 2026-12-30 17:00
      Dentist on Christmas morning at 9 => [Dentist] 2027-12-25 09:00
      Dentist the day after Christmas => again
      Dentist before Christmas at 3 => day [Dentist before Christmas]
      Halloween party at 7 => day [Halloween party]
      Party on Halloween at 7 => [Party] 2027-10-31 07:00
      Easter lunch at noon => day [Easter lunch]
      Mother's Day brunch at 11 => day [Mother's Day brunch]
      Dentist on Easter => day [Dentist on Easter]
      Dentist on Easter, March 28 => [Dentist on Easter] 2027-03-28
      Trip next month => day [Trip]
      Trip next month, the 5th => [Trip] 2027-01-05
      Dentist this weekend, Saturday at 3 => [Dentist] 2027-01-02 15:00
      Dentist next weekend on Sunday => [Dentist] 2027-01-10
      Soccer practice at the park on Saturday morning at nine => [Soccer practice at the park] 2027-01-02 09:00
      Soccer practice Saturday morning => time [Soccer practice]
      Meeting at 3 in Room 5 tomorrow => [Meeting in Room 5] 2026-12-30 15:00
      Meeting tomorrow at 3 in room five => [Meeting in room five] 2026-12-30 15:00
      Dentist at three downtown tomorrow => again
      Dinner at seven mom's house tomorrow => again
      Lunch at two sisters tomorrow => again
      Lunch at Two Sisters at noon tomorrow => [Lunch at Two Sisters] 2026-12-30 12:00
      At Two Sisters tomorrow lunch => [At Two Sisters lunch] 2026-12-30
      Three o'clock dentist tomorrow => [Dentist] 2026-12-30 15:00
      Dentist at 3 o'clock tomorrow afternoon => [Dentist] 2026-12-30 15:00
      Dentist tomorrow in the afternoon at 3 => [Dentist] 2026-12-30 15:00
      Dentist in the afternoon tomorrow at 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at 3 PM in the morning => again
      Party tonight at 11 PM => [Party] 2026-12-29 23:00
      Party tonight at 2 AM => [Party] 2026-12-30 02:00
      Party tonight at 9 AM => again
      Party tomorrow night => time [Party]
      Party tonight at 10 => [Party] 2026-12-29 22:00
      Party Friday evening at 1 => again
      Movie night Friday at 12 => again
      Party on December 31 from 9 PM to midnight => [Party] 2026-12-31 21:00 to 2027-01-01 00:00
      Party tonight until midnight => again
      Party tonight from 8 until midnight => [Party] 2026-12-29 20:00 to 2026-12-30 00:00
      Fireworks at midnight => [Fireworks] 2026-12-30 00:00
      Wake Sam at 6 in the morning => day [Wake Sam]
      Wake Sam at 6 AM tomorrow => [Wake Sam] 2026-12-30 06:00
      Dentist the 32nd => again
      Dentist on the 31st of February => again
      Dentist Friday the 14th => again
      Dentist Friday January 15 => [Dentist] 2027-01-15
      Dentist on the 5th or 6th => again
      Dentist on the 5th and 6th => again
      Camp on the 5th and 6th => again
      Camp from the 28th to the 2nd => [Camp] 2027-01-28 to 2027-02-02
      Camp July 6 to 10 => [Camp] 2027-07-06 to 2027-07-10
      Camp July 6-10 => [Camp] 2027-07-06 to 2027-07-10
      Camp July 6 through the 10th => [Camp] 2027-07-06 to 2027-07-10
      Camp July 6 and 7 => again
      Camp for three days starting Friday => [Camp] 2027-01-01 to 2027-01-03
      Camp Friday for the weekend => again
      Camp Friday for 3 nights => [Camp] 2027-01-01 to 2027-01-04
      Two hour meeting tomorrow => time [Two hour meeting]
      30 minute call tomorrow at 3 => [30 minute call] 2026-12-30 15:00 to 15:30
      Three day trip on Friday => [Three day trip] 2027-01-01 to 2027-01-03
      Meeting for two tomorrow at 3 => again
      Meeting at 3 for 2 tomorrow => again
      Pick up 2 kids at 3 tomorrow => [Pick up 2 kids] 2026-12-30 15:00
      Movie for 2 hours tomorrow at 3 => [Movie] 2026-12-30 15:00 to 17:00
      Workout for 45 minutes tomorrow at 6 AM => [Workout] 2026-12-30 06:00 to 06:45
      Dentist tomorrow at 3 for 15 minutes => [Dentist] 2026-12-30 15:00 to 15:15
      Dentist a quarter past nine tomorrow => [Dentist] 2026-12-30 09:15
      Dentist tomorrow at 9 a.m. => [Dentist] 2026-12-30 09:00
      Dentist tomorrow at 9 am with Dr. Lee => [Dentist with Dr. Lee] 2026-12-30 09:00
      Weekly trash on Monday => repeats [Weekly trash on Monday]
      Weekly trash tomorrow => [Weekly trash] 2026-12-30
      Daily walk at 5 => repeats [Daily walk at 5]
      Read the Daily Mail tomorrow => [Read the Daily Mail] 2026-12-30
      Monthly report on Friday => [Monthly report] 2027-01-01
      Trash Monday every week => repeats [Trash Monday every week]
      Trash every Monday => repeats [Trash every Monday]
      Yoga three times a week => repeats [Yoga three times a week]
      Yoga on Wed at 6 => [Yoga] 2026-12-30 18:00
      Swim lessons Saturdays => repeats [Swim lessons Saturdays]
      Vitamins every 8 hours => repeats [Vitamins every 8 hours]
      Pills every two days => repeats [Pills every two days]
      Sam's birthday on January 12 => [Sam's birthday] 2027-01-12
      Sam's birthday => day [Sam's birthday]
      Our anniversary is May 3 => [Our anniversary] 2027-05-03
      The party is on Friday at 7 => [The party] 2027-01-01 07:00
      The party starts at 7 on Friday => [The party starts] 2027-01-01 07:00
      It's my turn tomorrow => [It's my turn] 2026-12-30
      Dentist on my birthday at 3 => day [Dentist on my birthday]
      Dentist at the weekend => day [Dentist]
      Dentist sometime next week => again
      Dentist later this week => again
      Dentist soon => again
      Dentist early next week => again
      Dentist late tomorrow => again
      Dentist tomorrow evening at 8 with Sam and Max => [Dentist with Sam and Max] 2026-12-30 20:00
      Dentist Tuesday or Wednesday at 3 => again
      Dentist at 3 or 4 tomorrow => again
      Dentist at 3 or 4 PM tomorrow => again
      Dentist tomorrow at 3 or so => again
      Dentist tomorrow at around 3 => [Dentist] 2026-12-30 15:00
      Dentist tomorrow at about half past 3 => [Dentist] 2026-12-30 15:30
      Dentist tomorrow not before 3 => again
      Flight at 6:05 AM on January 9 => [Flight] 2027-01-09 06:05
      Flight at 6 05 AM on January 9 => [Flight] 2027-01-09 06:05
      Train at 18:42 tomorrow => [Train] 2026-12-30 18:42
      Dentist 12/30 3pm => [Dentist] 2026-12-30 15:00
      Dentist 12/30 at 3 => [Dentist] 2026-12-30 15:00
      Dentist 2027-01-05 at 3 => [Dentist] 2027-01-05 15:00
      Dentist January 5 => [Dentist] 2027-01-05
      Dentist January => day [Dentist January]
      Dentist in January => again
      Dentist in May => again
      Trip in the summer => again
      Dentist mid January => again
      Log on tomorrow at 9 => [Log on] 2026-12-30 09:00
      Log on at 3 => day [Log on]
      Put the bins out tonight at 8 => [Put the bins out] 2026-12-29 20:00
      Take the trash out on Monday morning => time [Take the trash out]
      Check in at 3 on Friday => [Check in] 2027-01-01 15:00
      Sign up for 5K tomorrow => [Sign up for 5K] 2026-12-30
      Run 5 miles tomorrow at 7 => [Run 5 miles] 2026-12-30 07:00
      Run 5 miles at 7 tomorrow => [Run 5 miles] 2026-12-30 07:00
      Play 18 holes Saturday at 8 => [Play 18 holes] 2027-01-02 08:00
      Read 20 minutes tomorrow => again
      Read for 20 minutes tomorrow at 8 => [Read] 2026-12-30 08:00 to 08:20
      Buy 12 eggs tomorrow => [Buy 12 eggs] 2026-12-30
      Order for 12 people tomorrow => [Order for 12 people] 2026-12-30
      Party for 12 tomorrow at 3 => again
      Pay 50 dollars tomorrow => [Pay 50 dollars] 2026-12-30
      Meeting about Q3 tomorrow at 3 => [Meeting about Q3] 2026-12-30 15:00
      Apollo 11 movie tomorrow at 7 => [Apollo 11 movie] 2026-12-30 07:00
      Bus at 7 to school tomorrow => [Bus to school] 2026-12-30 07:00
      Bus to 5th Avenue tomorrow at 7 => [Bus to 5th Avenue] 2026-12-30 07:00
      Meet on 5th Avenue tomorrow at 7 => [Meet on 5th Avenue] 2026-12-30 07:00
      Meet on 5th tomorrow at 7 => again
      Meet at 5th and Main tomorrow at 7 => again
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'odd and incomplete sentences',
    rows: `
      Movie two nights a week => repeats [Movie two nights a week]
      Feed the baby at 2 AM at night tomorrow => [Feed the baby] 2026-12-30 02:00
      Dentist tomorrow at 7 PM in the evening => [Dentist] 2026-12-30 19:00
      Dentist in May at 3 => again
      Dentist on the 32nd at 3 => again
      1 on 1 with Sam at 3 => [1 on 1 with Sam] 2026-12-29 15:00
      Two hour meeting at 3 => [Two hour meeting] 2026-12-29 15:00 to 17:00
      Christmas dinner at 5, December 25 => [Christmas dinner] 2027-12-25 17:00
      Christmas dinner, tomorrow at 5 => [Christmas dinner] 2026-12-30 17:00
      The 100th day of school tomorrow => [The 100th day of school] 2026-12-30
      Fall festival on Saturday at 3 => [Fall festival] 2027-01-02 15:00
      Fall festival in October => again
      Spring break from March 20 to March 28 => [Spring break] 2027-03-20 to 2027-03-28
      Summer camp on July 6 => [Summer camp] 2027-07-06
      Halloween party at 7, October 30 => [Halloween party] 2027-10-30 07:00
      Dentist at 3, tomorrow => [Dentist] 2026-12-30 15:00
      Dentist at 3 tomorrow, PM => again
      Dentist tomorrow at 9, no, 10 => again
      Dentist at 3 PM Tuesday January 12 => [Dentist] 2027-01-12 15:00
      Dentist from now until 5 => again
      Work from home tomorrow => [Work from home] 2026-12-30
      Work from 9 on Monday => [Work] 2027-01-04 09:00
      Lights out at 9 tonight => [Lights out] 2026-12-29 21:00
      Movie at home at 8 tonight => [Movie at home] 2026-12-29 20:00
      Sam to the dentist tomorrow at 3 => [Sam to the dentist] 2026-12-30 15:00
      Take Sam to 3 appointments tomorrow => [Take Sam to 3 appointments] 2026-12-30
      Dentist tomorrow at 3 in the afternoon for Sam => [Dentist for Sam] 2026-12-30 15:00
      Dentist tomorrow at 3 at the mall for 2 hours => [Dentist at the mall] 2026-12-30 15:00 to 17:00
      Dinner party for 8 at 7 tomorrow => [Dinner party for 8] 2026-12-30 19:00
      Dinner party for 8 tomorrow => [Dinner party for 8] 2026-12-30
      Dinner party at 8 for 8 tomorrow => [Dinner party for 8] 2026-12-30 20:00
      Lunch tomorrow at 12 for 6 => [Lunch for 6] 2026-12-30 12:00
      Lunch tomorrow at 12 for 6 people => [Lunch for 6 people] 2026-12-30 12:00
      A => day
      at 3 => title
      tomorrow => title
      tomorrow at 3 => title
      5 => title
      dentist => day [Dentist]
      Dentist at 25 => again
      Dentist at 25 tomorrow => again
      Dentist tomorrow at 13:75 => again
      Dentist at 3 PM PM tomorrow => again
      Dentist tomorrow night => time [Dentist]
      Dentist tomorrow night, 1 => [Dentist] 2026-12-31 01:00
      Dentist on Tuesday => [Dentist] 2026-12-29
      Dentist on Tuesday night at 9 => [Dentist] 2026-12-29 21:00
      Dentist on Tuesday morning at 9 => [Dentist] 2027-01-05 09:00
      Dentist on Tuesday morning at 11 => [Dentist] 2026-12-29 11:00
      Dentist this morning at 9 => [Dentist] 2026-12-29 09:00
      Sam's 5th => day [Sam's 5th]
      Sam's 5 o'clock class tomorrow => [Sam's class] 2026-12-30 17:00
      The 5 o'clock class tomorrow => [The class] 2026-12-30 17:00
      4 o'clock tea on Sunday => [Tea] 2027-01-03 16:00
      Pick up at the 5 and dime tomorrow => again
      Dentist at 3 tomorrow, afternoon => [Dentist] 2026-12-30 15:00
      Dentist at 3 tomorrow, in the afternoon => [Dentist] 2026-12-30 15:00
      Dentist tomorrow, afternoon => time [Dentist]
      Dentist tomorrow, in the afternoon => time [Dentist]
      Movie tomorrow evening at 8 with popcorn => [Movie with popcorn] 2026-12-30 20:00
      Bake cookies on Friday, morning => time [Bake cookies]
      What I am doing tomorrow => [What I am doing] 2026-12-30
    `,
  },
  {
    said: '2026-12-29 10:00',
    about: 'more dates, lengths and names',
    rows: `
      Water the plants every 3 days => repeats [Water the plants every 3 days]
      Garbage night Mondays => repeats [Garbage night Mondays]
      Church on Sundays => repeats [Church on Sundays]
      Book club first Thursday of every month => repeats [Book club first Thursday of every month]
      Book club the first Thursday of the month at 7 => [Book club] 2027-01-07 07:00
      Haircut in 6 weeks => [Haircut] 2027-02-09
      Haircut six weeks from Tuesday at 10 => [Haircut] 2027-02-09 10:00
      Haircut in a week and a half => again
      Dentist in three weeks on Tuesday at 4 => again
      Dentist three weeks from tomorrow => [Dentist] 2027-01-20
      Dentist Monday after next at 3 => again
      Dentist the Monday after Christmas => again
      Dentist Monday the 4th at 3 => [Dentist] 2027-01-04 15:00
      Dentist Monday January 4th at 3:15 PM => [Dentist] 2027-01-04 15:15
      Dentist on Monday 4 January => [Dentist] 2027-01-04
      Dentist on 4 Jan => [Dentist] 2027-01-04
      Dentist on Jan 4th => [Dentist] 2027-01-04
      Dentist Jan. 4 at 3 => [Dentist] 2027-01-04 15:00
      Dentist on the 4th of Jan at 3 => [Dentist] 2027-01-04 15:00
      Dentist on the 4th at 3 => [Dentist] 2027-01-04 15:00
      Dentist at 3 on the 4th => [Dentist] 2027-01-04 15:00
      Dentist 3 PM on the 4th => [Dentist] 2027-01-04 15:00
      Dentist on the 1st => [Dentist] 2027-01-01
      Dentist on the 29th => [Dentist] 2026-12-29
      Dentist on the 28th => [Dentist] 2027-01-28
      Dentist on the thirty first => [Dentist] 2026-12-31
      Dentist on the twenty first at 9 => [Dentist] 2027-01-21 09:00
      Dentist on January twenty first at 9 => [Dentist] 2027-01-21 09:00
      Dentist on January twenty-first at nine thirty => [Dentist] 2027-01-21 09:30
      Dentist January twenty first twenty twenty seven at 9 => again
      Dentist on January 5 twenty twenty seven => again
      Meeting tomorrow 9 to 5 => [Meeting] 2026-12-30 09:00 to 17:00
      Meeting tomorrow nine to five => [Meeting] 2026-12-30 09:00 to 17:00
      Meeting 9 to 10 tomorrow => again
      Meeting tomorrow at 9 to 10:30 => [Meeting] 2026-12-30 09:00 to 10:30
      Meeting tomorrow from 9 to 10 in the morning => [Meeting] 2026-12-30 09:00 to 10:00
      Meeting tomorrow from 9 till noon => [Meeting] 2026-12-30 09:00 to 12:00
      Meeting tomorrow from 9 until 11 AM => [Meeting] 2026-12-30 09:00 to 11:00
      Meeting tomorrow from 2 PM for an hour and a half => [Meeting] 2026-12-30 14:00 to 15:30
      Meeting tomorrow at 2 for an hour and a quarter => [Meeting] 2026-12-30 14:00 to 15:15
      Meeting tomorrow at 2 for 45 minutes => [Meeting] 2026-12-30 14:00 to 14:45
      Meeting tomorrow at 2 for half an hour => [Meeting] 2026-12-30 14:00 to 14:30
      Meeting tomorrow at 2 for a half hour => [Meeting] 2026-12-30 14:00 to 14:30
      Meeting tomorrow at 2 for one and a half hours => [Meeting] 2026-12-30 14:00 to 15:30
      Meeting tomorrow at 2 for 3 hours and 15 minutes => [Meeting] 2026-12-30 14:00 to 17:15
      Meeting tomorrow at 2 lasting two hours => again
      Meeting tomorrow at 2, two hours => again
      Meeting tomorrow at 2, 2 hours => again
      Meeting tomorrow at 2 30 minutes => again
      Meeting tomorrow at 2 with a 30 minute break => again
      A two-hour meeting tomorrow at 2 => [A two-hour meeting] 2026-12-30 14:00 to 16:00
      A 90-minute massage tomorrow at 2 => [A 90-minute massage] 2026-12-30 14:00 to 15:30
      Vacation next week => day [Vacation]
      Vacation all next week => again
      Vacation next week Monday to Friday => [Vacation] 2027-01-04 to 2027-01-08
      Vacation Monday to Friday next week => [Vacation] 2027-01-04 to 2027-01-08
      Vacation from Monday for a week => [Vacation] 2027-01-04 to 2027-01-10
      Vacation this week => day [Vacation]
      Vacation from January 2 through January 9 => [Vacation] 2027-01-02 to 2027-01-09
      Vacation January 2-9 => [Vacation] 2027-01-02 to 2027-01-09
      Vacation from the 2nd through the 9th of January => [Vacation] 2027-01-02 to 2027-01-09
      Vacation from the 2nd of January to the 9th => [Vacation] 2027-01-02 to 2027-01-09
      Vacation two weeks from Monday => [Vacation] 2027-01-18
      Vacation for two weeks from Monday => [Vacation] 2027-01-04 to 2027-01-17
      Vacation for two weeks starting Monday => [Vacation] 2027-01-04 to 2027-01-17
      Vacation for two weeks starting on July 3 => [Vacation] 2027-07-03 to 2027-07-16
      Grandma visits this weekend => day [Grandma visits]
      Grandma visits Saturday through Monday => [Grandma visits] 2027-01-02 to 2027-01-04
      Grandma visits Friday night => time [Grandma visits]
      Grandma visits Friday night at 7 => [Grandma visits] 2027-01-01 19:00
      Grandma arrives tomorrow night at 11:30 => [Grandma arrives] 2026-12-30 23:30
      Grandma arrives tomorrow at 1 AM => [Grandma arrives] 2026-12-30 01:00
      Grandma arrives tonight at 12:15 AM => [Grandma arrives] 2026-12-30 00:15
      Grandma arrives tonight at 12:15 => [Grandma arrives] 2026-12-30 00:15
      Fireworks on New Year's Eve at midnight => [Fireworks] 2027-01-01 00:00
      Fireworks Thursday at midnight => [Fireworks] 2026-12-31 00:00
      Fireworks on December 31 at 11:59 PM => [Fireworks] 2026-12-31 23:59
      Party New Year's Eve at 9 => [Party New Year's Eve] 2026-12-31 09:00
      Party on New Year's Eve from 9 to 1 => [Party] 2026-12-31 09:00 to 13:00
      Party on New Year's Eve from 9 PM to 1 AM => [Party] 2026-12-31 21:00 to 2027-01-01 01:00
      Dinner on Christmas Eve at 6 => [Dinner] 2027-12-24 18:00
      Dinner on Valentine's Day at 7 => [Dinner] 2027-02-14 19:00
      Dinner on Thanksgiving at 4 => [Dinner] 2027-11-25 16:00
      Turkey on Thanksgiving => [Turkey] 2027-11-25
      Breakfast tomorrow at 12 => [Breakfast] 2026-12-30 12:00
      Brunch Sunday at 1 => [Brunch] 2027-01-03 13:00
      Dinner Friday at 6:30 => [Dinner] 2027-01-01 18:30
      Dinner Friday at 18:30 => [Dinner] 2027-01-01 18:30
      Dinner Friday at half past six => [Dinner] 2027-01-01 18:30
      Dinner at 6 on Friday with Ann and Bo at Mom's => [Dinner with Ann and Bo at Mom's] 2027-01-01 18:00
      Dinner with the Two Sisters on Friday at 7 => [Dinner with the Two Sisters] 2027-01-01 19:00
      Meet Mr. March on Friday at 3 => [Meet Mr. March] 2027-01-01 15:00
      Meet Dr. Friday tomorrow at 3 => again
      Meet April on April 3 at 3 => [Meet April] 2027-04-03 15:00
      Summer Friday picnic tomorrow => again
      May Day picnic on May 1 => [May Day picnic] 2027-05-01
      D-Day movie tomorrow at 8 PM => [D-Day movie] 2026-12-30 20:00
      A day in the park tomorrow => again
      Day trip tomorrow => [Day trip] 2026-12-30
      Week 5 checkup tomorrow at 3 => [Week 5 checkup] 2026-12-30 15:00
      20 week scan tomorrow at 3 => [20 week scan] 2026-12-30 15:00
      6 month checkup for Leo on Friday at 10 => [6 month checkup for Leo] 2027-01-01 10:00
      2 year checkup on January 12 at 9 => [2 year checkup] 2027-01-12 09:00
      Two year anniversary on January 12 => [Two year anniversary] 2027-01-12
      50th anniversary on January 12 => [50th anniversary] 2027-01-12
      One night stay in Boston on Friday => [One night stay in Boston] 2027-01-01 to 2027-01-02
      Overnight in Boston on Friday => [Overnight in Boston] 2027-01-01
      Half day of school on Friday => [Half day of school] 2027-01-01
      Early dismissal on Friday at noon => [Early dismissal] 2027-01-01 12:00
      Early dismissal on Friday at 12:30 => [Early dismissal] 2027-01-01 12:30
      Late start on Friday at 10 => [Late start] 2027-01-01 10:00
      Late lunch tomorrow at 2 => [Late lunch] 2026-12-30 14:00
      School starts at 8:15 on Monday => [School starts] 2027-01-04 08:15
      School ends at noon on Friday => [School ends] 2027-01-01 12:00
      Return books tomorrow before 5 => again
      Library closes at 5 tomorrow => [Library closes] 2026-12-30 17:00
      Pick up the 3 o'clock kids tomorrow => [Pick up the kids] 2026-12-30 15:00
      Pick up dry cleaning after work tomorrow => time [Pick up dry cleaning after work]
      Pick up Sam at 3:15 and Max at 4 tomorrow => again
      Reschedule dentist to Friday at 3 => again
      Move dentist to Friday => again
      Dentist from Friday to Monday at 3 => again
      Dentist not tomorrow but Friday => again
      Dentist Friday instead of Thursday => again
      Piano recital Sunday January 10 at 2 => [Piano recital] 2027-01-10 14:00
      Piano recital Monday January 10 at 2 => again
      Zoom call at 9 Eastern tomorrow => again
      Zoom call at 9 AM EST tomorrow => again
      Zoom call at 9 AM Pacific time tomorrow => again
      Pay the 1st installment tomorrow => [Pay the 1st installment] 2026-12-30
      Buy 2 dozen eggs tomorrow => [Buy 2 dozen eggs] 2026-12-30
      Meet at gate B12 tomorrow at 12 => [Meet at gate B12] 2026-12-30 12:00
      Room 204 tomorrow at 2:04 => [Room 204] 2026-12-30 14:04
      Call 911 training tomorrow at 9 => [Call 911 training] 2026-12-30 09:00
      Season 2 episode 3 tomorrow at 8 => [Season 2 episode 3] 2026-12-30 08:00
      Win 3 to 2 tomorrow => again
      Dentist tomorrow from 5 PM to 3 PM => again
      Dentist tomorrow from 9 AM to 8 AM => again
      Dentist tomorrow from 3 to 2 => [Dentist] 2026-12-30 15:00 to 2026-12-31 02:00
    `,
  },
  {
    said: '2026-12-29 23:30',
    about: 'everyday sentences',
    rows: `
      Dentist tomorrow at three => [Dentist] 2026-12-30 15:00
      Dentist at three => day [Dentist]
      Call at 11:45 => [Call] 2026-12-29 23:45
      Call at 12 => day [Call]
      Call at midnight => [Call] 2026-12-30 00:00
      Dentist tonight at 11 => [Dentist] 2026-12-29 23:00
    `,
  },
  {
    said: '2026-12-30 00:30',
    about: 'everyday sentences',
    rows: `
      Dentist tomorrow at 9 => [Dentist] 2026-12-31 09:00
      Dentist today at 9 => [Dentist] 2026-12-30 09:00
      Dentist tonight at 8 => [Dentist] 2026-12-30 20:00
      Dentist at 9 => [Dentist] 2026-12-30 09:00
    `,
  },
  {
    said: '2026-12-31 22:00',
    about: 'everyday sentences',
    rows: `
      Dentist tomorrow at 9 => [Dentist] 2027-01-01 09:00
      Dentist on January 1 at 9 => [Dentist] 2027-01-01 09:00
      Dentist on December 31 at 11 PM => [Dentist] 2026-12-31 23:00
      Dentist on Friday at 9 => [Dentist] 2027-01-01 09:00
      Dentist next Friday at 9 => [Dentist] 2027-01-08 09:00
      Dentist on the 1st at 9 => [Dentist] 2027-01-01 09:00
      Party from December 31 to January 2 => [Party] 2026-12-31 to 2027-01-02
    `,
  },
  {
    said: '2026-01-02 10:00',
    about: 'everyday sentences',
    rows: `
      Dentist on December 31 => [Dentist] 2026-12-31
      Party from December 30 to January 5 => [Party] 2025-12-30 to 2026-01-05
      Dentist on January 1 => [Dentist] 2027-01-01
      Dentist on Friday => [Dentist] 2026-01-02
      Dentist next Friday => [Dentist] 2026-01-09
      Dentist next Saturday => [Dentist] 2026-01-10
      Dentist next Sunday => [Dentist] 2026-01-04
    `,
  },
  {
    said: '2026-12-26 10:00',
    about: 'everyday sentences',
    rows: `
      Dentist next Saturday => [Dentist] 2027-01-02
      Dentist next Sunday => [Dentist] 2026-12-27
      Dentist next Monday => [Dentist] 2026-12-28
      Dentist this Saturday => [Dentist] 2026-12-26
    `,
  },
  {
    said: '2026-12-27 10:00',
    about: 'everyday sentences',
    rows: `
      Dentist next Sunday => [Dentist] 2027-01-03
      Dentist next Monday => [Dentist] 2027-01-04
      Dentist next Saturday => [Dentist] 2027-01-09
      Dentist on Sunday => [Dentist] 2026-12-27
      Dentist this Sunday at 9 => [Dentist] 2026-12-27 21:00
      Dentist this Sunday at 9 AM => [Dentist] 2026-12-27 09:00
    `,
  },
  {
    said: '2026-12-29 18:00',
    about: 'everyday sentences',
    rows: `
      Dentist on Tuesday at 9 AM => [Dentist] 2027-01-05 09:00
      Dentist on Tuesday at 4 => [Dentist] 2027-01-05 16:00
      Dinner on Tuesday at 7 => [Dinner] 2026-12-29 19:00
      Dinner on Tuesday at 5 => [Dinner] 2027-01-05 17:00
      Dentist this Tuesday at 4 => [Dentist] 2026-12-29 16:00
      Dentist at 5 => day [Dentist]
      Dentist today at 5 => [Dentist] 2026-12-29 17:00
      Pickup at 7 => [Pickup] 2026-12-29 19:00
      Pickup at 6:15 => [Pickup] 2026-12-29 18:15
      Dentist on Tuesday from 9 to 10 => [Dentist] 2027-01-05 09:00 to 10:00
      Trip from Tuesday to Thursday => [Trip] 2026-12-29 to 2026-12-31
      Trip from Monday to Wednesday => [Trip] 2027-01-04 to 2027-01-06
    `,
  },
  {
    said: '2028-02-20 10:00',
    about: 'everyday sentences',
    rows: `
      Dentist February 29 at 9 => [Dentist] 2028-02-29 09:00
      Dentist on the 30th at 9 => [Dentist] 2028-03-30 09:00
      Dentist on the 29th at 9 => [Dentist] 2028-02-29 09:00
    `,
  },
  {
    said: '2026-12-29 08:15',
    about: 'from the second review',
    rows: `
      Half day Friday => [Half day] 2027-01-01
      Half day at school on Friday => [Half day at school] 2027-01-01
      1/2 day Friday => [½ day] 2027-01-01
      Early release Wednesday at 1:45 => [Early release] 2026-12-30 13:45
      Pick up Emma early Friday at 1 => again
      Pick up the kids early tomorrow at 2 => again
      Leave work early Friday at 3 => again
      Last day of school June 11 => [Last day of school] 2027-06-11
      Last day of camp Friday => [Last day of camp] 2027-01-01
      First day of school August 18 => [First day of school] 2027-08-18
      100th day of school February 9 => [100th day of school] 2027-02-09
      Picture day on January 14 => [Picture day] 2027-01-14
      2 hour delay tomorrow => time [2 hour delay]
      Parent teacher conference Thursday 3:45 PM => [Parent teacher conference] 2026-12-31 15:45
      Parent-teacher conferences January 21 from 4 to 7 PM => [Parent-teacher conferences] 2027-01-21 16:00 to 19:00
      3rd grade concert January 14 at 6:30 PM => [3rd grade concert] 2027-01-14 18:30
      3rd and 4th grade concert Thursday at 6:30 => [3rd and 4th grade concert] 2026-12-31 18:30
      Kindergarten registration opens January 11 at 9 AM => [Kindergarten registration opens] 2027-01-11 09:00
      K-8 open house Thursday at 6 => [K-8 open house] 2026-12-31 18:00
      K through 5 art show Thursday at 6 PM => [K through 5 art show] 2026-12-31 18:00
      PTA meeting at 7 PM on the 12th => [PTA meeting] 2027-01-12 19:00
      Math test on chapters 4 and 5 Friday => again
      Chapter 7 test Friday => [Chapter 7 test] 2027-01-01
      Book report due January 8th => [Book report due] 2027-01-08
      Science fair January 22nd 5 to 7 PM => [Science fair] 2027-01-22 17:00 to 19:00
      Spelling bee January 13 1 PM => [Spelling bee] 2027-01-13 13:00
      No school January 18 => [No school] 2027-01-18
      No school Monday the 18th => [No school] 2027-01-18
      Back to school night September 2 at 6 => [Back to school night] 2027-09-02 18:00
      Class of 2027 graduation June 10 at 6 PM => [Class of 2027 graduation] 2027-06-10 18:00
      SAT Saturday at 7:45 AM => [SAT] 2027-01-02 07:45
      School board meeting next Tuesday 6 PM => [School board meeting] 2027-01-05 18:00
      Volunteer in Ms. Garcia's class Friday at 10 => [Volunteer in Ms. Garcia's class] 2027-01-01 10:00
      Tutoring for Jake Monday 4:30 for an hour => [Tutoring for Jake] 2027-01-04 16:30 to 17:30
      Dr. O'Brien at 3:30 PM on Thursday => [Dr. O'Brien] 2026-12-31 15:30
      Leo dentist January 12 10 AM => [Leo dentist] 2027-01-12 10:00
      Orthodontist Thursday 3:45 => [Orthodontist] 2026-12-31 15:45
      Orthodontist appointment for Mia on the 20th at 8:20 AM => [Orthodontist appointment for Mia] 2027-01-20 08:20
      2 week checkup for the baby Tuesday at 10 => [2 week checkup for the baby] 2026-12-29 10:00
      Two week follow up with Dr. Lee Friday at 10 => [Two week follow up with Dr. Lee] 2027-01-01 10:00
      Two week follow up on Friday => [Two week follow up] 2027-01-01
      One week follow-up with Dr. Lee Friday at 10 => [One week follow-up with Dr. Lee] 2027-01-01 10:00
      6 month dental cleaning January 6 at 2 PM => [6 month dental cleaning] 2027-01-06 14:00
      6 month checkup Monday at 9 AM => [6 month checkup] 2027-01-04 09:00
      12 month well visit January 19 at 11 => [12 month well visit] 2027-01-19 11:00
      Ella's 5 year checkup January 20 8 AM => [Ella's 5 year checkup] 2027-01-20 08:00
      Flu shots for the kids Saturday at 11 AM => [Flu shots for the kids] 2027-01-02 11:00
      Flu shots Saturday at 11 AM at CVS => [Flu shots at CVS] 2027-01-02 11:00
      Blood work tomorrow at 7:30 no breakfast => [Blood work no breakfast] 2026-12-30 07:30
      Physical therapy at 4:15 PM Tuesday for 45 minutes => [Physical therapy] 2026-12-29 16:15 to 17:00
      Vet for Bella tomorrow 5:30 PM => [Vet for Bella] 2026-12-30 17:30
      Eye exam Feb. 3rd at 2 p.m. => [Eye exam] 2027-02-03 14:00
      Eye doctor Jan. 5th at 3 PM => [Eye doctor] 2027-01-05 15:00
      Mom's surgery on the 20th at 6 in the morning => [Mom's surgery] 2027-01-20 06:00
      Therapy with Dr. March Wednesday at 5 => [Therapy with Dr. March] 2026-12-30 17:00
      Call Dr. Lee 555-1234 tomorrow at 9 => [Call Dr. Lee 555-1234] 2026-12-30 09:00
      Refill prescription in two weeks => [Refill prescription] 2027-01-12
      Take Max to the vet in the morning => day [Take Max to the vet]
      Allergy shots Wednesday at quarter to 5 => [Allergy shots] 2026-12-30 16:45
      Give Max medicine at 8 AM and 8 PM => again
    `,
  },
  {
    said: '2027-01-03 09:40',
    about: 'from the second review',
    rows: `
      Soccer practice Tuesday 5 PM Riverside Park field 3 => [Soccer practice Riverside Park field 3] 2027-01-05 17:00
      Soccer practice Tuesday 5:30-7 => [Soccer practice] 2027-01-05 17:30 to 19:00
      Soccer practice Tuesday 5:30-7:00 PM => [Soccer practice] 2027-01-05 17:30 to 19:00
      Soccer practice Tuesday at 5 to 6 => again
      Soccer practice Tuesday Thursday 5 to 6 => again
      Soccer practice every Tuesday at 5 => repeats [Soccer practice every Tuesday at 5]
      Soccer game Saturday 9 AM field 3 => [Soccer game field 3] 2027-01-09 09:00
      U10 game Saturday at 9 => [U10 game] 2027-01-09 09:00
      Swim meet all weekend => again
      Swim meet next weekend => day [Swim meet]
      Two day swim meet Saturday => [Two day swim meet] 2027-01-09 to 2027-01-10
      Game at 10 this Saturday => [Game] 2027-01-09 10:00
      Game is at 3 on Saturday => [Game] 2027-01-09 15:00
      Game Saturday at 10 arrive 9:30 => again
      Baseball tryouts February 20 9 AM to noon => [Baseball tryouts] 2027-02-20 09:00 to 12:00
      Baseball tryouts February 20th 9 to 12 => [Baseball tryouts] 2027-02-20 09:00 to 12:00
      Gymnastics Monday 4:15 to 5:15 PM => [Gymnastics] 2027-01-04 16:15 to 17:15
      Karate belt test Friday at 6:15 at the dojo => [Karate belt test at the dojo] 2027-01-08 18:15
      Last practice Thursday at 5 => [Last practice] 2027-01-07 17:00
      Practice moved to 5 Thursday => again
      49ers at Rams Sunday at 1 => [49ers at Rams] 2027-01-03 13:00
      Lakers game tomorrow 7:30 PM => [Lakers game] 2027-01-04 19:30
      Game 5 of 7 Saturday at 8 PM => [Game 5 of 7] 2027-01-09 20:00
      4-H meeting Thursday at 6 => [4-H meeting] 2027-01-07 18:00
      4H meeting Thursday at 6 PM => [4H meeting] 2027-01-07 18:00
      T-ball sign ups February 1st => [T-ball sign ups] 2027-02-01
      Ice skating Saturday from 1 to 2:30 => [Ice skating] 2027-01-09 13:00 to 14:30
      Dance recital May 15th at 2 PM and 6 PM => again
      Dance recital Saturday at 2 birthday party at 4 => again
      Golf Saturday 7:12 AM => [Golf] 2027-01-09 07:12
      Church at 11 today => [Church] 2027-01-03 11:00
      Sunday school next Sunday at 9 => [Sunday school] 2027-01-10 09:00
      Lunch after church at noon => [Lunch after church] 2027-01-03 12:00
      Lunch after church today at 12:30 => [Lunch after church] 2027-01-03 12:30
      Dinner at Mom's tonight at 5:30 => [Dinner at Mom's] 2027-01-03 17:30
      Dinner tonight at 4:30 => again
      Early dinner tonight at 4:30 => again
      Dinner at 6 Olive Garden Friday => again
      Dinner at Olive Garden Friday at 6 => [Dinner at Olive Garden] 2027-01-08 18:00
      Dinner reservation for 6 at 7 PM Friday => [Dinner reservation for 6] 2027-01-08 19:00
      Party of 8 at Chili's at 6 Saturday => [Party of 8 at Chili's] 2027-01-09 18:00
      Lunch at Ruby Tuesday Friday at noon => again
      Grocery pickup Monday between 4 and 5 => [Grocery pickup] 2027-01-04 16:00 to 17:00
      Whole Foods pickup tomorrow at 5 => [Whole Foods pickup] 2027-01-04 17:00
      Amazon delivery Tuesday between 10 AM and 2 PM => [Amazon delivery] 2027-01-05 10:00 to 14:00
      Date night Friday 7 => [Date night] 2027-01-08 19:00
      Date night Saturday 6:30 PM sitter at 6 => again
      Movie night Friday => [Movie night] 2027-01-08
      Poker night at Dave's Thursday at 8 => [Poker night at Dave's] 2027-01-07 20:00
      30 minute call with teacher Monday at 4 => [30 minute call with teacher] 2027-01-04 16:00 to 16:30
      1 hour massage Saturday at 2 => [1 hour massage] 2027-01-09 14:00 to 15:00
      Massage Friday at 2 for 1 1/2 hours => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for an hour and a half => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for 2 1/2 hours => [Massage] 2027-01-08 14:00 to 16:30
      Massage Friday at 2 for 1½ hours => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for 90 min => [Massage] 2027-01-08 14:00 to 15:30
    `,
  },
  {
    said: '2026-12-31 23:50',
    about: 'from the second review',
    rows: `
      Grandma's 80th birthday party June 5 at 2 => [Grandma's 80th birthday party] 2027-06-05 14:00
      Liam's birthday party Saturday from 2 to 4 at Sky Zone => [Liam's birthday party at Sky Zone] 2027-01-02 14:00 to 16:00
      Saturday at 2 birthday party for Liam => [Birthday party for Liam] 2027-01-02 14:00
      Birthday party for 7 year old Saturday at 1 => [Birthday party for 7 year old] 2027-01-02 13:00
      Sophia turns 10 on March 4 => [Sophia turns 10] 2027-03-04
      Dad's 50th Saturday the 16th at 6 PM => [Dad's 50th] 2027-01-16 18:00
      10 year anniversary June 6 => [10 year anniversary] 2027-06-06
      50th anniversary party June 19 at 5 PM => [50th anniversary party] 2027-06-19 17:00
      Order cake for Saturday => [Order cake] 2027-01-02
      Flight AA 1234 Friday at 6:45 AM => [Flight AA 1234] 2027-01-01 06:45
      Flight 230 to Denver Sunday at 5:15 PM => [Flight 230 to Denver] 2027-01-03 17:15
      United 1482 to Denver January 8 at 5:45 AM => [United 1482 to Denver] 2027-01-08 05:45
      5:45 a.m. flight to Denver on January 8th => [Flight to Denver] 2027-01-08 05:45
      Leave for airport at quarter to five tomorrow morning => [Leave for airport] 2027-01-01 04:45
      Leave for airport 4:30 AM Saturday => [Leave for airport] 2027-01-02 04:30
      Grandma's flight lands at 4:45 PM Sunday => [Grandma's flight lands] 2027-01-03 16:45
      Grandma arrives Sunday at 4:45 gate B12 => [Grandma arrives gate B12] 2027-01-03 16:45
      Pick up Grandpa at the airport Sunday 9:20 PM => [Pick up Grandpa at the airport] 2027-01-03 21:20
      Pick up Grandpa from the airport at 9:20 tomorrow night => [Pick up Grandpa from the airport] 2027-01-01 21:20
      Grandma and Grandpa here January 8 to 15 => [Grandma and Grandpa here] 2027-01-08 to 2027-01-15
      Mom in Chicago Monday to Wednesday => [Mom in Chicago] 2027-01-04 to 2027-01-06
      Dad gone the 5th through the 9th => [Dad gone] 2027-01-05 to 2027-01-09
      Out of town January 5 through 9 => [Out of town] 2027-01-05 to 2027-01-09
      Hotel check in 3 PM Friday => [Hotel check in] 2027-01-01 15:00
      Hotel checkout Sunday by 11 => again
      Disney World February 12 for 5 days => [Disney World] 2027-02-12 to 2027-02-16
      Disney February 12 for four nights => [Disney] 2027-02-12 to 2027-02-16
      Cruise leaves April 3rd at 4 PM => [Cruise leaves] 2027-04-03 16:00
      Beach week July 10 to 17 => again
      Road trip to Ohio Friday through Monday => [Road trip to Ohio] 2027-01-01 to 2027-01-04
      Camping July 2nd to July 5th => [Camping] 2027-07-02 to 2027-07-05
      Camping July 2 to July 5 2027 => [Camping] 2027-07-02 to 2027-07-05
      Christmas Eve service December 24 at 5 PM => [Christmas Eve service] 2027-12-24 17:00
      Christmas dinner at Mom's December 25 at 4 => [Christmas dinner at Mom's] 2027-12-25 16:00
      Thanksgiving at Grandma's at 3 => day [Thanksgiving at Grandma's]
      Mother's Day brunch May 9 at 11 => [Mother's Day brunch] 2027-05-09 11:00
      Fourth of July cookout at 2 PM => [Fourth of July cookout] 2027-07-04 14:00
      July 4th cookout at 2 => [Cookout] 2027-07-04 14:00
      4th of July parade 10 AM => [4th of July parade] 2027-07-04 10:00
      Trick or treating October 31 at 6 => [Trick or treating] 2027-10-31 18:00
      Trick or treating on Halloween at 6 => [Trick or treating] 2027-10-31 18:00
      Valentine's Day party at school February 12 at 1:30 => [Valentine's Day party at school] 2027-02-12 13:30
      Tax day April 15 => [Tax day] 2027-04-15
      MLK day of service January 18 at 9 => [MLK day of service] 2027-01-18 09:00
      Dentist next year => again
      Dentist January 1st at 10 => [Dentist] 2027-01-01 10:00
      Dentist the 1st => [Dentist] 2027-01-01
      Party tomorrow night at midnight => [Party] 2027-01-02 00:00
      Breakfast in the morning at 9 => day [Breakfast]
      Dentist next month on the 5th => [Dentist] 2027-01-05
      Dentist this month on the 5th => again
    `,
  },
  {
    said: '2027-02-28 07:30',
    about: 'from the second review',
    rows: `
      Lunch At Noon With Sam Friday => [Lunch With Sam] 2027-03-05 12:00
      Dinner At Seven Friday With The Garcias => [Dinner With The Garcias] 2027-03-05 19:00
      Dentist, Friday, March 5, 2027, at 3 PM => [Dentist] 2027-03-05 15:00
      Dentist Friday March 5 2027 3 PM => [Dentist] 2027-03-05 15:00
      Dentist 3/5/2027 3:00 PM => [Dentist] 2027-03-05 15:00
      Dentist 3/5 3 PM => [Dentist] 2027-03-05 15:00
      Dentist March 5 3 30 PM => [Dentist] 2027-03-05 15:30
      Lunch with April 12:30 Friday => [Lunch with April] 2027-03-05 12:30
      Lunch with April at 12:30 Friday => [Lunch with April] 2027-03-05 12:30
      Dinner with April 7 PM Friday => again
      Lunch with Summer Friday at noon => [Lunch with Summer] 2027-03-05 12:00
      March for Babies Saturday at 9 => [March for Babies] 2027-03-06 09:00
      Spa day Saturday => [Spa day] 2027-03-06
      A day at the beach Saturday => again
      Meeting on the second floor Friday at 2 => again
      Second Saturday market March 13 at 9 => [Second Saturday market] 2027-03-13 09:00
      First Friday art walk at 5 => again
      First Friday art walk March 5 at 5 => [First Friday art walk] 2027-03-05 17:00
      Night shift Friday 7 to 7 => [Night shift] 2027-03-05 19:00 to 2027-03-06 07:00
      Mom works 7 AM to 7 PM Friday => [Mom works] 2027-03-05 07:00 to 19:00
      Volleyball 6 to 7:30 in the evening Monday => again
      Party Friday 7 to 10 at night => [Party] 2027-03-05 19:00 to 22:00
      Party Friday from 7 to 10 at night => [Party] 2027-03-05 19:00 to 22:00
      Work tomorrow from 9 in the morning to 5 in the afternoon => [Work] 2027-03-01 09:00 to 17:00
      Work tomorrow 9 AM to 2 in the afternoon => [Work] 2027-03-01 09:00 to 14:00
      Sleepover Friday 6 PM to 10 AM Saturday => again
      Sleepover at Emma's Friday => [Sleepover at Emma's] 2027-03-05
      Sleepover at Emma's Friday night => time [Sleepover at Emma's]
      Noon lunch with Kate Friday => time [Noon lunch with Kate]
      Lunch with Kate Friday noon => [Lunch with Kate] 2027-03-05 12:00
      Coffee at 9:30 with Jen on Wednesday at Starbucks => [Coffee with Jen at Starbucks] 2027-03-03 09:30
      Haircut for the boys Saturday at 10 at Great Clips => [Haircut for the boys at Great Clips] 2027-03-06 10:00
      Pick up cake 4 PM Saturday Costco => [Pick up cake Costco] 2027-03-06 16:00
      Pick up Aiden at 3 and Mia at 3:30 Friday => again
      Pick up Aiden from soccer at 6 tomorrow => [Pick up Aiden from soccer] 2027-03-01 18:00
      Pick up Aiden at 6 from soccer tomorrow => [Pick up Aiden from soccer] 2027-03-01 18:00
      Drop kids at school at 8 tomorrow => [Drop kids at school] 2027-03-01 08:00
      Tomorrow at 2 Liam has a game => [Liam has a game] 2027-03-01 14:00
      Tomorrow at 2 PM dentist for Liam => [Dentist for Liam] 2027-03-01 14:00
      At 4 on Friday swim lessons => [Swim lessons] 2027-03-05 16:00
      Preschool starts Monday => [Preschool starts] 2027-03-01
      Piano lesson Wednesday 3:30 every week => repeats [Piano lesson Wednesday 3:30 every week]
      Swim team Monday Wednesday Friday at 4 => again
      Camp Monday to Friday 9 to 3 => again
      Pay $300 rent on the 1st => [Pay $300 rent] 2027-03-01
      Bring $20 to school Friday => [Bring $20 to school] 2027-03-05
      Movie tonight 7:15 => [Movie] 2027-02-28 19:15
      Dinner at seven tonight => [Dinner] 2027-02-28 19:00
      Church at 9:30 and brunch at 11 => again
      Daylight saving time starts March 14 => [Daylight saving time starts] 2027-03-14
      Schedule dentist for Leo tomorrow at 3 PM => [Dentist for Leo] 2027-03-01 15:00
      Add dentist appointment on March 5 at 3 PM to my calendar => [Dentist appointment] 2027-03-05 15:00
      Put soccer practice on the calendar for Friday at 4 => [Soccer practice] 2027-03-05 16:00
      Remind me about picture day on Thursday => [Remind me about picture day] 2027-03-04
    `,
  },
  {
    said: '2027-01-05 10:00',
    about: 'from the second review',
    rows: `
      Massage Friday at 2 for ½ hour => [Massage] 2027-01-08 14:00 to 14:30
      Massage Friday at 2 for 2½ hours => [Massage] 2027-01-08 14:00 to 16:30
      Massage in 1½ hours => [Massage] 2027-01-05 11:30
      Nap in ½ hour => [Nap] 2027-01-05 10:30
      2½ hour drive Friday at 8 => [2½ hour drive] 2027-01-08 08:00 to 10:30
      1½ hour massage Friday at 2 => [1½ hour massage] 2027-01-08 14:00 to 15:30
      1 1/2 hour massage Friday at 2 => [1½ hour massage] 2027-01-08 14:00 to 15:30
      90-minute massage Friday at 2 => [90-minute massage] 2027-01-08 14:00 to 15:30
      Half hour call Monday at 4 => again
      Massage Friday at 2 for 1hr => [Massage] 2027-01-08 14:00 to 15:00
      Massage Friday at 2 for 2hrs => [Massage] 2027-01-08 14:00 to 16:00
      Massage Friday at 2 for 45min => [Massage] 2027-01-08 14:00 to 14:45
      Massage Friday at 2 for 1 h => again
      Massage Friday at 2 for 1 hr 30 min => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for 1 hr. 30 min. => again
      Massage Friday at 2 for 1 hour, 30 minutes => again
      Massage Friday at 2 for 1 hour 15 => again
      Massage Friday at 2 for an hour or two => again
      Massage Friday at 2 for two and a half hours => [Massage] 2027-01-08 14:00 to 16:30
      Massage Friday at 2 for three hours => [Massage] 2027-01-08 14:00 to 17:00
      Massage Friday at 2, 2 hours => again
      Massage Friday at 2 two hours long => again
      Massage Friday at 2 for about two hours => again
      Massage Friday at 2 for around 2 hours => again
      Massage Friday at 2 for at least 2 hours => again
      Massage Friday at 2 for a few hours => again
      Party Saturday at 2 ends at 4 => again
      Party Saturday at 2 PM ends at 4 PM => again
      Party Saturday at 2 done at 4 => again
      Party Saturday at 2 over by 4 => again
      Party Saturday starts at 2 ends at 4 => again
      Party Saturday from 2 to about 4 => again
      Party Saturday from 2 to around 4 => again
      Party Saturday from 2 until about 4 => again
      Party Saturday 2 PM til 4 PM => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM til 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday at 2 'til 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 through 4 => again
      Party Saturday 2 PM through 4 PM => again
      Party Saturday 2/4 => again
      Party Saturday from 2 and 4 => again
      Soccer Saturday at 9 arrive at 8:30 => again
      Soccer game Saturday at 9 arrive at 8:30 => again
      Soccer game Saturday at 9 be there at 8:30 => again
      Soccer game Saturday at 9 AM arrive at 8:30 => again
      Soccer game Saturday at 9 warmup at 8:30 => again
      Dentist Friday at 3 leave work at 2:30 => again
      Dentist Friday at 3 pick up Leo at 2:30 => again
      Pick up Leo Friday at 2 dentist at 3 => again
      Concert Friday at 7 doors at 6 => again
      Concert Friday at 7 doors open at 6 => again
      Practice Friday at 4 pick up at 6 => again
      Practice Friday at 4 home at 6 => again
      Practice Friday at 4 game Saturday => again
      Piano at 3 swim at 5 tomorrow => again
      Piano at 3 PM swim at 5 tomorrow => again
      Piano tomorrow at 3 then swim at 5 => again
      Piano tomorrow at 3 swim after => again
      Dinner at 6 movie at 8 Friday => again
      Dinner Friday at 6 movie at 8 => again
      Flight Friday at 6 lands at 9 => again
      Flight Friday at 6 AM lands at 9 AM => again
      Flight Friday at 6 boards at 5:30 => again
      Leave early Friday => again
      Leave early Friday at 5 => again
      Leave early tomorrow at 6 => again
      Leave work early tomorrow at 2:30 => again
      Get out of work early Friday at 4 => again
      Pick up Leo early from school Friday at 1 => [Pick up Leo early from school] 2027-01-08 13:00
      Pick up Leo Friday early at 1 => again
      Pick up Leo Friday early => again
      Close early today at 3 => again
      Closing early Friday at 2 => again
      Early Friday meeting at 7 => again
      Late lunch Friday at 2 => [Late lunch] 2027-01-08 14:00
      Sleep in late Saturday => again
      Work late Thursday => again
      Work late Friday until 8 => again
      Dinner tonight at 4 => again
      Dinner tonight at 4:45 => again
      Tonight at 4:30 dinner at Mom's => again
      Meeting tonight at 4:30 => again
      Supper tomorrow night at 4:30 => again
      Dinner Friday night at 4:30 => again
      Beach week July 10 to July 17 => again
      Snow day today => [Snow day] 2027-01-05
      Meeting at building 4 Friday at 2 => [Meeting at building 4] 2027-01-08 14:00
      Dinner reservation at 7:15 Saturday for 4 => [Dinner reservation for 4] 2027-01-09 19:15
      Wedding June 19 at 4 reception at 6 => again
      Wedding rehearsal June 18 at 5 dinner at 7 => again
      Appointment 2nd of February at 9 => [Appointment] 2027-02-02 09:00
      Appointment a week from Thursday at 9 => [Appointment] 2027-01-14 09:00
      Appointment in a week at 9 => [Appointment] 2027-01-12 09:00
      Appointment a week from tomorrow at 9 => [Appointment] 2027-01-13 09:00
      Appointment tomorrow week at 9 => again
      Appointment 3 weeks from today at 9 => [Appointment] 2027-01-26 09:00
      Appointment January 12 or 13 at 9 => again
      Appointment January 12 not 13 at 9 => again
      Appointment Wednesday January 13 9 AM => [Appointment] 2027-01-13 09:00
      Appointment Wednesday 13 January 9 AM => again
      Appointment Wednesday the 13th 9 AM => [Appointment] 2027-01-13 09:00
      Appointment this Wednesday the 13th at 9 => [Appointment] 2027-01-13 09:00
      Appointment next Wednesday the 13th at 9 => [Appointment] 2027-01-13 09:00
      Appointment next Wednesday January 13 at 9 => [Appointment] 2027-01-13 09:00
      Christmas dinner at 5, Friday => [Christmas dinner] 2027-01-08 17:00
      Christmas dinner at 5, Christmas Day => [Christmas dinner] 2027-12-25 17:00
      Christmas dinner at 5, on Christmas => [Christmas dinner] 2027-12-25 17:00
      Christmas dinner at 5, Christmas => [Christmas dinner] 2027-12-25 17:00
      Sleepover at Emma's Friday night, 6:30 => [Sleepover at Emma's] 2027-01-08 18:30
      Sleepover at Emma's Friday night, at 6 => [Sleepover at Emma's] 2027-01-08 18:00
      Sleepover at Emma's Friday night, at six o'clock => [Sleepover at Emma's] 2027-01-08 18:00
      Pizza tonight, at 4:30 => again
      Pizza tonight, all day => again
      Take out the trash tonight, seven thirty => [Take out the trash] 2027-01-05 19:30
      Clean garage this weekend, Saturday => [Clean garage] 2027-01-09
      Clean garage this weekend, on Sunday => [Clean garage] 2027-01-10
      Clean garage this weekend, tomorrow => again
      Swim meet next weekend, Saturday => [Swim meet] 2027-01-16
      Swim meet next weekend, Saturday and Sunday => [Swim meet] 2027-01-16 to 2027-01-17
      Fishing trip next month, February 12th => [Fishing trip] 2027-02-12
      Fishing trip next month, Friday the 12th => again
      Fishing trip next month, the first Tuesday => again
      Fishing trip next month, February 12 to 14 => again
      Fishing trip next week, Tuesday => [Fishing trip] 2027-01-12
      Fishing trip next week, Tuesday to Thursday => [Fishing trip] 2027-01-12 to 2027-01-14
      Take Max to the vet in the morning, tomorrow => time [Take Max to the vet]
      Take Max to the vet in the morning, tomorrow at 9 => [Take Max to the vet] 2027-01-06 09:00
      Call pediatrician at 8 AM, tomorrow morning => [Call pediatrician] 2027-01-06 08:00
      Call pediatrician at 8, tomorrow evening => [Call pediatrician] 2027-01-06 20:00
      2 hour delay tomorrow, 8 AM => [2 hour delay] 2027-01-06 08:00 to 10:00
      2 hour delay tomorrow, all day => again
      Dentist after school tomorrow, 3:30 => [Dentist after school] 2027-01-06 15:30
      Dentist after school tomorrow, at 3:30 => [Dentist after school] 2027-01-06 15:30
      Lunch with Dawn Friday, noon => [Lunch with Dawn] 2027-01-08 12:00
      Lunch with Dawn Friday, at 12 => [Lunch with Dawn] 2027-01-08 12:00
      Noon lunch with Kate Friday, noon => [Noon lunch with Kate] 2027-01-08 12:00
      Saturday at 8 AM, the 5K => [The 5K] 2027-01-09 08:00
      Tomorrow at 3, 3rd grade play => [3rd grade play] 2027-01-06 15:00
      Tomorrow at 3, dentist for Leo => [Dentist for Leo] 2027-01-06 15:00
      Friday at 7, dinner at Mom's => [Dinner at Mom's] 2027-01-08 19:00
      Tomorrow at 10, Leo's 5th birthday => [Leo's 5th birthday] 2027-01-06 10:00
      Tomorrow at 10, second grade party => [Second grade party] 2027-01-06 10:00
      On the 5th, pay rent => [Pay rent] 2027-01-05
      Tomorrow at noon, lunch with May => [Lunch with May] 2027-01-06 12:00
      PTA meeting on the second Tuesday at 7 PM => again
      PTA meeting the second Tuesday at 7 PM => again
      Book club is the second Thursday at 7 PM => again
      Book club the third Thursday at 7 PM => again
      Book club third Thursday at 7 PM => again
      Dentist the first Monday at 3 => again
      Dentist on the 2nd Thursday at 3 => again
      Fishing trip next month, the second Tuesday => again
      Book club next month, the third Thursday => again
      Book club next month on the third Thursday at 7 PM => again
      Book club the third Thursday of January at 7 PM => [Book club] 2027-01-21 19:00
      Book club third Thursday this month at 7 PM => again
      Book club last Thursday of January at 7 PM => [Book club] 2027-01-28 19:00
      Dentist next Friday the 15th at 3 => [Dentist] 2027-01-15 15:00
      Dentist next Friday January 15 at 3 => [Dentist] 2027-01-15 15:00
      Dentist next Friday, January 15th at 3 PM => [Dentist] 2027-01-15 15:00
      Dentist next Monday the 11th at 9 AM => [Dentist] 2027-01-11 09:00
      Dentist on Friday the 15th 3 PM => [Dentist] 2027-01-15 15:00
      Dentist Friday the 15th 3:30 PM => [Dentist] 2027-01-15 15:30
      Dentist Friday the 15th at 3 PM => [Dentist] 2027-01-15 15:00
      Dentist the 15th 3 PM => [Dentist] 2027-01-15 15:00
      Dentist the 15th at 3 PM => [Dentist] 2027-01-15 15:00
      Dentist on the 15th 9:30 AM => [Dentist] 2027-01-15 09:30
      Party Saturday 2 PM til 4:30 => [Party] 2027-01-09 14:00 to 16:30
      Party Saturday at 2 til 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday from 2 til 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday from 2 PM til 4 PM => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM till 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM thru 4 => again
      Party Saturday 2 PM—4 PM => again
      Party Saturday 2 PM – 4 PM => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM - 4 PM => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM to four thirty => [Party] 2027-01-09 14:00 to 16:30
      Party Saturday 2 PM to five fifteen => [Party] 2027-01-09 14:00 to 17:15
      Work Friday 9 AM to quarter to 5 => [Work] 2027-01-08 09:00 to 16:45
      Party Saturday at 2 PM lasts till 4 => [Party lasts] 2027-01-09 14:00 to 16:00
      Party Saturday at 2 PM goes to 4 => again
      Party Saturday at 2 PM goes until 4 => [Party goes] 2027-01-09 14:00 to 16:00
      Party Saturday at 2 PM out by 4 => again
      Party Saturday at 2 PM finish at 4 => again
      Party Saturday at 2 PM ends at four => again
      Practice Friday 4 PM pickup at 5:30 => again
      Practice Friday 4 PM home by 6 => again
      Practice Friday at 4 pickup 5:30 => again
      Practice Friday at 4 pickup at six => again
      Flight Friday at 6 arrives 9:15 => again
      Flight Friday at 6 AM arrives 9:15 => again
      Flight Friday 6 AM arrives at 9 => again
      Dentist Friday at 3 and Leo at 4 => again
      Dentist at 3 Friday and Leo at 4 => again
      Dentist at 3 for Leo and 4 for Mia Friday => again
      Dinner for 6 at 6 Friday => [Dinner for 6] 2027-01-08 18:00
      Lunch for 12 Friday at noon => [Lunch for 12] 2027-01-08 12:00
      Bring snacks for 12 Friday => again
      Snacks for 12 on Friday => again
      Order pizza for 10 Friday at 6 => again
      Dentist on the 15th 9:30 a.m. => [Dentist] 2027-01-15 09:30
      Massage Friday at 2 for 1½ hours => [Massage] 2027-01-08 14:00 to 15:30
      Grandma's 80th Saturday at 2 => [Grandma's 80th] 2027-01-09 14:00
      1.5 hour massage Friday at 2 => again
      Massage Friday at 2 for 1 1/2 hours => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for 1.5 hours => [Massage] 2027-01-08 14:00 to 15:30
      Movie 2 hours 15 minutes Friday at 7 => again
      Party at 7 Oak tomorrow at 6 => [Party at 7 Oak] 2027-01-06 18:00
      Party Friday at 7 Oak at 6 => again
      Lunch tomorrow at 5 Guys at noon => again
      Lunch at 5 Guys tomorrow at noon => [Lunch at 5 Guys] 2027-01-06 12:00
      Pick up Leo Friday at 2 Mia at 3 => again
      Dinner Friday at 6 Movie at 8 => again
      Look at 3 houses Friday at 2 => again
      Drive from 2 towns over Friday at 6 => again
      Movie Friday at 7 AMC at 8 => again
      Emma's first Friday at 5 => [Emma's first] 2027-01-08 17:00
      Emma's first Friday at school at 9 => [Emma's first at school] 2027-01-08 09:00
      The boys' first Friday at 5 => again
      Book club the fifth Friday at 7 PM => again
      Dentist the last Friday at 3 => again
      Dentist the 2nd Tuesday at 3 => again
      Second Saturday market at 9 => again
      Third grade concert Friday at 6 => [Third grade concert] 2027-01-08 18:00
      Massage Friday at 2 for 1 and 1/2 hours => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for one and 1/2 hours => again
      Massage Friday at 2 for 1 ½ hours => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for 1-1/2 hours => again
      Massage Friday at 2 for ¾ hour => again
      Massage Friday at 2 for 3/4 hour => again
      Massage Friday at 2 for 3/4 of an hour => again
      Massage Friday at 2 for 1¾ hours => again
      Massage Friday at 2 for 1 1/4 hours => again
      Massage Friday at 2 for 1/2 an hour => again
      Massage Friday at 2 for 1½ => again
      Massage Friday at 2 for 1 1/2 => again
      Massage Friday at 2 for 11/2 hours => again
      Massage Friday at 2 1/2 hour => again
      Friday at 2 1/2 hour massage => [½ hour massage] 2027-01-08 14:00 to 14:30
      Friday at 2 ½ hour massage => [½ hour massage] 2027-01-08 14:00 to 14:30
      Friday at 2 1½ hour massage => [1½ hour massage] 2027-01-08 14:00 to 15:30
      Friday at 2 1 1/2 hour massage => [1½ hour massage] 2027-01-08 14:00 to 15:30
      Massage from 2 1/2 hours Friday => again
      1½-hour massage Friday at 2 => [1½-hour massage] 2027-01-08 14:00 to 15:30
      1 1/2 hr massage Friday at 2 => again
      One and a half hour massage Friday at 2 => again
      Massage Friday at 2 for 2 hrs => [Massage] 2027-01-08 14:00 to 16:00
      Massage Friday at 2 for 2h => again
      Massage Friday at 2 for 1hr 30min => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2 for 1h30 => again
      Massage Friday at 2 for 90mins => [Massage] 2027-01-08 14:00 to 15:30
      Massage Friday at 2, 2hrs => again
      2hr massage Friday at 2 => again
      2hrs massage Friday at 2 => again
      30min call Friday at 2 => again
      Massage in 2hrs => [Massage] 2027-01-05 12:00
      ½ price sale Friday => again
      1/2 price sale Friday => again
      Party Saturday 2 PM til midnight => [Party] 2027-01-09 14:00 to 2027-01-10 00:00
      Party Saturday til 4 => again
      Party til Friday => again
      Party Saturday 2 PM 'til 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM ’til 4 => [Party] 2027-01-09 14:00 to 16:00
      Party Saturday 2 PM til dark => again
      Tilly's party Saturday at 2 => [Tilly's party] 2027-01-09 14:00
      Until Dawn concert Friday at 7 => again
      Leave early on Friday => again
      Early Friday => again
      Breakfast early Friday at 7 => again
      Early in the morning Friday at 6 => title
      Friday early in the morning at 6 => title
      Early Friday morning at 6 run => again
      Run Friday early morning at 6 => [Run] 2027-01-08 06:00
      Dinner tonight at 4 PM => [Dinner] 2027-01-05 16:00
      Dinner tonight at 4:30 PM => [Dinner] 2027-01-05 16:30
      Flight tonight at 4 AM => [Flight] 2027-01-06 04:00
      Flight tonight at 4:30 AM => [Flight] 2027-01-06 04:30
      Flight Friday night at 4:59 => again
      Flight tonight at 3:59 => [Flight] 2027-01-06 03:59
      Flight tonight at 5 => [Flight] 2027-01-05 17:00
      Flight tonight from 4 to 6 => again
      Party tonight from 11 to 4 => [Party] 2027-01-05 23:00 to 2027-01-06 04:00
      Party tonight from 8 to 4:30 => [Party] 2027-01-05 20:00 to 2027-01-06 04:30
      Flight tonight at four thirty => again
      Dinner Friday at 4:30 at night => again
      Two week follow-up Friday at 10 AM => [Two week follow-up] 2027-01-08 10:00
      Two week vacation July 3 => [Two week vacation] 2027-07-03 to 2027-07-16
      Two week trip on July 3 => [Two week trip] 2027-07-03 to 2027-07-16
      Two week break from July 3 => [Two week break] 2027-07-03 to 2027-07-16
      Two week intensive July 3 => again
      Two week notice Friday => again
      2 week old puppy visit Friday => [2 week old puppy visit] 2027-01-08
      3 week scan Friday at 9 => [3 week scan] 2027-01-08 09:00
      Two week visit with Grandma July 3 => [Two week visit with Grandma] 2027-07-03 to 2027-07-16
      Two week visit Friday at 10 => [Two week visit] 2027-01-08 10:00
      Three day weekend trip Friday => again
      Two day workshop Friday => [Two day workshop] 2027-01-08 to 2027-01-09
      10 day follow up Friday => [10 day follow up] 2027-01-08
      3 day check Friday at 2 => [3 day check] 2027-01-08 14:00
      One hour follow up Friday at 2 => [One hour follow up] 2027-01-08 14:00 to 15:00
      2 hour visit Friday at 2 => [2 hour visit] 2027-01-08 14:00 to 16:00
      Two week check up in two weeks => [Two week check up] 2027-01-19
      Two week summer camp July 3 => [Two week summer camp] 2027-07-03 to 2027-07-16
      Two week family vacation July 3 => [Two week family vacation] 2027-07-03 to 2027-07-16
      Two week long trip July 3 => [Two week long trip] 2027-07-03 to 2027-07-16
      Dentist next Friday the 8th at 3 => [Dentist] 2027-01-08 15:00
      Dentist next Friday the 14th at 3 => again
      Dentist next Friday at 3 => [Dentist] 2027-01-15 15:00
      Next Friday the 15th dentist at 3 => again
      Dentist next, Friday January 15 at 3 => [Dentist next] 2027-01-15 15:00
      Dentist the week after next Friday the 15th => again
      Trip next Friday the 15th to Sunday the 17th => [Trip] 2027-01-15 to 2027-01-17
      Dentist last Friday the 15th at 3 => again
      Dentist Friday the 15th 3:30 => again
      Dentist Friday the 15th 3 => again
      Dentist the 15th 10 => day [Dentist the 15th 10]
      See the 5th 3 PM show Friday => again
      The 3rd 5 PM class tomorrow => again
      Dentist Friday the 15th 3 PM to 4 PM => [Dentist] 2027-01-15 15:00 to 16:00
      Dentist the 15th 3 PM for an hour => [Dentist] 2027-01-15 15:00 to 16:00
      Half day Friday => [Half day] 2027-01-08
      Half-day Friday => [Half-day] 2027-01-08
      Half day Friday at 1 => [Half day] 2027-01-08 13:00
      Half day at 1 => day [Half day]
      Half day tomorrow => [Half day] 2027-01-06
      Half day today => [Half day] 2027-01-05
      School half day Friday => [School half day] 2027-01-08
      Take a half day Friday => again
      Work for half a day Friday => again
      Work for a half day Friday => again
      Work for half day Friday => again
      Work half day Friday => [Work half day] 2027-01-08
      Two half days Friday => again
      Half day trip Friday at 9 => [Half day trip] 2027-01-08 09:00
      Day and a half Friday => [Day and a half] 2027-01-08
      Last day of school June 11 => [Last day of school] 2027-06-11
      The last day of school is June 11 => [The last day of school] 2027-06-11
      Last day of school at noon => day [Last day of school]
      Party on the last day of school at 3 => day [Party on the last day of school]
      Party last day of school at 3 => day [Party last day of school]
      Rent due last day of the month => again
      Rent due the last day of month => again
      Party last day of June => again
      Party last day of the year => again
      Last day of summer camp August 6 => [Last day of summer camp] 2027-08-06
      Last day of the fair Saturday => [Last day of the fair] 2027-01-09
      Last day of spring break March 19 => [Last day of spring break] 2027-03-19
      Last day to register January 8 => [Last day to register] 2027-01-08
      Last day for early registration January 8 => [Last day for early registration] 2027-01-08
      Last day at work Friday => [Last day at work] 2027-01-08
      Last day of March Madness April 5 => again
      Last day Friday => again
      Last day of each month pay rent => repeats [Last day of each month pay rent]
      Pay rent every last day of the month => again
      Last day of 2nd grade June 11 => [Last day of 2nd grade] 2027-06-11
      Last day before break Friday => again
      Emma's last day Friday => again
      Friday the 15th dentist at 3 => again
      Friday the 2nd grade sings at 9 => again
      Friday 2nd grade concert at 6 => [2nd grade concert] 2027-01-08 18:00
      Dinner tonight from 4 to 6 PM => [Dinner] 2027-01-05 16:00 to 18:00
      Dinner tonight from 4:30 PM to 6 => [Dinner] 2027-01-05 16:30 to 18:00
      Dinner Friday night at 4:30 PM => [Dinner] 2027-01-08 16:30
      Bring cookies for 4H Thursday => again
      Two week vacation from July 3 to July 16 => again
      Two week notice before vacation July 3 => again
      6 week class starts Monday at 5 => [6 week class starts] 2027-01-11 17:00
      Two week check at camp Friday => [Two week check at camp] 2027-01-08
      Massage Friday at 2 for an hour & a half => again
    `,
  },
  {
    said: '2027-03-13 22:30',
    about: 'from the second review',
    rows: `
      Feed the baby in 5 hours => [Feed the baby] 2027-03-14 03:30
      Party tonight from 11 PM to 2:30 AM => [Party] 2027-03-13 23:00 to 2027-03-14 02:30
      Flight tomorrow 1:30 AM to 4 AM => [Flight] 2027-03-14 01:30 to 04:00
    `,
  },
  {
    said: '2026-10-31 21:00',
    about: 'from the second review',
    rows: `
      Trick or treating tonight at 9:30 => [Trick or treating] 2026-10-31 21:30
      All Saints Day mass tomorrow at 9 => [All Saints Day mass] 2026-11-01 09:00
    `,
  },
]

function outcome(text: string, said: SaidWhen): string {
  const result = readSpokenEvent(text, said)
  if (!result.ok) return result.what + (result.title ? ` [${result.title}]` : '')
  const { title, start, end, allDay } = result.event
  const [first, last] = [start.slice(0, 10), end.slice(0, 10)]
  if (allDay) return `[${title}] ${first}${last === first ? '' : ` to ${last}`}`
  return `[${title}] ${first} ${start.slice(11, 16)}${result.endSaid ? ` to ${last === first ? '' : `${last} `}${end.slice(11, 16)}` : ''}`
}

describe.each(SENTENCES)('$about, said on $said', ({ said, rows }) => {
  const [today, clock] = said.split(' ')
  const [hour, minute] = clock!.split(':').map(Number)
  const lines = rows.split('\n').map((line) => line.trim()).filter(Boolean)
  it.each(lines)('%s', (line) => {
    const [text, expected] = line.split(' => ')
    expect(outcome(text!, { today: today!, minute: hour! * 60 + minute! })).toBe(expected)
  })
})
