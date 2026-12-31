import CryptoKit
import EventKit
import Foundation

private func reply<T: Encodable>(_ value: T) -> Never {
    guard let data = try? JSONEncoder().encode(value) else { exit(1) }
    FileHandle.standardOutput.write(data)
    exit(0)
}

private func fail(_ code: String) -> Never { reply(["error": code]) }

// Keep the provider separate from the source title, which can contain an email address.
private func account(_ source: EKSource?) -> String {
    switch source?.sourceType {
    case .local: return "On My Mac"
    case .exchange: return "Exchange"
    case .calDAV:
        switch source?.title.lowercased() {
        case "icloud": return "iCloud"
        case "google": return "Google"
        default: return "CalDAV"
        }
    case .subscribed: return "Subscribed"
    case .birthdays: return "Birthdays"
    default: return "Apple Calendar"
    }
}

private func clean(_ value: String?, limit: Int) -> String? {
    guard let value else { return nil }
    var result = value.trimmingCharacters(in: .whitespacesAndNewlines)
    if result.utf16.count > limit {
        result = String(decoding: result.utf16.prefix(limit), as: UTF16.self)
    }
    return result.isEmpty ? nil : result
}

private func link(_ value: URL?) -> String? {
    guard let value, value.scheme?.lowercased() == "https", value.host?.isEmpty == false,
          value.user == nil, value.password == nil, value.absoluteString.utf16.count <= 2000
    else { return nil }
    return value.absoluteString
}

private struct Query: Decodable {
    let all: Bool?
    let calendarIds: [String]
    let start: String
    let end: String
}

private struct Row: Encodable {
    let id: String
    let calendarId: String
    var sourceLabel: String?
    let title: String
    let startAt: String
    let endAt: String
    let allDay: Bool
    let location: String?
    let url: String?
    let pending: Bool
    let free: Bool
    let meetingKey: String?
}

private struct EventWindow: Encodable {
    let events: [Row]
    let missing: Int
}

private struct Formats {
    let instant: ISO8601DateFormatter = {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fmt
    }()

    // EventKit supplies floating dates, including all-day events, in the default zone.
    let day: DateFormatter = {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.calendar = Calendar(identifier: .gregorian)
        fmt.timeZone = TimeZone.current
        fmt.dateFormat = "yyyy-MM-dd"
        return fmt
    }()

    func format(_ date: Date, allDay: Bool) -> String {
        allDay ? day.string(from: date) : instant.string(from: date)
    }
}

// External identifiers can themselves contain an account address. Keep them local and
// distinguish the same event across calendars and across occurrences of a series.
private func digest(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}

private func row(_ event: EKEvent, formats: Formats) -> Row? {
    guard event.status != .canceled, let start = event.startDate, let end = event.endDate,
          let calendar = event.calendar?.calendarIdentifier else { return nil }
    // Only use the local participant's RSVP flag. Never serialize attendees or notes.
    let rsvp = event.attendees?.first(where: { $0.isCurrentUser })?.participantStatus
    if rsvp == .declined { return nil }
    let allDay = event.isAllDay
    let startAt = formats.format(start, allDay: allDay)
    var endAt = formats.format(end, allDay: allDay)
    if allDay && endAt == startAt {
        guard let next = formats.day.calendar.date(byAdding: .day, value: 1, to: start) else { return nil }
        endAt = formats.day.string(from: next)
    }
    guard endAt > startAt else { return nil }
    let recurring = event.hasRecurrenceRules || event.isDetached
    let original = recurring ? formats.format(event.occurrenceDate ?? start, allDay: allDay) : ""
    let external: String? = event.calendarItemExternalIdentifier
    let uid = external.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    let id = digest(try! JSONEncoder().encode([calendar, uid ?? event.calendarItemIdentifier, original]))
    // The same UID may identify an entire series. Compare this key only with exact start and end.
    let meetingKey = uid.map { digest(Data($0.utf8)) }
    return Row(id: id, calendarId: calendar, title: clean(event.title, limit: 500) ?? "Untitled event",
               startAt: startAt, endAt: endAt, allDay: allDay,
               location: clean(event.location, limit: 1000), url: link(event.url), pending: rsvp == .pending,
               free: event.availability == .free, meetingKey: meetingKey)
}

private func authorization() -> String {
    let status = EKEventStore.authorizationStatus(for: .event)
    if #available(macOS 14, *) {
        if status == .fullAccess { return "granted" }
        if status == .writeOnly { return "writeOnly" }
    } else if status == .authorized { return "granted" }
    switch status {
    case .notDetermined: return "notDetermined"
    case .restricted: return "restricted"
    default: return "denied"
    }
}

@main
private struct CalendarReader {
    static func main() async {
        let args = CommandLine.arguments
        guard args.count == 2, ["--probe", "--connect", "--calendars", "--events"].contains(args[1])
        else { fail("invalid") }
        let mode = args[1]
        if mode == "--probe" { reply(["status": authorization()]) }
        let formats = Formats()
        var range: (Bool, Set<String>, Date, Date)?
        if mode == "--events" {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            guard let query = try? JSONDecoder().decode(Query.self, from: data),
                  (query.all == true) == query.calendarIds.isEmpty, !query.calendarIds.contains(""),
                  let start = formats.instant.date(from: query.start),
                  let end = formats.instant.date(from: query.end),
                  start < end, end.timeIntervalSince(start) <= 1461 * 86400
            else { fail("invalid") }
            range = (query.all == true, Set(query.calendarIds), start, end)
        }

        // A background refresh never requests permission, even after a privacy reset.
        guard mode == "--connect" || authorization() == "granted" else { fail("permission") }
        let store = EKEventStore()
        if mode == "--connect", authorization() != "granted" {
            do {
                if #available(macOS 14, *) {
                    guard try await store.requestFullAccessToEvents() else { fail("permission") }
                } else {
                    guard try await store.requestAccess(to: .event) else { fail("permission") }
                }
            } catch { fail("permission") }
        }
        guard authorization() == "granted" else { fail("permission") }
        let calendars = store.calendars(for: .event)
        guard let (all, selected, start, end) = range else {
            reply(calendars.map { calendar in
                var item = ["id": calendar.calendarIdentifier,
                            "title": clean(calendar.title, limit: 500) ?? "Untitled calendar",
                            "account": account(calendar.source)]
                // Only the explicit local account picker needs the source's display name.
                if mode == "--connect" {
                    item["accountLabel"] = clean(calendar.source?.title, limit: 100)
                }
                return item
            })
        }
        // Resolve the selection, labels and events in one store snapshot. Only the
        // explicit "all" choice expands to calendars connected since the last read.
        let sources = calendars.filter { all || selected.contains($0.calendarIdentifier) }
        guard !sources.isEmpty else { fail("missing") }
        var labels = [String: String]()
        for source in sources {
            let title = clean(source.title, limit: 500) ?? "Untitled calendar"
            labels[source.calendarIdentifier] = account(source.source) + " · " + title
        }
        let predicate = store.predicateForEvents(withStart: start, end: end, calendars: sources)
        var seen = Set<String>()
        var events = [Row]()
        for event in store.events(matching: predicate) {
            guard var item = row(event, formats: formats), let label = labels[item.calendarId],
                  seen.insert(item.id).inserted else { continue }
            item.sourceLabel = label
            events.append(item)
        }
        guard authorization() == "granted" else { fail("permission") }
        reply(EventWindow(events: events, missing: all ? 0 : selected.subtracting(labels.keys).count))
    }
}
