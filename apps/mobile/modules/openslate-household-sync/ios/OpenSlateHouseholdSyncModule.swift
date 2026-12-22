import ExpoModulesCore

/// Household sync through the user's own iCloud (docs/specs/household-sync.md,
/// sections 4.2 and 5). The JavaScript wrapper is ../index.ts, and
/// lib/sync/cloudkit-transport.ts is its only user.
///
/// Every async function resolves to `{ value }` or `{ error: { code, message,
/// retryAfterSeconds? } }` and never rejects for a CloudKit failure: the code is
/// CloudKit's own name for it, which the transport maps to the engine's codes.
/// A build made without OPENSLATE_ICLOUD_SYNC=1 answers `notConfigured` and
/// never creates a CloudKit container.
public class OpenSlateHouseholdSyncModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OpenSlateHouseholdSync")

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
  }

  /// Runs one call and wraps its answer: `{ value }` or `{ error }`.
  private static func run(_ body: (HouseholdSyncCloud) async throws -> Any) async -> [String: Any] {
    guard let cloud = HouseholdSyncCloud.shared else {
      return ["error": ["code": "notConfigured", "message": "This build has no household sync (it was built without OPENSLATE_ICLOUD_SYNC=1)."]]
    }
    do {
      return ["value": try await body(cloud)]
    } catch {
      return ["error": HouseholdSyncCoding.errorInfo(error)]
    }
  }
}
