import CloudKit
import Foundation

/// Every CloudKit call of household sync (docs/specs/household-sync.md 4.2).
///
/// It uses the container the config plugin wrote into Info.plist, and only the
/// private database (the owner's household zone) and the shared database (a
/// zone another Apple ID shared with this one). It never uses the public
/// database, never makes a share public, subscribes to nothing and registers
/// for no push (lib/no-cloud-code.test.ts, rule 2). Nothing here opens a
/// network connection of its own: CloudKit does the transport.
///
/// No method runs unless JavaScript calls it, and phase 2 has no caller: the
/// sync screen and runtime arrive in phase 3.
final class HouseholdSyncCloud: @unchecked Sendable {
  /// Written by app.plugin.js only when the build sets OPENSLATE_ICLOUD_SYNC=1.
  static let containerInfoKey = "OpenSlateICloudContainer"

  /// The zones `createZone` may create: the household, and the throwaway zone of the development-only check (16.5, item 16).
  static let zoneNames: Set<String> = ["household", "probe"]

  static let metaRecordName = "meta"
  static let metaRecordType = "Meta"
  static let rowRecordType = "Row"

  /// The container this build was configured with, or nil for a build without
  /// sync. Reads Info.plist only: a container is never created for a build
  /// whose entitlements do not name it.
  static var configuredContainerIdentifier: String? {
    guard let identifier = Bundle.main.object(forInfoDictionaryKey: containerInfoKey) as? String,
          !identifier.isEmpty,
          Bundle.main.object(forInfoDictionaryKey: "CKSharingSupported") as? Bool == true else {
      return nil
    }
    return identifier
  }

  /// Created on the first call, never at launch.
  static let shared: HouseholdSyncCloud? = configuredContainerIdentifier.map {
    HouseholdSyncCloud(container: CKContainer(identifier: $0))
  }

  private let container: CKContainer

  init(container: CKContainer) {
    self.container = container
  }

  private func database(_ scope: String) throws -> CKDatabase {
    switch scope {
    case "private": return container.privateCloudDatabase
    case "shared": return container.sharedCloudDatabase
    default: throw HouseholdSyncFailure("invalidArguments", "Unknown database scope.")
    }
  }

  // MARK: - Account and zones

  func accountStatus() async throws -> String {
    switch try await container.accountStatus() {
    case .available: return "available"
    case .noAccount: return "noAccount"
    case .restricted: return "restricted"
    case .temporarilyUnavailable: return "temporarilyUnavailable"
    default: return "unknown"
    }
  }

  /// The custom zones of the private database and the zones shared with this Apple ID.
  func findZones() async throws -> [String: Any] {
    let defaultZoneName = CKRecordZone.default().zoneID.zoneName
    let own = try await container.privateCloudDatabase.allRecordZones()
      .map { $0.zoneID }
      .filter { $0.zoneName != defaultZoneName }
    let shared = try await container.sharedCloudDatabase.allRecordZones().map { $0.zoneID }
    return ["private": own.map(HouseholdSyncCoding.zone), "shared": shared.map(HouseholdSyncCoding.zone)]
  }

  /// Creates (or finds) a zone in the private database. Saving a zone that exists returns it.
  func createZone(_ name: String) async throws -> [String: Any] {
    guard Self.zoneNames.contains(name) else {
      throw HouseholdSyncFailure("invalidArguments", "Only the household and probe zones can be created.")
    }
    let result = try await container.privateCloudDatabase.modifyRecordZones(saving: [CKRecordZone(zoneName: name)], deleting: [])
    guard let saved = result.saveResults.values.first else {
      throw HouseholdSyncFailure("internalError", "CloudKit did not report the zone.")
    }
    return HouseholdSyncCoding.zone(try saved.get().zoneID)
  }

  /// Deletes the household zone and its share from the owner's private database.
  func deleteZone(_ scope: String, _ zone: [String: Any]) async throws {
    guard scope == "private" else {
      throw HouseholdSyncFailure("permissionFailure", "Only the owner can delete the household zone.")
    }
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    let result = try await container.privateCloudDatabase.modifyRecordZones(saving: [], deleting: [zoneID])
    for (_, outcome) in result.deleteResults {
      try outcome.get()
    }
  }

  // MARK: - Change feeds

