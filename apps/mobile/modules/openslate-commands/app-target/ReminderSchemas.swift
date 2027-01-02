import AppIntents
import Foundation
import GeoToolbox
import OpenSlateCommands
import UIKit

/// "Add milk to my groceries in OpenSlate", in one sentence, for Siri AI on iOS 27 (issue #565). Siri AI matches what people
/// say to the schemas of Apple, and the one for an item on a list is "create a reminder". Nothing here touches the
/// Reminders app, and no permission is needed.
///
/// A TRIAL: only a build with OPENSLATE_SIRI_SCHEMAS=1 contains this file (../app.plugin.js). It has one action and one list.
/// Apple demands every parameter and every property below, also those that OpenSlate has no use for. Xcode checks that when
/// it extracts the metadata, and not when it compiles.
///
/// WHAT IOS LEARNS OF THE HOUSEHOLD: the sentence of the command layer, which names the list, as "Add to Groceries" says it
/// too. No entity holds anything that is stored: the list has a fixed name, and the only items that are ever given out are the
/// last few that were just said. Nothing is put into the search index (docs/specs/smart-home.md, 5.8 and decision 3).
@available(iOS 27.0, *)
@AppIntent(schema: .reminders.createReminder)
struct AddGroceryItemIntent {
  static let title: LocalizedStringResource = "Add a Grocery Item"
  static let description = IntentDescription("Adds what you say to your grocery list in OpenSlate. It is for Siri. For a shortcut of your own, use Add to Groceries.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  var title: String
  var list: GroceryListEntity?
  var note: AttributedString?
  var isFlagged: Bool?
  var images: [IntentFile]
  var tags: Set<String>
  var urls: [URL]
  var dueDate: DateComponents?
  var recurrence: Calendar.RecurrenceRule?
  var locationTrigger: GroceryPlaceEntity?
  var section: GrocerySectionEntity?

  /// Something that the grocery list cannot keep. A reminder that never comes is worse than an item that was not added.
  private var hasMore: Bool {
    !(note?.characters.isEmpty ?? true) || isFlagged == true || !images.isEmpty || !tags.isEmpty || !urls.isEmpty || dueDate != nil || recurrence != nil
      || locationTrigger != nil || section != nil
  }

  /// The result says that the item exists. So whatever was not written ends as an error, with the sentence that says why.
  /// `list` is not looked at: GroceryListQuery finds only the groceries. Without one it may be any list, and "Add butter in
  /// OpenSlate" needs that to work.
  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<GroceryItemEntity> & ProvidesDialog {
    if hasMore { throw NotAdded(sentence: "OpenSlate can only add a name to the grocery list, without a date, a note or anything else. Nothing was added.") }
    let command = SpokenCommand("grocery.add", ["items": title], adds: true).orWaiting()
    let end = await command.end(start: { _ = (UIApplication.shared.delegate as? AppDelegate)?.startReactHost() })
    guard end.done else { throw NotAdded(sentence: end.sentence) }
    let item = GroceryItemEntity(id: command.id, title: title)
    GroceryItemQuery.keep(item)
    return .result(value: item, dialog: "\(end.sentence)")
  }
}

/// Says the sentence of the command layer.
@available(iOS 27.0, *)
struct NotAdded: Error, CustomLocalizedStringResourceConvertible {
  let sentence: String
  var localizedStringResource: LocalizedStringResource { "\(sentence)" }
}

// MARK: - The list

/// The one list that "Add to Groceries" uses, whatever its name in OpenSlate is (lib/commands/groceries.ts).
@available(iOS 27.0, *)
@AppEntity(schema: .reminders.list)
struct GroceryListEntity {
  static let defaultQuery = GroceryListQuery()

  let id: String
  var name: String
  var type: GroceryListType

  init() {
    id = "groceries"
    name = "Groceries"
    type = .standard
  }

  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "Groceries") }
}

