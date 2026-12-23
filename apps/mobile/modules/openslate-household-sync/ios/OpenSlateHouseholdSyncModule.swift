import ExpoModulesCore
import UIKit

/// Household sync through the user's own iCloud (docs/specs/household-sync.md,
/// sections 4.2 and 5). The JavaScript wrapper is ../index.ts, and
/// lib/sync/cloudkit-transport.ts is its only user.
///
/// Every async function resolves to `{ value }` or `{ error: { code, message,
/// retryAfterSeconds? } }` and never rejects for a CloudKit failure: the code is
/// CloudKit's own name for it, which the transport maps to the engine's codes.
/// A build made without OPENSLATE_ICLOUD_SYNC=1 answers `notConfigured` and
/// never creates a CloudKit container.
///
/// Phase 4 adds the household share (owner), the invitations (a person joining
/// from another Apple ID) and the onInvitation event, which only wakes
/// JavaScript when a link is tapped while the app runs: the invitation itself
/// stays in the slot (HouseholdSyncInvitations.swift). Phase 5 adds the File
/// records of photos and pictures, one at a time (HouseholdSyncFiles.swift).
public class OpenSlateHouseholdSyncModule: Module {
  /// Observes HouseholdSyncInvitations.didHold while JavaScript listens to onInvitation.
  private var invitationObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("OpenSlateHouseholdSync")

    Events("onInvitation")

    OnStartObserving("onInvitation") { [weak self] in
      guard let self, self.invitationObserver == nil else { return }
      let target = WeakModule(self)
      self.invitationObserver = NotificationCenter.default.addObserver(forName: HouseholdSyncInvitations.didHold, object: nil, queue: .main) { _ in
        target.module?.sendEvent("onInvitation", [:])
      }
    }

    OnStopObserving("onInvitation") { [weak self] in
      guard let self else { return }
      if let observer = self.invitationObserver {
        NotificationCenter.default.removeObserver(observer)
      }
      self.invitationObserver = nil
    }

    // Whether the build has sync (the plugin wrote the container into Info.plist). Touches no CloudKit API.
    Function("isConfigured") { () -> Bool in
      return HouseholdSyncCloud.configuredContainerIdentifier != nil
    }

    AsyncFunction("accountStatus") { () async -> [String: Any] in
      return await Self.run { cloud in try await cloud.accountStatus() }
    }

    AsyncFunction("findZones") { () async -> [String: Any] in
      return await Self.run { cloud in try await cloud.findZones() }
    }

    AsyncFunction("createZone") { (name: String) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.createZone(name) }
    }

    AsyncFunction("deleteZone") { (scope: String, zone: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in
        try await cloud.deleteZone(scope, zone)
        return NSNull()
      }
    }

    AsyncFunction("fetchDatabaseChanges") { (scope: String, token: String?) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.fetchDatabaseChanges(scope, token) }
    }

    AsyncFunction("fetchZoneChanges") { (scope: String, zone: [String: Any], token: String?, pageSize: Int) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.fetchZoneChanges(scope, zone, token, pageSize) }
    }

    AsyncFunction("modifyAtomic") { (scope: String, zone: [String: Any], saves: [[String: Any]], deletes: [String]) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.modifyAtomic(scope, zone, saves, deletes) }
    }

    AsyncFunction("fetchMeta") { (scope: String, zone: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in
        let meta = try await cloud.fetchMeta(scope, zone)
        return meta ?? NSNull()
      }
    }

    AsyncFunction("createMeta") { (scope: String, zone: [String: Any], fields: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.createMeta(scope, zone, fields) }
    }

    AsyncFunction("saveMeta") { (scope: String, zone: [String: Any], fields: [String: Any], systemFields: String) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.saveMeta(scope, zone, fields, systemFields) }
    }

    // MARK: Photos and pictures (phase 5; HouseholdSyncFiles.swift)

    AsyncFunction("saveFile") { (scope: String, zone: [String: Any], save: [String: Any], assetPath: String?) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.saveFile(scope, zone, save, assetPath) }
    }

    AsyncFunction("downloadFile") { (scope: String, zone: [String: Any], name: String, destPath: String) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.downloadFile(scope, zone, name, destPath) }
    }

    // MARK: Sharing the household (phase 4; HouseholdSyncSharing.swift)

    AsyncFunction("ensureShare") { (zone: [String: Any], title: String) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.ensureShare(zone, title) }
    }

    AsyncFunction("resetPublicPermission") { (zone: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.resetPublicPermission(zone) }
    }

    AsyncFunction("presentShareSheet") { [weak self] (zone: [String: Any], anchor: [String: Double]) async -> [String: Any] in
      return await Self.run { cloud in
        let changed = try await cloud.presentShareSheet(zone, anchor: anchor) { [weak self] in
          self?.appContext?.utilities?.currentViewController()
        }
        return ["changed": changed]
      }
    }

    AsyncFunction("participants") { (zone: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.participants(zone) }
    }

    AsyncFunction("removeParticipant") { (zone: [String: Any], participantId: String) async -> [String: Any] in
      return await Self.run { cloud in
        try await cloud.removeParticipant(zone, participantId)
        return NSNull()
      }
    }

    AsyncFunction("stopSharing") { (zone: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in
        try await cloud.stopSharing(zone)
        return NSNull()
      }
    }

    AsyncFunction("takePendingInvitation") { () async -> [String: Any] in
      // The slot is memory: no CKContainer is made to read it (a device whose sync is off reads it at
      // start and on every return to the foreground).
      guard HouseholdSyncCloud.configuredContainerIdentifier != nil else { return Self.notConfigured }
      do {
        return ["value": try HouseholdSyncCloud.takePendingInvitation()]
      } catch {
        return ["error": HouseholdSyncCoding.errorInfo(error)]
      }
    }

    AsyncFunction("fetchInvitation") { (url: String) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.fetchInvitation(url) }
    }

    AsyncFunction("acceptInvitation") { (id: String) async -> [String: Any] in
      return await Self.run { cloud in try await cloud.acceptInvitation(id) }
    }

    AsyncFunction("leaveShare") { (zone: [String: Any]) async -> [String: Any] in
      return await Self.run { cloud in
        try await cloud.leaveShare(zone)
        return NSNull()
      }
    }

    AsyncFunction("qrCodePng") { (text: String, size: Int) async -> [String: Any] in
      return await Self.run { _ in try HouseholdSyncCloud.qrCodePng(text, size) }
    }
  }

  /// The answer of every call in a build without household sync (computed: a [String: Any] constant is not Sendable).
  private static var notConfigured: [String: Any] {
    return ["error": ["code": "notConfigured", "message": "This build has no household sync (it was built without OPENSLATE_ICLOUD_SYNC=1)."]]
  }

  /// Runs one call and wraps its answer: `{ value }` or `{ error }`.
  private static func run(_ body: (HouseholdSyncCloud) async throws -> Any) async -> [String: Any] {
    guard let cloud = HouseholdSyncCloud.shared else {
      return notConfigured
    }
    do {
      return ["value": try await body(cloud)]
    } catch {
      return ["error": HouseholdSyncCoding.errorInfo(error)]
    }
  }
}

/// A weak reference to the module that the notification observer's closure can capture (it is
/// @Sendable; the observer runs on the main queue).
private final class WeakModule: @unchecked Sendable {
  weak var module: OpenSlateHouseholdSyncModule?

  init(_ module: OpenSlateHouseholdSyncModule) {
    self.module = module
  }
}
