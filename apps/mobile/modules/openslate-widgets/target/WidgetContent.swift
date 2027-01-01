import Foundation

/// When the calendar widgets show what, and which lines each size lists (docs/specs/widgets.md, sections 4.2 and 5).
/// The words and the rules of the day are those of the file: nothing here formats a time or does arithmetic with days.
/// It needs only Foundation, so that ../swift.test.ts can run it.

/// The sentences that only the widgets say. All others come in the file.
enum WidgetWords {
  static let update = "Open OpenSlate to update"
  static let fill = "Open OpenSlate to fill this widget"
  /// What VoiceOver says where iOS hides the content.
  static let hidden = "Hidden"
  static let opensEvent = "Opens the event"
  static let opensDay = "Opens the day in the calendar"
  static func more(_ count: Int) -> String { "+ \(count) more" }
}

/// The content of one state of the file.
struct WidgetDay: Equatable {
  typealias Line = WidgetReader.Event

  /// The first events of the next day that has any.
  struct Next: Equatable {
    let day: String
    let link: String
    let events: [Line]
    let more: Int
  }

  /// A line under the card. `isNow`: it is on.
  struct Row: Equatable {
    let line: Line
    let isNow: Bool
  }

  let title: String
  let link: String
  let note: String?
  let unread: String?
  /// "Next", "Now" or "Today"; nil without an event on the card.
  let label: String?
  let card: Line?
  /// The event on the card is running: the file's sentence about it then begins with the label.
  let isOn: Bool
  /// "Nothing more today" and the like; nil with a time left today, and while a calendar is unread.
  let calm: String?
  /// Nothing with a time is left: the card, if there is one, is an all-day event.
  let isCalm: Bool
  let allDay: [Line]
  let running: [Line]
  let later: [Line]
  /// Events of today that the file left out.
  let more: Int
  let next: Next?

  /// No list of a household is longer than this, and a larger number cannot overflow a sum.
  private static func count(_ value: Int) -> Int { min(max(value, 0), 9_999) }

  init(_ state: WidgetReader.State, of snapshot: WidgetReader.Snapshot) {
    let lines = { (indices: [Int]) in indices.compactMap(snapshot.event) }
    title = state.day
    link = state.dayLink
    note = state.note
    unread = state.unread
    label = state.card.label
    card = state.card.event.flatMap(snapshot.event)
    isOn = state.card.kind == "now"
    calm = state.card.text
    isCalm = state.card.kind != "next" && state.card.kind != "now"
    allDay = lines(state.allDay)
    running = lines(state.running)
    later = lines(state.later)
    more = Self.count(state.more)
    next = state.after.map { Next(day: $0.day, link: $0.dayLink, events: lines($0.events), more: Self.count($0.more)) }
  }

  init(title: String, link: String, label: String?, card: Line?, calm: String? = nil, isCalm: Bool = false, allDay: [Line] = [], later: [Line] = [], next: Next? = nil) {
    self.title = title
    self.link = link
    note = nil
    unread = nil
    self.label = label
    self.card = card
    isOn = false
    self.calm = calm
    self.isCalm = isCalm
    self.allDay = allDay
    running = []
    self.later = later
    more = 0
    self.next = next
  }

  /// Today's events with a time beside the card: those that are on, then those to come.
  var timed: [Row] { running.map { Row(line: $0, isNow: true) } + later.map { Row(line: $0, isNow: false) } }
  /// With nothing timed left, the all-day event that stands on the card of a size that does not list them: the one the
  /// file put there, which is also the first of `allDay`, or that first one where the file says "Nothing more today"
  /// (section 2.3). A count beside those words would say that there is more today after all.
  private var eventOfDay: Line? { isCalm ? card ?? (calm == nil ? nil : allDay.first) : nil }

  /// What VoiceOver reads for an event on the card: the label, then the file's sentence.
  func say(card line: Line) -> String {
    guard let label, !label.isEmpty, !isOn else { return line.say }
    return "\(label): \(line.say)"
  }

  // MARK: - The small widget: one event

  struct Small: Equatable {
    let label: String?
    let line: Line?
    /// What VoiceOver reads for the line.
    let say: String?
    let calm: String?
    /// The one place that a tap on the small widget opens.
    let link: String
  }

  var small: Small {
    if let card { return Small(label: label, line: card, say: say(card: card), calm: nil, link: card.link) }
    if let next, let first = next.events.first { return Small(label: next.day, line: first, say: "\(next.day): \(first.say)", calm: calm, link: first.link) }
    return Small(label: nil, line: nil, say: nil, calm: calm, link: link)
  }

  // MARK: - The medium widget: the card and up to two lines

  struct Medium: Equatable {
    let card: Line?
    let rows: [Row]
    /// Today's events that are not shown.
    let hidden: Int
    /// The next day's heading and first events, when nothing with a time is left today.
    let next: Next?
  }

  /// Beside a card without an event ("Nothing more today") the lines are today's all-day events.
  func medium(rows limit: Int) -> Medium {
    let listsAllDay = isCalm && card == nil
    let lines = listsAllDay ? allDay.map { Row(line: $0, isNow: false) } : timed
    let shown = Array(lines.prefix(limit))
    let onCard = isCalm ? (shown.isEmpty ? eventOfDay : nil) : card
    let unlisted = max(0, allDay.count - (isCalm && onCard != nil ? 1 : 0))
    let hidden = more + unlisted + timed.count - shown.count
    var following: Next?
    if isCalm, shown.isEmpty, limit > 0, let next, !next.events.isEmpty {
      following = Next(day: next.day, link: next.link, events: Array(next.events.prefix(limit)), more: 0)
    }
    return Medium(card: onCard, rows: shown, hidden: hidden, next: following)
  }

