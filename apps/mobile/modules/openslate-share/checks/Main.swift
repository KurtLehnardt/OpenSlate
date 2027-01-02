import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The checks that ../swift.test.ts compiles and runs on a Mac. It is in no build of the app.

func check(_ name: String, _ ok: Bool) { print("\(ok ? "ok" : "FAIL") \(name)") }

let files = FileManager.default
let day: TimeInterval = 24 * 60 * 60

func names(_ url: URL) -> [String] { ((try? files.contentsOfDirectory(atPath: url.path)) ?? []).sorted() }

/// A new pair of folders, as the App Group and the Library folder of the app.
struct Place {
  let container: URL
  let own: URL
  var root: URL { container.appendingPathComponent(SharedItems.folder) }
  var items: SharedItems { SharedItems(container: container, own: own) }
  var note: URL { own.appendingPathComponent("Application Support/\(SharedItems.note)") }

  init(_ base: URL) throws {
    let at = base.appendingPathComponent(UUID().uuidString)
    container = at.appendingPathComponent("group")
    own = at.appendingPathComponent("Library")
    for url in [container, own] { try files.createDirectory(at: url, withIntermediateDirectories: true) }
  }

  @discardableResult func add(_ text: String, now: Date = Date()) throws -> String {
    let draft = try items.begin(now: now)
    try items.finish(draft, [.text(text)])
    return String(draft.lastPathComponent.dropFirst("draft-".count))
  }
}

func save(_ providers: [NSItemProvider], _ texts: [String] = [], to place: Place) async -> ShareInput.Problem? {
  do {
    try await ShareInput.save(providers, texts: texts, to: place.items)
    return nil
  } catch {
    return error as? ShareInput.Problem ?? .failed
  }
}

/// The parts of the only item that waits.
func parts(_ place: Place) -> [[String: String]] {
  let items = place.items
  let waiting = items.waiting()
  guard waiting.count == 1, let text = items.read(waiting[0]), let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
    json["version"] as? Int == 1
  else { return [] }
  return json["parts"] as? [[String: String]] ?? []
}

func text(_ value: String) -> NSItemProvider { NSItemProvider(object: value as NSString) }
func link(_ value: String) -> NSItemProvider { NSItemProvider(object: URL(string: value)! as NSURL) }
func picture(_ url: URL, _ type: UTType = .jpeg) -> NSItemProvider { file(url, type) }

/// `address`: as Files does it, the address of the file is there too.
func file(_ url: URL, _ type: UTType, address: Bool = false, name: String? = nil) -> NSItemProvider {
  let provider = NSItemProvider()
  provider.registerFileRepresentation(forTypeIdentifier: type.identifier, fileOptions: [], visibility: .all) { done in
    done(url, false, nil)
    return nil
  }
  if address { provider.registerObject(url as NSURL, visibility: .all) }
  provider.suggestedName = name
  return provider
}

/// A file of zeros that takes no room on the disk.
func hollow(_ url: URL, _ size: Int) throws {
  files.createFile(atPath: url.path, contents: nil)
  let handle = try FileHandle(forWritingTo: url)
  try handle.truncate(atOffset: UInt64(size))
  try handle.close()
}

/// A picture with one colour, and the place where it was taken.
func draw(_ url: URL, _ width: Int, _ height: Int, _ type: UTType = .jpeg, clear: Bool = false, turned: Int = 1) {
  let alpha = clear ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast
  let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: alpha.rawValue)!
  if !clear {
    context.setFillColor(CGColor(red: 0, green: 0.5, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  }
  let target = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil)!
  let more: [CFString: Any] = [
    kCGImagePropertyOrientation: turned,
    kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 12.5, kCGImagePropertyGPSLatitudeRef: "N"],
    kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFModel: "Invented camera"],
  ]
  CGImageDestinationAddImage(target, context.makeImage()!, more as CFDictionary)
  CGImageDestinationFinalize(target)
}

