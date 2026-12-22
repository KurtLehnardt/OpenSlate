import CloudKit
import Foundation

/// A failure the module reports with a code name in CloudKit's style
/// (`invalidArguments`, `changeTokenExpired`, ...), so JavaScript maps it like a
/// CKError.
struct HouseholdSyncFailure: Error {
  let code: String
  let message: String

  init(_ code: String, _ message: String) {
    self.code = code
    self.message = message
  }
}

/// Conversions between CloudKit values and the plain dictionaries the module
/// hands to JavaScript (docs/specs/household-sync.md 4.1 and 4.2).
enum HouseholdSyncCoding {
  /// The fields a zone fetch asks for: every protocol field except File.asset,
  /// which phase 5 downloads on its own, so a pull never downloads photos.
  static var fetchedKeys: [CKRecord.FieldKey] {
    return plainKeys + encryptedKeys.sorted()
  }

  /// The plain fields of protocol version 1: Row (t, rid, shape, stamp), Meta
  /// (proto, householdId, ready, uploader, heartbeatAt) and File (kind, name,
  /// bytes, stamp; phase 5). Every other name is refused.
  static let plainKeys: [String] = ["t", "rid", "shape", "stamp", "proto", "householdId", "ready", "uploader", "heartbeatAt", "kind", "name", "bytes"]

  /// Fields kept in encryptedValues: the row JSON of a Row record.
  static let encryptedKeys: Set<String> = ["data"]

  // MARK: - Zones

  static func zone(_ id: CKRecordZone.ID) -> [String: Any] {
    return ["zoneName": id.zoneName, "ownerName": id.ownerName]
  }

  static func zoneID(_ zone: [String: Any]) throws -> CKRecordZone.ID {
    guard let name = zone["zoneName"] as? String, !name.isEmpty,
          let owner = zone["ownerName"] as? String, !owner.isEmpty else {
      throw HouseholdSyncFailure("invalidArguments", "A zone needs a zoneName and an ownerName.")
    }
    return CKRecordZone.ID(zoneName: name, ownerName: owner)
  }

  /// Whether two zone IDs name the same zone: the same name and the same owner.
  /// In the private database the owner can also appear as CKCurrentUserDefaultName,
  /// the alias of the signed-in user, who owns every zone there.
  static func sameZone(_ a: CKRecordZone.ID, _ b: CKRecordZone.ID, scope: String) -> Bool {
    guard a.zoneName == b.zoneName else { return false }
    if a.ownerName == b.ownerName { return true }
    return scope == "private" && (a.ownerName == CKCurrentUserDefaultName || b.ownerName == CKCurrentUserDefaultName)
  }

  // MARK: - Records

  /// A record as JavaScript sees it: name, type, change tag, encoded system fields and its known fields.
  static func record(_ record: CKRecord) -> [String: Any] {
    var fields: [String: Any] = [:]
    for key in plainKeys {
      guard let value = record[key] else { continue }
      if let text = value as? String {
        fields[key] = text
      } else if let number = value as? NSNumber {
        fields[key] = number
      }
    }
    for key in encryptedKeys {
      if let text = record.encryptedValues[key] as? String {
        fields[key] = text
      }
    }
    return [
      "name": record.recordID.recordName,
      "type": record.recordType,
      "changeTag": record.recordChangeTag ?? "",
      "systemFields": systemFields(record),
      "fields": fields,
    ]
  }

  /// A record to save from `{ name, type, fields, systemFields }`. With system
  /// fields the record carries its change tag, so ifServerRecordUnchanged
  /// detects a concurrent change; without, it is new.
  static func recordToSave(_ save: [String: Any], zoneID: CKRecordZone.ID, scope: String, type expectedType: String) throws -> CKRecord {
    guard let name = save["name"] as? String, !name.isEmpty else {
      throw HouseholdSyncFailure("invalidArguments", "A record to save needs a name.")
    }
    guard let type = save["type"] as? String, type == expectedType else {
      throw HouseholdSyncFailure("invalidArguments", "Only \(expectedType) records are saved here.")
    }
    guard let fields = save["fields"] as? [String: Any] else {
      throw HouseholdSyncFailure("invalidArguments", "A record to save needs its fields.")
    }
    let record: CKRecord
    if let encoded = save["systemFields"] as? String {
      record = try recordFromSystemFields(encoded)
      guard record.recordID.recordName == name,
            sameZone(record.recordID.zoneID, zoneID, scope: scope),
            record.recordType == type else {
        throw HouseholdSyncFailure("invalidArguments", "The system fields belong to another record.")
      }
    } else {
      record = CKRecord(recordType: type, recordID: CKRecord.ID(recordName: name, zoneID: zoneID))
    }
    try setFields(fields, on: record)
    return record
  }

