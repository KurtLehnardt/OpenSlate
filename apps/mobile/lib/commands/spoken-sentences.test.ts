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
      Dentist early tomorrow at 6 => [Dentist] 2026-12-30 06:00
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