func facts(_ url: URL) -> [CFString: Any] {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return [:] }
  return CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
}
func size(_ url: URL) -> [Int] { [facts(url)[kCGImagePropertyPixelWidth] as? Int ?? 0, facts(url)[kCGImagePropertyPixelHeight] as? Int ?? 0] }

/// How bright the first point is, 0 to 255.
func brightness(_ url: URL) -> Int {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return -1 }
  var pixel = [UInt8](repeating: 0, count: 4)
  let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  context.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
  return Int(pixel[0])
}

func folder(_ base: URL) async throws {
  let place = try Place(base)
  check("nothing is there at first", place.items.waiting() == [])
  let draft = try place.items.begin()
  check("an item that is not finished is not seen", place.items.waiting() == [] && names(place.root).count == 1)
  try place.items.finish(draft, [.text("Soup")])
  let items = place.items
  let name = items.waiting().first ?? ""
  check("a finished item is seen", items.waiting().count == 1 && names(place.root) == [name])
  check("the folder is in no backup", (try? place.root.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true)
  check("the folder of the widgets is left alone", (try? place.root.deletingLastPathComponent().resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup != true)
  check("the content names version and parts", items.read(name)?.contains("\"version\":1") == true && parts(place) == [["kind": "text", "text": "Soup"]])

  let taken = items.take(name)
  check("an item is taken once", taken != nil && items.take(name) == nil && place.items.take(name) == nil)
  check("a taken item no longer waits, and its text is gone", items.waiting() == [] && names(taken!) == [] && items.read(name) == nil)
  check("what was taken stays while the app runs", items.waiting() == [] && files.fileExists(atPath: taken!.path))
  _ = place.items.waiting()
  check("the next start of the app deletes what was taken", !files.fileExists(atPath: taken!.path))

  // Order, age and number.
  let now = Date()
  let second = try place.add("2", now: now.addingTimeInterval(-60))
  let first = try place.add("1", now: now.addingTimeInterval(-120))
  check("the oldest comes first", place.items.waiting(now: now) == [first, second])
  check("seven days later both are gone", place.items.waiting(now: now.addingTimeInterval(7 * day)) == [] && names(place.root) == [])
  try place.add("ahead", now: now.addingTimeInterval(8 * day))
  check("a time far ahead does not last for ever", place.items.waiting(now: now) == [])
  for _ in 0..<SharedItems.maxWaiting { try place.add("x") }
  var full = false
  do { _ = try place.items.begin() } catch SharedItems.Problem.full { full = true }
  check("there is room for twenty", full && place.items.waiting().count == SharedItems.maxWaiting)
  check("the sheet says so", await save([text("one more")], to: place) == .full)

  // An extension that iOS ended.
  let left = try Place(base)
  _ = try left.items.begin(now: now.addingTimeInterval(-2 * 60 * 60))
  _ = try left.items.begin(now: now)
  check("a draft that was left behind goes after an hour", left.items.waiting(now: now) == [] && names(left.root).count == 1)

  // Names and things that are none of ours.
  let odd = try Place(base)
  let good = try odd.add("good")
  for name in ["notes.txt", "..hidden", String(good.dropLast()), good.lowercased(), "+" + good.dropFirst()] {
    try files.createDirectory(at: odd.root.appendingPathComponent(name), withIntermediateDirectories: true)
  }
  check("other names are deleted and not seen", odd.items.waiting() == [good] && names(odd.root) == [good])
  let bad = ["", "..", "../\(good)", "\(good)/..", "/etc/hosts", "draft-\(good)"]
  check("a name with a path reads, takes and deletes nothing", bad.allSatisfy { odd.items.read($0) == "" && odd.items.take($0) == nil })
  bad.forEach { odd.items.drop($0) }
  check("the good one is still there", odd.items.waiting() == [good])
  odd.items.drop(good)
  check("drop deletes it", odd.items.waiting() == [])

  // Links in the folder are not followed.
  let outside = base.appendingPathComponent("outside-\(UUID().uuidString)")
  try files.createDirectory(at: outside, withIntermediateDirectories: true)
  let secret = outside.appendingPathComponent(SharedItems.content)
  try Data("secret".utf8).write(to: secret)
  let linked = try Place(base)
  let whole = try linked.add("a")
  try files.removeItem(at: linked.root.appendingPathComponent(whole))
  try files.createSymbolicLink(at: linked.root.appendingPathComponent(whole), withDestinationURL: outside)
  check("an item that is a link is not read or taken", linked.items.read(whole) == "" && linked.items.take(whole) == nil)
  linked.items.drop(whole)
  check("deleting the link leaves what it points to", names(linked.root) == [] && files.fileExists(atPath: secret.path))
  let inner = try linked.add("b")
  let item = linked.root.appendingPathComponent(inner)
  try files.removeItem(at: item.appendingPathComponent(SharedItems.content))
  try files.createSymbolicLink(at: item.appendingPathComponent(SharedItems.content), withDestinationURL: secret)
  try files.createSymbolicLink(at: item.appendingPathComponent("1.jpg"), withDestinationURL: secret)
  check("a content that is a link is not read", linked.items.read(inner) == "")
  try Data("x".utf8).write(to: item.appendingPathComponent("2.jpg"))
  try Data("x".utf8).write(to: item.appendingPathComponent("3.exe"))
  check("only real files of known kinds are taken", linked.items.take(inner).map(names) == ["2.jpg"] && files.fileExists(atPath: secret.path))
  let large = try linked.add("c")
  try Data(count: SharedItems.maxContent + 1).write(to: linked.root.appendingPathComponent(large).appendingPathComponent(SharedItems.content))
  check("a content that is too large is not read", linked.items.read(large) == "")
}

func erase(_ base: URL) throws {
  let place = try Place(base)
  check("a new app has nothing to erase", place.items.clear() && !SharedItems.mayBeLeft(own: place.own))
  let items = place.items
  let one = try place.add("one")
  try place.add("two")
  _ = items.waiting()
  check("the app notes that there may be something", SharedItems.mayBeLeft(own: place.own))
  check("the note is in no backup", (try? place.note.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true)
  let taken = items.take(one)!
  check("erase deletes what waits and what was taken", items.clear() && names(place.root) == [] && !files.fileExists(atPath: taken.path) && !SharedItems.mayBeLeft(own: place.own))

  // A folder that cannot be deleted now.
  try place.add("stays")
  let parent = place.root.deletingLastPathComponent()
  try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: parent.path)
  try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: place.root.path)
  check("an erase that did not work says so", !items.clear())
  check("until it has, nothing from before is shown", items.waiting() == [] && place.items.waiting() == [])
  try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: parent.path)
  try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: place.root.path)
  check("the next start of the app finishes it", place.items.waiting() == [] && names(place.root) == [])
  let later = try place.add("later")
  check("after that new items are shown", place.items.waiting() == [later])

  // A build without the extension after one with it.
  check("such a build says that something may be left", !SharedItems.clearLater(own: place.own))
  check("the next build with the extension deletes it first", place.items.waiting() == [] && names(place.root) == [])
  let never = try Place(base)
  check("a build that never had it says nothing", SharedItems.clearLater(own: never.own) && !files.fileExists(atPath: never.note.path))
}