  /// Writes the given fields: `data` into encryptedValues, the protocol's
  /// plain fields as text or 64-bit integers, null removes a field.
  static func setFields(_ fields: [String: Any], on record: CKRecord) throws {
    for (key, value) in fields {
      if encryptedKeys.contains(key) {
        guard let text = value as? String else {
          throw HouseholdSyncFailure("invalidArguments", "Field \(key) must be text.")
        }
        record.encryptedValues[key] = text as NSString
        continue
      }
      guard plainKeys.contains(key) else {
        throw HouseholdSyncFailure("invalidArguments", "Field \(key) is not part of the sync protocol.")
      }
      if value is NSNull {
        record[key] = nil
      } else if let text = value as? String {
        record[key] = text as NSString
      } else if let number = value as? NSNumber {
        // Every number of the protocol is a whole number; a fraction, NaN or infinity is a bug, not data to round.
        let double = number.doubleValue
        guard double.isFinite, double == double.rounded(), abs(double) <= 9_007_199_254_740_992 else {
          throw HouseholdSyncFailure("invalidArguments", "Field \(key) must be a whole number.")
        }
        record[key] = NSNumber(value: number.int64Value)
      } else {
        throw HouseholdSyncFailure("invalidArguments", "Field \(key) must be text or a whole number.")
      }
    }
  }

  // MARK: - System fields and change tokens

  /// encodeSystemFields as base64: the record's identity and change tag, without its fields.
  static func systemFields(_ record: CKRecord) -> String {
    let coder = NSKeyedArchiver(requiringSecureCoding: true)
    record.encodeSystemFields(with: coder)
    coder.finishEncoding()
    return coder.encodedData.base64EncodedString()
  }

  static func recordFromSystemFields(_ encoded: String) throws -> CKRecord {
    guard let data = Data(base64Encoded: encoded) else {
      throw HouseholdSyncFailure("invalidArguments", "The system fields are not base64.")
    }
    let coder: NSKeyedUnarchiver
    do {
      coder = try NSKeyedUnarchiver(forReadingFrom: data)
    } catch {
      // Damaged system fields are this record's problem, never a reason to retry the whole call.
      throw HouseholdSyncFailure("invalidArguments", "The system fields could not be read.")
    }
    coder.requiresSecureCoding = true
    defer { coder.finishDecoding() }
    guard let record = CKRecord(coder: coder) else {
      throw HouseholdSyncFailure("invalidArguments", "The system fields could not be read.")
    }
    return record
  }

