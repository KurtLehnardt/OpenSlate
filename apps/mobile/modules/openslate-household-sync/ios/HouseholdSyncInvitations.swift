import CloudKit
import Foundation

/// The pending-invitation slot (docs/specs/household-sync.md, section 5).
///
/// When a person taps a household invitation link, iOS calls
/// `application(_:userDidAcceptCloudKitShareWith:)` on the app delegate. The
/// config plugin (`app.plugin.js`) adds that method to the generated
/// `AppDelegate.swift`, and the method only calls `hold(_:)`. Nothing here
/// accepts the share: the person confirms in the app first, and only then does
/// JavaScript ask the module to accept it (phase 4).
///
/// The slot, not an event, is the source of truth: a tapped link often launches
/// the app, and iOS calls the app delegate before JavaScript runs. It lives only
/// in memory; if the app is closed before the person confirms, tapping the link
/// again brings the invitation back.
public final class HouseholdSyncInvitations: @unchecked Sendable {
  private static let lock = NSLock()
  // Guarded by `lock`.
  nonisolated(unsafe) private static var pending: CKShare.Metadata?

  /// Holds the latest invitation, replacing an older one that was not taken yet.
  public static func hold(_ metadata: CKShare.Metadata) {
    lock.lock()
    defer { lock.unlock() }
    pending = metadata
  }

  /// Takes the held invitation out of the slot, or nil.
  static func take() -> CKShare.Metadata? {
    lock.lock()
    defer { lock.unlock() }
    let metadata = pending
    pending = nil
    return metadata
  }
}