  // MARK: - The large widget: all-day events, the card, the rest of today and the next day

  struct Large: Equatable {
    let allDay: [Line]
    let card: Line?
    let rows: [Row]
    /// Today's events that are not shown.
    let hidden: Int
    /// `more` counts the events of that day that are not shown.
    let next: Next?
  }

  func large(allDay allDayLimit: Int, rows rowLimit: Int, next nextLimit: Int) -> Large {
    let days = Array(allDay.prefix(allDayLimit))
    let rows = Array(timed.prefix(rowLimit))
    // A list of the all-day events says the calm words; without one the card names the event (section 2.3).
    let onCard = days.isEmpty ? eventOfDay : nil
    let unlisted = max(0, allDay.count - days.count - (onCard != nil ? 1 : 0))
    let hidden = more + unlisted + timed.count - rows.count
    var following: Next?
    if nextLimit > 0, let next, !next.events.isEmpty {
      let events = Array(next.events.prefix(nextLimit))
      following = Next(day: next.day, link: next.link, events: events, more: next.more + next.events.count - events.count)
    }
    return Large(allDay: days, card: isCalm ? onCard : card, rows: rows, hidden: hidden, next: following)
  }
}

/// What a calendar widget shows at one instant.
enum WidgetMoment: Equatable {
  case day(WidgetDay)
  /// The file has ended: the app was not opened for a while.
  case old
  /// No file that this build can use.
  case nothing
  /// iOS does not hand the file out yet.
  case hidden
}

/// The timeline: what is shown from when on, and when iOS is to ask again.
struct WidgetPlan: Equatable {
  struct Entry: Equatable {
    /// Seconds since 1970.
    let at: Double
    let moment: WidgetMoment
  }

  let entries: [Entry]
  /// Nil: not by itself. The app reloads the widgets after each write.
  let again: Double?

  static let mostEntries = 40
  static let ahead: Double = 48 * 60 * 60
  /// Before the first unlock, and the shortest wait before iOS is asked to come again.
  static let retry: Double = 60 * 60
  /// The longest.
  static let longest: Double = 24 * 60 * 60

  /// Every state of the next 48 hours, each midnight of the file and its end, at most 40 entries. The later midnights
  /// are there because iOS may ask much later than it is told to: the widget must not go on showing yesterday as today.
  static func of(_ result: WidgetReader.Result, now: Double) -> WidgetPlan {
    let snapshot: WidgetReader.Snapshot
    switch result {
    case .nothing: return WidgetPlan(entries: [Entry(at: now, moment: .nothing)], again: nil)
    case .unreadable: return WidgetPlan(entries: [Entry(at: now, moment: .hidden)], again: now + retry)
    case .snapshot(let read): snapshot = read
    }
    guard now < snapshot.until else { return WidgetPlan(entries: [Entry(at: now, moment: .old)], again: nil) }
    // A clock that stands before the file was written shows its first state.
    let current = snapshot.states.lastIndex { $0.from <= now } ?? 0
    let coming = (current + 1)..<snapshot.states.count
    let beginsDay = { (i: Int) in snapshot.states[i].dayLink != snapshot.states[i - 1].dayLink }
    // A file has seven days, so its midnights always fit; the other states share what is left beside now and the end.
    var others = mostEntries - 2 - coming.filter { beginsDay($0) && snapshot.states[$0].from < snapshot.until }.count
    var entries = [Entry(at: now, moment: .day(WidgetDay(snapshot.states[current], of: snapshot)))]
    /// Set where the first state is left out: from there on the timeline has only the midnights.
    var thinned: Double?
    for i in coming {
      let state = snapshot.states[i], last = entries[entries.count - 1].at
      guard state.from < snapshot.until, state.from > last else { continue }
      if !beginsDay(i) {
        if thinned != nil || state.from > now + ahead || others <= 0 {
          thinned = thinned ?? last
          continue
        }
        others -= 1
      }
      // Only a file with more midnights than any that the app writes comes here.
      if entries.count == mostEntries - 1 {
        thinned = thinned ?? last
        break
      }
      entries.append(Entry(at: state.from, moment: .day(WidgetDay(state, of: snapshot))))
    }
    entries.append(Entry(at: snapshot.until, moment: .old))
    if thinned == nil, snapshot.until <= now + ahead { return WidgetPlan(entries: entries, again: nil) }
    return WidgetPlan(entries: entries, again: max(min(thinned ?? snapshot.until, now + longest), now + retry))
  }
}

/// The link of the file as a URL, and the day's when it cannot be used. A link can hold text from a feed, so it is only
/// ever opened, never shown, and only a link into the app is opened.
enum WidgetLink {
  static func url(_ link: String, or day: String) -> URL? {
    for text in [link, day] {
      if let url = URL(string: text), url.scheme == "skylite" { return url }
    }
    return nil
  }
}

/// What the gallery and the placeholder show: an invented family, never the content of the file.
enum WidgetSample {
  private static func line(_ title: String, _ lead: String, _ time: String, _ color: String) -> WidgetDay.Line {
    WidgetDay.Line(title: title, lead: lead, time: time, color: color, say: "\(title), \(time)", link: "")
  }

  static let day = WidgetDay(
    title: "Thursday, May 13",
    link: "",
    label: "Next",
    card: line("Football practice", "4:30 PM", "4:30 to 5:30 PM", "#2E7D32"),
    later: [line("Piano lesson", "6:00 PM", "6:00 to 6:45 PM", "#1565C0"), line("Parents' evening", "7:30 PM", "7:30 to 8:30 PM", "#8E24AA")],
    next: WidgetDay.Next(day: "Tomorrow", link: "", events: [line("Dentist", "9:00 AM", "9:00 to 9:30 AM", "#1565C0")], more: 0)
  )
}