  static func token(_ token: CKServerChangeToken) throws -> String {
    return try NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: true).base64EncodedString()
  }

  /// A stored change token. One that cannot be read counts as expired, so the
  /// engine fetches from the start and reconciles instead of stopping for good.
  static func changeToken(_ encoded: String?) throws -> CKServerChangeToken? {
    guard let encoded else { return nil }
    guard let data = Data(base64Encoded: encoded),
          let token = try? NSKeyedUnarchiver.unarchivedObject(ofClass: CKServerChangeToken.self, from: data) else {
      throw HouseholdSyncFailure("changeTokenExpired", "The stored change token could not be read.")
    }
    return token
  }

  // MARK: - Errors

  /// `{ code, message, retryAfterSeconds? }` for any error the module meets.
  static func errorInfo(_ error: Error) -> [String: Any] {
    if let failure = error as? HouseholdSyncFailure {
      return ["code": failure.code, "message": failure.message]
    }
    if let ckError = error as? CKError {
      if ckError.code == .partialFailure, let inner = significantInnerError(ckError) {
        return errorInfo(inner)
      }
      var out: [String: Any] = ["code": codeName(ckError.code), "message": ckError.localizedDescription]
      if let retry = ckError.retryAfterSeconds {
        out["retryAfterSeconds"] = retry
      }
      return out
    }
    return ["code": "internalError", "message": error.localizedDescription]
  }

  /// Codes that mean the call cannot go on (the zone, the account or the token), most decisive first.
  static let callLevelCodes: [String] = [
    "userDeletedZone", "zoneNotFound", "changeTokenExpired", "notAuthenticated",
    "accountTemporarilyUnavailable", "participantMayNeedVerification", "quotaExceeded", "permissionFailure",
  ]

  /// The inner error of a partialFailure that decides what the engine does: a
  /// zone, account or token error first, then the one that asks to wait
  /// longest, then any other. Nil when every inner error is collateral.
  static func significantInnerError(_ error: CKError) -> CKError? {
    let inner = (error.partialErrorsByItemID ?? [:]).values
      .compactMap { $0 as? CKError }
      .filter { $0.code != .batchRequestFailed && $0.code != .partialFailure }
    guard !inner.isEmpty else { return nil }
    for name in callLevelCodes {
      if let hit = inner.first(where: { codeName($0.code) == name }) { return hit }
    }
    if let wait = inner.filter({ $0.retryAfterSeconds != nil }).max(by: { ($0.retryAfterSeconds ?? 0) < ($1.retryAfterSeconds ?? 0) }) {
      return wait
    }
    return inner.min { codeName($0.code) < codeName($1.code) }
  }

  /// A failed item of a batch, with the server's record for serverRecordChanged
  /// (from the error, or `server` when it had to be fetched).
  static func itemFailure(name: String, op: String, error: Error, server: CKRecord? = nil) -> [String: Any] {
    var out = errorInfo(error)
    out["name"] = name
    out["op"] = op
    if let ckError = error as? CKError, ckError.code == .serverRecordChanged, let found = ckError.serverRecord ?? server {
      out["server"] = record(found)
    }
    return out
  }

  /// CloudKit's own names for its error codes, which the transport maps to the
  /// engine's codes (lib/sync/cloudkit-transport.ts).
  static func codeName(_ code: CKError.Code) -> String {
    switch code {
    case .internalError: return "internalError"
    case .partialFailure: return "partialFailure"
    case .networkUnavailable: return "networkUnavailable"
    case .networkFailure: return "networkFailure"
    case .badContainer: return "badContainer"
    case .serviceUnavailable: return "serviceUnavailable"
    case .requestRateLimited: return "requestRateLimited"
    case .missingEntitlement: return "missingEntitlement"
    case .notAuthenticated: return "notAuthenticated"
    case .permissionFailure: return "permissionFailure"
    case .unknownItem: return "unknownItem"
    case .invalidArguments: return "invalidArguments"
    case .resultsTruncated: return "resultsTruncated"
    case .serverRecordChanged: return "serverRecordChanged"
    case .serverRejectedRequest: return "serverRejectedRequest"
    case .assetFileNotFound: return "assetFileNotFound"
    case .assetFileModified: return "assetFileModified"
    case .incompatibleVersion: return "incompatibleVersion"
    case .constraintViolation: return "constraintViolation"
    case .operationCancelled: return "operationCancelled"
    case .changeTokenExpired: return "changeTokenExpired"
    case .batchRequestFailed: return "batchRequestFailed"
    case .zoneBusy: return "zoneBusy"
    case .badDatabase: return "badDatabase"
    case .quotaExceeded: return "quotaExceeded"
    case .zoneNotFound: return "zoneNotFound"
    case .limitExceeded: return "limitExceeded"
    case .userDeletedZone: return "userDeletedZone"
    case .tooManyParticipants: return "tooManyParticipants"
    case .alreadyShared: return "alreadyShared"
    case .referenceViolation: return "referenceViolation"
    case .managedAccountRestricted: return "managedAccountRestricted"
    case .participantMayNeedVerification: return "participantMayNeedVerification"
    case .serverResponseLost: return "serverResponseLost"
    case .assetNotAvailable: return "assetNotAvailable"
    case .accountTemporarilyUnavailable: return "accountTemporarilyUnavailable"
    default: return "ckError\(code.rawValue)"
    }
  }
}