  /// The database change feed since `token`, all of it: zones changed, deleted and purged (8.2, step 1; 8.9).
  func fetchDatabaseChanges(_ scope: String, _ token: String?) async throws -> [String: Any] {
    let db = try database(scope)
    var since = try HouseholdSyncCoding.changeToken(token)
    var changed: [CKRecordZone.ID] = []
    var deleted: [CKRecordZone.ID] = []
    var purged: [CKRecordZone.ID] = []
    var last: CKServerChangeToken?
    for _ in 0..<10_000 {
      let page = try await db.databaseChanges(since: since)
      changed.append(contentsOf: page.modifications.map { $0.zoneID })
      for deletion in page.deletions {
        if Self.isPurge(deletion) {
          purged.append(deletion.zoneID)
        } else {
          deleted.append(deletion.zoneID)
        }
      }
      since = page.changeToken
      last = page.changeToken
      if !page.moreComing { break }
    }
    guard let end = last else {
      throw HouseholdSyncFailure("internalError", "CloudKit returned no database change token.")
    }
    return [
      "changed": changed.map(HouseholdSyncCoding.zone),
      "deleted": deleted.map(HouseholdSyncCoding.zone),
      "purged": purged.map(HouseholdSyncCoding.zone),
      "token": try HouseholdSyncCoding.token(end),
    ]
  }