@available(iOS 27.0, *)
@AppEnum(schema: .reminders.listType)
enum GroceryListType: String {
  case standard

  static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.standard: "Standard"]
}

/// Siri asks here which list was meant. It answers without the database, so also on a device that was not unlocked yet.
@available(iOS 27.0, *)
struct GroceryListQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [GroceryListEntity] {
    let groceries = GroceryListEntity()
    return identifiers.contains(groceries.id) ? [groceries] : []
  }

  /// Any other list is not found, so that "my hardware list" does not become the groceries.
  func entities(matching string: String) async throws -> [GroceryListEntity] { Self.means(string) ? [GroceryListEntity()] : [] }

  func suggestedEntities() async throws -> [GroceryListEntity] { [GroceryListEntity()] }

  /// "Groceries", "my grocery list", "the groceries list in OpenSlate".
  static func means(_ said: String) -> Bool {
    let words = said.lowercased().split { !$0.isLetter }.map(String.init)
    let names = words.filter { !["my", "our", "the", "list", "in", "on", "openslate"].contains($0) }
    return names == ["groceries"] || names == ["grocery"]
  }
}

// MARK: - The item

/// What was just said, as Siri gets it back. It is not read from the list.
@available(iOS 27.0, *)
@AppEntity(schema: .reminders.reminder)
struct GroceryItemEntity {
  static let defaultQuery = GroceryItemQuery()

  let id: String
  var title: String
  var note: AttributedString?
  var tags: Set<String>
  var urls: [URL]
  var dueDate: DateComponents?
  var recurrence: Calendar.RecurrenceRule?
  var isCompleted: Bool
  var isFlagged: Bool?
  var creationDate: Date?
  var completionDate: Date?
  var list: GroceryListEntity
  var locationTrigger: GroceryPlaceEntity?

  init(id: String, title: String) {
    self.id = id
    self.title = title
    tags = []
    urls = []
    isCompleted = false
    creationDate = Date()
    list = GroceryListEntity()
  }

  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)", subtitle: "Groceries") }
}

/// Gives back the last few items that were said, in case iOS asks for them again while it answers: one sentence can become
/// several calls. They are only in the memory of the app. Every other item is not found: what is on the list stays in the app.
@available(iOS 27.0, *)
struct GroceryItemQuery: EntityQuery {
  static let limit = 10
  @MainActor private static var last: [GroceryItemEntity] = []

  @MainActor
  static func keep(_ item: GroceryItemEntity) { last = (last.filter { $0.id != item.id } + [item]).suffix(limit) }

  @MainActor
  func entities(for identifiers: [String]) async throws -> [GroceryItemEntity] { Self.last.filter { identifiers.contains($0.id) } }
}

// MARK: - Demanded by the schema, and never there

@available(iOS 27.0, *)
@AppEntity(schema: .reminders.section)
struct GrocerySectionEntity {
  static let defaultQuery = GrocerySectionQuery()

  let id: String
  var name: String
  var list: GroceryListEntity

  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

@available(iOS 27.0, *)
struct GrocerySectionQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [GrocerySectionEntity] { [] }
  func entities(matching string: String) async throws -> [GrocerySectionEntity] { [] }
}

@available(iOS 27.0, *)
@AppEntity(schema: .reminders.locationTrigger)
struct GroceryPlaceEntity {
  static let defaultQuery = GroceryPlaceQuery()

  let id: String
  var place: PlaceDescriptor
  var event: GroceryPlaceEvent

  var displayRepresentation: DisplayRepresentation { "Place" }
}

@available(iOS 27.0, *)
@AppEnum(schema: .reminders.locationTriggerEvent)
enum GroceryPlaceEvent: String {
  case arrive
  case depart

  static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [.arrive: "Arrive", .depart: "Depart"]
}

@available(iOS 27.0, *)
struct GroceryPlaceQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [GroceryPlaceEntity] { [] }
  func entities(matching string: String) async throws -> [GroceryPlaceEntity] { [] }
}
