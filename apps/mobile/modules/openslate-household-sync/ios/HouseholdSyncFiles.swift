import CloudKit
import Foundation

/// Photos and pictures of household sync (docs/specs/household-sync.md section 9,
/// phase 5): one `File` record at a time, `file:<kind>:<name>` with the plain fields
/// kind, name, bytes and stamp and an `asset`.
///
/// The asset is read from, and written to, a file inside the app's documents folder
/// only: photos/, reward-images/ or recipe-images/, under a bare file name of safe
/// characters (the same rule as isSafeMediaFileName and the picture name check in
/// JavaScript, checked again here). Any other path is refused with invalidArguments
/// before CloudKit is called, so the module never writes outside those folders. A
/// zone fetch never asks for the asset (HouseholdSyncCoding.fetchedKeys): each file is
/// downloaded with a request of its own, so a large library never blocks row sync.
extension HouseholdSyncCloud {
  static let fileRecordType = "File"

  /// The folders of the documents directory that hold synced files.
  static let fileFolders: Set<String> = ["photos", "reward-images", "recipe-images"]

  /// A file transfer may take minutes (a 100 MB video on a slow connection), so it gets
  /// longer CloudKit timeouts than a record call.
  static let fileRequestTimeout: TimeInterval = 120
  static let fileResourceTimeout: TimeInterval = 1_800

  /// Runs `body` on `db` with the file transfer timeouts.
  func timedFile<R>(_ db: CKDatabase, _ body: @Sendable (CKDatabase) async throws -> R) async throws -> R {
    let configuration = CKOperation.Configuration()
    configuration.timeoutIntervalForRequest = Self.fileRequestTimeout
    configuration.timeoutIntervalForResource = Self.fileResourceTimeout
    configuration.qualityOfService = .utility
    return try await db.configuredWith(configuration: configuration, body: body)
  }

  /// Whether `name` is a bare file name of safe characters: 1 to 121 ASCII letters,
  /// digits, '.', '_' or '-', starting with a letter or digit, without "..".
  static func isSafeFileName(_ name: String) -> Bool {
    guard (1...121).contains(name.count), !name.contains("..") else { return false }
    for (index, scalar) in name.unicodeScalars.enumerated() {
      let alnum = (scalar >= "a" && scalar <= "z") || (scalar >= "A" && scalar <= "Z") || (scalar >= "0" && scalar <= "9")
      if index == 0 && !alnum { return false }
      if !alnum && scalar != "." && scalar != "_" && scalar != "-" { return false }
    }
    return true
  }

  /// The file URL for `path` (a plain path or a file:// URL) when it names a safe file
  /// directly inside one of the synced folders of the app's documents directory;
  /// invalidArguments otherwise. With `create`, the folder is created when missing.
  static func documentsFile(_ path: String, create: Bool) throws -> URL {
    let refuse = HouseholdSyncFailure("invalidArguments", "Files are read and written only in the app's photo and picture folders.")
    guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { throw refuse }
    let url: URL
    if path.hasPrefix("file:") {
      guard let parsed = URL(string: path), parsed.isFileURL else { throw refuse }
      url = parsed.standardizedFileURL
    } else {
      guard path.hasPrefix("/") else { throw refuse }
      url = URL(fileURLWithPath: path).standardizedFileURL
    }
    let name = url.lastPathComponent
    let folder = url.deletingLastPathComponent()
    guard isSafeFileName(name), fileFolders.contains(folder.lastPathComponent) else { throw refuse }
    let root = documents.standardizedFileURL.resolvingSymlinksInPath().path
    guard folder.deletingLastPathComponent().resolvingSymlinksInPath().path == root else { throw refuse }
    if create && !FileManager.default.fileExists(atPath: folder.path) {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    }
    return folder.resolvingSymlinksInPath().appendingPathComponent(name, isDirectory: false)
  }