func input(_ base: URL) async throws {
  func shared(_ providers: [NSItemProvider], _ texts: [String] = []) async throws -> (ShareInput.Problem?, [[String: String]], Place) {
    let place = try Place(base)
    let problem = await save(providers, texts, to: place)
    return (problem, parts(place), place)
  }

  // One address.
  let page = "https://www.example.com/soup?a=1#top"
  check("a web address", try await shared([link(page)]).1 == [["kind": "link", "url": page]])
  check("the address wins over the words and the picture beside it", try await shared([text("Look at this"), link(page)], ["Look"]).1 == [["kind": "link", "url": page]])
  for address in ["file:///etc/hosts", "skylite:///settings/data", "javascript:alert(1)", "https:///nowhere"] {
    let (problem, found, place) = try await shared([link(address)])
    if problem != .unsupported || !found.isEmpty || !names(place.root).isEmpty { print("FAIL address \(address)") }
  }
  check("other addresses are refused", true)
  check("an address that is too long is refused", try await shared([link("https://www.example.com/" + String(repeating: "a", count: 2048))]).0 == .longLink)

  // Text.
  check("text", try await shared([text("  Soup\n1 onion \n")]).1 == [["kind": "text", "text": "Soup\n1 onion"]])
  check("text that stands only beside the attachments", try await shared([], ["Soup"]).1 == [["kind": "text", "text": "Soup"]])
  check("several texts are one", try await shared([text("Soup"), text("1 onion")]).1 == [["kind": "text", "text": "Soup\n\n1 onion"]])
  check("the longest text", try await shared([text(String(repeating: "ä", count: ShareInput.maxText))]).1.first?["text"]?.count == ShareInput.maxText)
  check("a longer one is refused", try await shared([text(String(repeating: "a", count: ShareInput.maxText + 1))]).0 == .longText)
  check("text with many escapes stays within the size of the content", try await shared([text("a" + String(repeating: "\u{1}", count: ShareInput.maxText - 2) + "a")]).0 == .longText)
  let empty = try await shared([text("  \n ")])
  check("empty text is refused, and no draft is left", empty.0 == .unsupported && names(empty.2.root).isEmpty)
  check("nothing at all is refused", try await shared([]).0 == .unsupported)

  // Pictures.
  let photo = base.appendingPathComponent("photo.jpg")
  draw(photo, 4000, 3000, turned: 6)
  let small = base.appendingPathComponent("small.png")
  draw(small, 300, 200, .png, clear: true)
  let (problem, found, place) = try await shared([picture(photo), picture(small, .png)], ["My photo"])
  check("pictures, with a caption", problem == nil && found == [["kind": "file", "type": "image/jpeg"], ["kind": "file", "type": "image/jpeg"]])
  let item = place.items.take(place.items.waiting()[0])!
  let copies = ["1.jpg", "2.jpg"].map { item.appendingPathComponent($0) }
  check("each has its file, by its place", names(item) == ["1.jpg", "2.jpg"])
  check("a large one is made smaller and turned upright", size(copies[0]) == [2304, 3072])
  check("a small one keeps its size", size(copies[1]) == [300, 200])
  check("a clear ground becomes white", brightness(copies[1]) > 250)
  check("the place and the camera are gone", facts(copies[0])[kCGImagePropertyGPSDictionary] == nil && (facts(copies[0])[kCGImagePropertyTIFFDictionary] as? [CFString: Any])?[kCGImagePropertyTIFFModel] == nil)
  check("a long text wins over the pictures beside it", try await shared([picture(small, .png), text("Soup\n1 onion\n1 l water")]).1.first?["kind"] == "text")
  let many = try await shared((0..<7).map { _ in picture(small, .png) })
  check("seven pictures are refused before one is read", many.0 == .tooManyPictures && names(many.2.root).isEmpty)
  let broken = base.appendingPathComponent("broken.jpg")
  try Data("no picture".utf8).write(to: broken)
  let half = try await shared([picture(small, .png), picture(broken)])
  check("one that cannot be read refuses the whole item, and no draft is left", half.0 == .unreadablePicture && names(half.2.root).isEmpty)
  let huge = base.appendingPathComponent("huge.jpg")
  try hollow(huge, SharedPicture.maxBytes + 1)
  check("a picture that is too large is refused", try await shared([picture(huge)]).0 == .largePicture)

  // PDFs, calendar files and text files.
  let calendarType = UTType("com.apple.ical.ics")!
  let pdf = base.appendingPathComponent("plan.pdf")
  try Data("%PDF-1.4 plan".utf8).write(to: pdf)
  let calendar = base.appendingPathComponent("match.ics")
  try Data("BEGIN:VCALENDAR".utf8).write(to: calendar)
  let list = base.appendingPathComponent("list.txt")
  try Data("Soup\n1 onion".utf8).write(to: list)
  let pdfPart = ["kind": "file", "type": "application/pdf"]
  let onePdf = try await shared([file(pdf, .pdf, address: true)], ["plan.pdf"])
  check("a PDF from Files", onePdf.0 == nil && onePdf.1 == [pdfPart])
  let takenPdf = onePdf.2.items.take(onePdf.2.items.waiting()[0])!
  check("its file is the same, byte for byte", try names(takenPdf) == ["1.pdf"] && Data(contentsOf: takenPdf.appendingPathComponent("1.pdf")) == Data(contentsOf: pdf))
  check("the original is still there", files.fileExists(atPath: pdf.path))
  let oneCalendar = try await shared([file(calendar, calendarType)])
  check("a calendar file, and not as text", oneCalendar.1 == [["kind": "file", "type": "text/calendar"]])
  check("its file is taken too", oneCalendar.2.items.take(oneCalendar.2.items.waiting()[0]).map(names) == ["1.ics"])
  check("a short text beside a PDF is its caption", try await shared([file(pdf, .pdf), text("The plan")]).1 == [pdfPart])
  check("a longer one is kept with it", try await shared([file(pdf, .pdf), text("Hello\nthe plan\nis here")]).1 == [pdfPart, ["kind": "text", "text": "Hello\nthe plan\nis here"]])
  check("the address of a page wins over its PDF", try await shared([link(page), file(pdf, .pdf)]).1 == [["kind": "link", "url": page]])
  check("the PDF wins over its own address", try await shared([link("https://www.example.com/plan.PDF"), file(pdf, .pdf)]).1 == [pdfPart])
  let calendarPart = ["kind": "file", "type": "text/calendar"]
  check("a calendar file wins over its own address", try await shared([link("https://www.example.com/team.ics?week=1"), file(calendar, calendarType)]).1 == [calendarPart])
  check("the address of another file wins", try await shared([link("https://www.example.com/team.ics"), file(pdf, .pdf)]).1.first?["kind"] == "link")
  check("the address of a PDF alone is an address", try await shared([link("https://www.example.com/plan.pdf")]).1.first?["kind"] == "link")
  for several in [[file(pdf, .pdf), file(pdf, .pdf)], [file(pdf, .pdf), file(calendar, calendarType)], [file(pdf, .pdf), picture(small, .png)], [file(pdf, .pdf), file(list, .plainText, address: true)]] {
    let (problem, _, place) = try await shared(several)
    if problem != .tooManyFiles || !names(place.root).isEmpty { print("FAIL several files") }
  }
  check("several files are refused, and no draft is left", true)
  let fromFile = [["kind": "text", "text": "Soup\n1 onion", "from": "file"]]
  check("a text file says that it is one", try await shared([file(list, .plainText, address: true)]).1 == fromFile)
  check("also when only its name says so", try await shared([file(list, .plainText, name: "list.txt")]).1 == fromFile)
  check("a marked text with a name is none", try await shared([file(list, .plainText, name: "Mr. Soup")]).1.first?["from"] == nil)
  let words = "Elternabend f\u{FC}r alle\n12. M\u{E4}rz \u{2013} 19 Uhr"
  for encoding in [String.Encoding.windowsCP1252, .utf16] {
    let old = base.appendingPathComponent("old.txt")
    try words.data(using: encoding)!.write(to: old)
    let (problem, found, _) = try await shared([file(old, .plainText, address: true)])
    if problem != nil || found != [["kind": "text", "text": words, "from": "file"]] { print("FAIL text file \(encoding)") }
  }
  check("a text file of an older program is read too", true)
  let binary = base.appendingPathComponent("binary.txt")
  try Data([0xFF, 0x00, 0xD8, 0x00, 0x00, 0x81]).write(to: binary)
  let noText = try await shared([file(binary, .plainText, address: true)])
  check("a text file that is none says so", noText.0 == .unreadableFile && names(noText.2.root).isEmpty)
  for (type, most) in [(UTType.pdf, ShareInput.maxPdf), (calendarType, ShareInput.maxCalendar)] {
    let edge = base.appendingPathComponent("edge-\(most)")
    try hollow(edge, most)
    let fits = try await shared([file(edge, type)])
    let taken = fits.2.items.take(fits.2.items.waiting().first ?? "")
    if fits.0 != nil || taken.map(names)?.count != 1 { print("FAIL largest file \(type)") }
    try hollow(edge, most + 1)
    let over = try await shared([file(edge, type)])
    if over.0 != .largeFile || !names(over.2.root).isEmpty { print("FAIL too large file \(type)") }
  }
  check("the largest files are taken, larger ones refused, and no draft is left", true)
  let nothing = base.appendingPathComponent("nothing.pdf")
  try Data().write(to: nothing)
  let none = try await shared([file(nothing, .pdf)])
  check("an empty file is refused", none.0 == .unreadableFile && names(none.2.root).isEmpty)
  check("a folder is refused", try await shared([file(place.container, .pdf)]).0 == .unreadableFile)

  check("no message is long",ShareInput.Problem.allCases.allSatisfy { $0.words.count <= 70 && $0.words.hasSuffix(".") })

  // Cancel while it works.
  let cancelled = try Place(base)
  let work = Task { try await ShareInput.save([picture(photo)], texts: [], to: cancelled.items) }
  work.cancel()
  let result = await work.result
  var stopped = false
  if case .failure(let error) = result { stopped = error is CancellationError }
  check("Cancel saves nothing", stopped && names(cancelled.root).isEmpty)
}

