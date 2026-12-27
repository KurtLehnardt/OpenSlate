import CloudKit
import Foundation

/// The pending-invitation slot (docs/specs/household-sync.md, section 5).
///
/// When a person taps a household invitation link, iOS calls
/// `windowScene(_:userDidAcceptCloudKitShareWith:)` on the scene delegate, or, when
/// the tap starts the app, puts the invitation in the scene's connection options.
/// The config plugin (`app.plugin.js`) adds both to the `SceneDelegate` in the
/// generated `AppDelegate.swift`, and they only call `hold(_:)`. Nothing here
/// accepts the share: the person confirms in the app first, and only then does
/// JavaScript ask the module to accept it (acceptInvitation,
/// HouseholdSyncSharing.swift).
///
/// The slot, not an event, is the source of truth: a tapped link often launches
/// the app, and iOS gives it to the scene delegate before JavaScript runs. JavaScript
/// takes it out of the slot when the app starts and when it comes to the
/// foreground; `didHold` only wakes a screen that is already open (the module's
/// onInvitation event). Taken invitations, and those a pasted link named, are
/// held under an id until they are accepted. All of it lives only in memory; if
/// the app is closed before the person confirms, tapping the link again brings
/// the invitation back.
public final class HouseholdSyncInvitations: @unchecked Sendable {
  private static let lock = NSLock()
  // Guarded by `lock`.
  nonisolated(unsafe) private static var pending: CKShare.Metadata?
  nonisolated(unsafe) private static var heldInvitations: [String: CKShare.Metadata] = [:]
  /// The held ids, oldest first, so the cap drops the oldest and never the one on screen.
  nonisolated(unsafe) private static var heldOrder: [String] = []

  /// The most invitations held at once; more are only a person opening several links.
  static let maxHeld = 8

  /// Posted after `hold(_:)`, so the module can wake JavaScript (onInvitation).
  public static let didHold = Notification.Name("OpenSlateHouseholdSyncInvitationHeld")

  /// Holds the latest invitation, replacing an older one that was not taken yet.
  public static func hold(_ metadata: CKShare.Metadata) {
    lock.lock()
    pending = metadata
    lock.unlock()
    NotificationCenter.default.post(name: didHold, object: nil)
  }

  /// Takes the held invitation out of the slot, or nil.
  static func take() -> CKShare.Metadata? {
    lock.lock()
    defer { lock.unlock() }
    let metadata = pending
    pending = nil
    return metadata
  }

  /// Keeps an invitation until it is accepted, and returns the id JavaScript names it by.
  static func keep(_ metadata: CKShare.Metadata) -> String {
    let id = UUID().uuidString
    lock.lock()
    defer { lock.unlock() }
    while heldOrder.count >= maxHeld {
      heldInvitations[heldOrder.removeFirst()] = nil
    }
    heldInvitations[id] = metadata
    heldOrder.append(id)
    return id
  }

  /// The invitation held under `id`, or nil.
  static func heldInvitation(_ id: String) -> CKShare.Metadata? {
    lock.lock()
    defer { lock.unlock() }
    return heldInvitations[id]
  }

  /// Forgets an invitation once it is accepted.
  static func forget(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    heldInvitations[id] = nil
    heldOrder.removeAll { $0 == id }
  }
}
