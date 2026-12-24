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
///
/// A download never overwrites a file that is there (it is the same file, or one this
/// device must keep), never creates a folder (JavaScript makes it right before, so a
/// download that ends after Erase all data writes nothing), and needs room for the file
/// and a margin first. Errors of the device's own file system are this file's answer
/// (`diskFull`, `fileSystemError`), never a failure of the whole sync.
extension HouseholdSyncCloud {
  static let fileRecordType = "File"

  /// The folders of the documents directory that hold synced files.
  static let fileFolders: Set<String> = ["photos", "reward-images", "recipe-images"]

  /// A file transfer may take minutes (a 100 MB video on a slow connection), so it gets
  /// longer CloudKit timeouts than a record call.
  static let fileRequestTimeout: TimeInterval = 120
  static let fileResourceTimeout: TimeInterval = 1_800

  /// Free space a download leaves at least, besides the file itself.
  static let freeSpaceMargin: Int64 = 200 * 1024 * 1024

  /// The space this volume has for files the person wants to keep, or nil when iOS does not say.
  static func availableSpace() -> Int64? {
    let home = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)
    guard let values = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]) else { return nil }
    return values.volumeAvailableCapacityForImportantUsage
  }

  /// diskFull when the volume would have less than the margin left after `bytes` more.
  static func requireSpace(_ bytes: Int64) throws {
    if let free = availableSpace(), free < bytes + freeSpaceMargin {
      throw HouseholdSyncFailure("diskFull", "This device does not have enough free space for the file.")
    }
  }

  /// A local file-system error as this file's answer: diskFull when the volume is full, fileSystemError otherwise.
  static func localFailure(_ error: Error) -> HouseholdSyncFailure {
    let ns = error as NSError
    let full = (ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError)
      || (ns.domain == NSPOSIXErrorDomain && ns.code == Int(ENOSPC))
      || ((ns.userInfo[NSUnderlyingErrorKey] as? NSError).map { $0.domain == NSPOSIXErrorDomain && $0.code == Int(ENOSPC) } ?? false)
    return HouseholdSyncFailure(full ? "diskFull" : "fileSystemError", "The file could not be written on this device.")
  }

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
  /// directly inside one of the synced folders of the app's documents directory, with
  /// symbolic links resolved (a folder that links elsewhere is refused); invalidArguments
  /// otherwise. The folder is never created here.
  static func documentsFile(_ path: String) throws -> URL {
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
    let resolved = folder.resolvingSymlinksInPath()
    guard resolved.deletingLastPathComponent().path == root, fileFolders.contains(resolved.lastPathComponent) else { throw refuse }
    return resolved.appendingPathComponent(name, isDirectory: false)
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
      let url = try Self.documentsFile(assetPath)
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

  /// Fetches File record `name` with its asset only and writes the asset to `destPath`;
  /// answers the bytes there. A file already at `destPath` is kept as it is (never
  /// replaced). unknownItem when the record is gone, assetNotAvailable when it has no
  /// asset, diskFull without room for it, fileSystemError when it cannot be written
  /// (its folder is missing: Erase all data ran meanwhile).
  func downloadFile(_ scope: String, _ zone: [String: Any], _ name: String, _ destPath: String) async throws -> [String: Any] {
    let db = try database(scope)
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    guard name.hasPrefix("file:") else {
      throw HouseholdSyncFailure("invalidArguments", "A File record is named file:<kind>:<name>.")
    }
    let destination = try Self.documentsFile(destPath)
    let manager = FileManager.default
    if manager.fileExists(atPath: destination.path) { return Self.sizeAnswer(destination) }
    try Self.requireSpace(0)
    let id = CKRecord.ID(recordName: name, zoneID: zoneID)
    let fetched = try await timedFile(db) { db in try await db.records(for: [id], desiredKeys: ["asset"]) }
    guard let outcome = fetched[id] else {
      throw HouseholdSyncFailure("unknownItem", "The file is no longer in iCloud.")
    }
    let record = try outcome.get()
    guard record.recordType == Self.fileRecordType, let asset = record["asset"] as? CKAsset, let source = asset.fileURL else {
      throw HouseholdSyncFailure("assetNotAvailable", "The file is not in iCloud.")
    }
    let incoming = (try? manager.attributesOfItem(atPath: source.path)[.size] as? NSNumber)?.int64Value ?? 0
    try Self.requireSpace(incoming)
    let folder = destination.deletingLastPathComponent()
    let partial = folder.appendingPathComponent(".download-\(UUID().uuidString)", isDirectory: false)
    do {
      try manager.copyItem(at: source, to: partial)
      // moveItem never replaces: a file that appeared meanwhile is kept, and counts as here.
      try manager.moveItem(at: partial, to: destination)
    } catch {
      try? manager.removeItem(at: partial)
      if manager.fileExists(atPath: destination.path) { return Self.sizeAnswer(destination) }
      throw Self.localFailure(error)
    }
    return Self.sizeAnswer(destination)
  }

  /// `{ bytes }` of the file at `url`.
  private static func sizeAnswer(_ url: URL) -> [String: Any] {
    let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? 0
    return ["bytes": NSNumber(value: size)]
  }
}