  /// A zone deleted from iCloud Settings, or reset with the user's encrypted data, counts as purged.
  private static func isPurge(_ deletion: CKDatabase.DatabaseChange.Deletion) -> Bool {
    if #available(iOS 17.0, *) {
      return deletion.reason != .deleted
    }
    return deletion.purged
  }

  /// One page of the zone change feed since `token` (nil: the whole zone, without deletions).
  func fetchZoneChanges(_ scope: String, _ zone: [String: Any], _ token: String?, _ pageSize: Int) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    let since = try HouseholdSyncCoding.changeToken(token)
    let page = try await db.recordZoneChanges(inZoneWith: zoneID, since: since, desiredKeys: nil, resultsLimit: max(1, pageSize))
    var records: [[String: Any]] = []
    for (_, outcome) in page.modificationResultsByID {
      // A record that cannot be read fails the page, so its change is never skipped past.
      records.append(HouseholdSyncCoding.record(try outcome.get().record))
    }
    return [
      "records": records,
      "deleted": page.deletions.map { $0.recordID.recordName },
      "token": try HouseholdSyncCoding.token(page.changeToken),
      "moreComing": page.moreComing,
    ]
  }

  // MARK: - Saving

  /// One atomic batch (isAtomic = true, ifServerRecordUnchanged): saved whole or
  /// not at all. Reports each item: saved, deleted, or its failure. When one item
  /// fails, CloudKit answers batchRequestFailed for the others. Halving after
  /// limitExceeded and the unknownItem rules are applied by the transport
  /// (lib/sync/cloudkit-transport.ts), which keeps the engine's order and groups.
  func modifyAtomic(_ scope: String, _ zone: [String: Any], _ saves: [[String: Any]], _ deletes: [String]) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    let records = try saves.map { try HouseholdSyncCoding.recordToSave($0, zoneID: zoneID, type: Self.rowRecordType) }
    let deleteIDs = deletes.map { CKRecord.ID(recordName: $0, zoneID: zoneID) }

    var saveOutcomes: [String: Result<CKRecord, Error>] = [:]
    var deleteOutcomes: [String: Result<Void, Error>] = [:]
    do {
      let result = try await db.modifyRecords(saving: records, deleting: deleteIDs, savePolicy: .ifServerRecordUnchanged, atomically: true)
      for (id, outcome) in result.saveResults { saveOutcomes[id.recordName] = outcome }
      for (id, outcome) in result.deleteResults { deleteOutcomes[id.recordName] = outcome }
    } catch let error as CKError where error.code == .partialFailure {
      for (key, itemError) in error.partialErrorsByItemID ?? [:] {
        guard let id = key.base as? CKRecord.ID else { continue }
        if deletes.contains(id.recordName) && !records.contains(where: { $0.recordID.recordName == id.recordName }) {
          deleteOutcomes[id.recordName] = .failure(itemError)
        } else {
          saveOutcomes[id.recordName] = .failure(itemError)
        }
      }
    }

    var saved: [[String: Any]] = []
    var deleted: [String] = []
    var failures: [[String: Any]] = []
    for record in records {
      let name = record.recordID.recordName
      switch saveOutcomes[name] {
      case .success(let server)?:
        saved.append(["name": name, "changeTag": server.recordChangeTag ?? "", "systemFields": HouseholdSyncCoding.systemFields(server)])
      case .failure(let error)?:
        failures.append(HouseholdSyncCoding.itemFailure(name: name, op: "save", error: error))
      case nil:
        // Not reported: the atomic batch failed, so it was not saved.
        failures.append(["name": name, "op": "save", "code": "batchRequestFailed"])
      }
    }
    for name in deletes {
      switch deleteOutcomes[name] {
      case .success?:
        deleted.append(name)
      case .failure(let error)?:
        failures.append(HouseholdSyncCoding.itemFailure(name: name, op: "delete", error: error))
      case nil:
        failures.append(["name": name, "op": "delete", "code": "batchRequestFailed"])
      }
    }
    return ["saved": saved, "deleted": deleted, "failures": failures]
  }

  // MARK: - Meta (7.2, 8.1 step 6, 11.2)

  func fetchMeta(_ scope: String, _ zone: [String: Any]) async throws -> [String: Any]? {
    let db = try database(scope)
    let id = CKRecord.ID(recordName: Self.metaRecordName, zoneID: try HouseholdSyncCoding.zoneID(zone))
    do {
      return HouseholdSyncCoding.record(try await db.record(for: id))
    } catch let error as CKError where error.code == .unknownItem {
      return nil
    }
  }

  /// Saves a new Meta with no system fields, so it fails when one already exists (another device got there first).
  func createMeta(_ scope: String, _ zone: [String: Any], _ fields: [String: Any]) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    let record = CKRecord(recordType: Self.metaRecordType, recordID: CKRecord.ID(recordName: Self.metaRecordName, zoneID: zoneID))
    try HouseholdSyncCoding.setFields(fields, on: record)
    switch try await saveOne(db, record) {
    case .success(let saved):
      return ["created": true, "systemFields": HouseholdSyncCoding.systemFields(saved)]
    case .failure(let error):
      guard let ckError = error as? CKError, ckError.code == .serverRecordChanged else { throw error }
      let server = try await serverRecord(ckError, db, record.recordID)
      return ["created": false, "server": HouseholdSyncCoding.record(server)]
    }
  }

  /// ifServerRecordUnchanged with the system fields of the Meta this device read:
  /// a heartbeat, ready = 1, or a Replace claiming the upload.
  func saveMeta(_ scope: String, _ zone: [String: Any], _ fields: [String: Any], _ systemFields: String) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    let record = try HouseholdSyncCoding.recordFromSystemFields(systemFields)
    guard record.recordID.recordName == Self.metaRecordName,
          record.recordType == Self.metaRecordType,
          record.recordID.zoneID.zoneName == zoneID.zoneName else {
      throw HouseholdSyncFailure("invalidArguments", "The system fields are not the household's Meta record.")
    }
    try HouseholdSyncCoding.setFields(fields, on: record)
    switch try await saveOne(db, record) {
    case .success(let saved):
      return ["ok": true, "systemFields": HouseholdSyncCoding.systemFields(saved)]
    case .failure(let error):
      // unknownItem (Meta deleted meanwhile) and every other failure go to the transport as errors.
      guard let ckError = error as? CKError, ckError.code == .serverRecordChanged else { throw error }
      let server = try await serverRecord(ckError, db, record.recordID)
      return ["ok": false, "server": HouseholdSyncCoding.record(server)]
    }
  }

  /// Saves one record with ifServerRecordUnchanged; the record's own failure is returned, a whole-call failure thrown.
  private func saveOne(_ db: CKDatabase, _ record: CKRecord) async throws -> Result<CKRecord, Error> {
    do {
      let result = try await db.modifyRecords(saving: [record], deleting: [], savePolicy: .ifServerRecordUnchanged, atomically: true)
      guard let outcome = result.saveResults.values.first else {
        throw HouseholdSyncFailure("internalError", "CloudKit did not report the save.")
      }
      return outcome
    } catch let error as CKError where error.code == .partialFailure {
      guard let itemError = error.partialErrorsByItemID?.values.first else { throw error }
      return .failure(itemError)
    }
  }

  /// The server's version from a serverRecordChanged error, fetched when the error does not carry it.
  private func serverRecord(_ error: CKError, _ db: CKDatabase, _ id: CKRecord.ID) async throws -> CKRecord {
    if let server = error.serverRecord { return server }
    return try await db.record(for: id)
  }
}