  /// Saves a File record with ifServerRecordUnchanged: its plain fields and, unless
  /// `assetPath` is nil, the asset read from that file. A conflict answers the server's
  /// record; every other failure is thrown with CloudKit's code.
  func saveFile(_ scope: String, _ zone: [String: Any], _ save: [String: Any], _ assetPath: String?) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    let record = try HouseholdSyncCoding.recordToSave(save, zoneID: zoneID, scope: scope, type: Self.fileRecordType)
    guard record.recordID.recordName.hasPrefix("file:") else {
      throw HouseholdSyncFailure("invalidArguments", "A File record is named file:<kind>:<name>.")
    }
    if let assetPath {
      let url = try Self.documentsFile(assetPath, create: false)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw HouseholdSyncFailure("assetFileNotFound", "The file to share is not on this device.")
      }
      record["asset"] = CKAsset(fileURL: url)
    } else {
      record["asset"] = nil
    }
    let outcome: Result<CKRecord, Error>
    do {
      let result = try await timedFile(db) { db in
        try await db.modifyRecords(saving: [record], deleting: [], savePolicy: .ifServerRecordUnchanged, atomically: true)
      }
      guard let first = result.saveResults.values.first else {
        throw HouseholdSyncFailure("internalError", "CloudKit did not report the save.")
      }
      outcome = first
    } catch let error as CKError where error.code == .partialFailure {
      guard let itemError = error.partialErrorsByItemID?.values.first else { throw error }
      outcome = .failure(itemError)
    }
    switch outcome {
    case .success(let saved):
      return ["ok": true, "changeTag": saved.recordChangeTag ?? "", "systemFields": HouseholdSyncCoding.systemFields(saved)]
    case .failure(let error):
      guard let ckError = error as? CKError, ckError.code == .serverRecordChanged else { throw error }
      let server: CKRecord
      if let found = ckError.serverRecord {
        server = found
      } else {
        let id = record.recordID
        server = try await timed(db) { db in try await db.record(for: id) }
      }
      return ["ok": false, "server": HouseholdSyncCoding.record(server)]
    }
  }

  /// Fetches File record `name` with its asset only and writes the asset to `destPath`
  /// (replacing a file of that name); answers the bytes written. unknownItem when the
  /// record is gone, assetNotAvailable when it has no asset.
  func downloadFile(_ scope: String, _ zone: [String: Any], _ name: String, _ destPath: String) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    guard name.hasPrefix("file:") else {
      throw HouseholdSyncFailure("invalidArguments", "A File record is named file:<kind>:<name>.")
    }
    let destination = try Self.documentsFile(destPath, create: true)
    let id = CKRecord.ID(recordName: name, zoneID: zoneID)
    let fetched = try await timedFile(db) { db in try await db.records(for: [id], desiredKeys: ["asset"]) }
    guard let outcome = fetched[id] else {
      throw HouseholdSyncFailure("unknownItem", "The file is no longer in iCloud.")
    }
    let record = try outcome.get()
    guard record.recordType == Self.fileRecordType, let asset = record["asset"] as? CKAsset, let source = asset.fileURL else {
      throw HouseholdSyncFailure("assetNotAvailable", "The file is not in iCloud.")
    }
    let manager = FileManager.default
    let folder = destination.deletingLastPathComponent()
    let partial = folder.appendingPathComponent(".download-\(UUID().uuidString)", isDirectory: false)
    try manager.copyItem(at: source, to: partial)
    do {
      if manager.fileExists(atPath: destination.path) {
        _ = try manager.replaceItemAt(destination, withItemAt: partial)
      } else {
        try manager.moveItem(at: partial, to: destination)
      }
    } catch {
      try? manager.removeItem(at: partial)
      throw error
    }
    let size = (try? manager.attributesOfItem(atPath: destination.path)[.size] as? NSNumber)?.int64Value ?? 0
    return ["bytes": NSNumber(value: size)]
  }
}