/// When iOS offers OpenSlate. Each list is the types of one attachment.
func offered(_ rule: String) {
  let predicate = NSPredicate(format: rule)
  func offers(_ attachments: [String]...) -> Bool {
    predicate.evaluate(with: ["extensionItems": [["attachments": attachments.map { ["registeredTypeIdentifiers": $0] }]]] as NSDictionary)
  }
  let address = "public.file-url"
  let picture = ["public.jpeg"]
  check("offered for a web address, text and both", offers(["public.url"]) && offers(["public.utf8-plain-text"]) && offers(["public.plain-text"], ["public.url"]))
  check("offered for a page of Safari with more beside it", offers(["public.url"], ["com.apple.property-list"]))
  check("offered for pictures, also as files", offers(picture) && offers(["public.heic", address]) && offers(picture, picture, picture))
  check("offered for twenty pictures, and not for more", offersMany(predicate, 20) && !offersMany(predicate, 21))
  check("offered for a PDF, with and without the address of the file", offers(["com.adobe.pdf", address]) && offers(["com.adobe.pdf"]))
  check("offered for a calendar file", offers(["com.apple.ical.ics", address]) && offers(["com.apple.ical.ics"]))
  check("offered for a text file", offers(["public.plain-text", address]) && offers(["net.daringfireball.markdown", address]))
  check("offered for a PDF beside its web address", offers(["public.url"], ["com.adobe.pdf"]))
  check("not offered for Word files, archives, films and sound", ![["org.openxmlformats.wordprocessingml.document"], ["public.zip-archive"], ["public.mpeg-4"], ["public.mp3"]].contains { offers($0 + [address]) || offers($0) })
  check("not offered for two web addresses or for nothing", !offers(["public.url"], ["public.url"]) && !offers())
}
func offersMany(_ predicate: NSPredicate, _ number: Int) -> Bool {
  predicate.evaluate(with: ["extensionItems": [["attachments": Array(repeating: ["registeredTypeIdentifiers": ["public.jpeg"]], count: number)]]] as NSDictionary)
}

@main struct Main {
  static func main() async throws {
    setvbuf(stdout, nil, _IOLBF, 0)
    let base = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    try files.createDirectory(at: base, withIntermediateDirectories: true)
    try await folder(base)
    try erase(base)
    try await input(base)
    offered(CommandLine.arguments[2])
  }
}
