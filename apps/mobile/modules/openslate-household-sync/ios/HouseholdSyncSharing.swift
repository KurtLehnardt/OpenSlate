import CloudKit
import CoreImage
import Foundation
import UIKit

/// Sharing the household with another Apple ID (docs/specs/household-sync.md
/// 4.2, 5, 7.3, 7.4, 7.6 and 11.1; phase 4).
///
/// The owner's household zone gets one zone-wide share, created with
/// `publicPermission` none, and Apple's sharing sheet offers only private,
/// read-write participation, so "Anyone with the link" is never offered and a
/// link or QR code is useless to anyone who was not added. When the share is
/// public anyway (another build, another device), resetPublicPermission sets it
/// back to none. A tapped or pasted invitation is only held: it is accepted
/// after the person confirms, in acceptInvitation. Nothing here opens a network
/// connection of its own, uses the public database or subscribes to anything
/// (lib/no-cloud-code.test.ts, rule 2).
extension HouseholdSyncCloud {
  /// Only the household zone is shared (never the probe zone of the CloudKit check).
  static let householdZoneName = "household"

  /// The household zone named by `zone`, or invalidArguments.
  func householdZoneID(_ zone: [String: Any]) throws -> CKRecordZone.ID {
    let zoneID = try HouseholdSyncCoding.zoneID(zone)
    guard zoneID.zoneName == Self.householdZoneName else {
      throw HouseholdSyncFailure("invalidArguments", "Only the household zone is shared.")
    }
    return zoneID
  }

  /// The record ID of a zone's zone-wide share.
  private func shareID(_ zoneID: CKRecordZone.ID) -> CKRecord.ID {
    return CKRecord.ID(recordName: CKRecordNameZoneWideShare, zoneID: zoneID)
  }

  /// Bounded timeouts for the operations that do not run on a database (metadata, accept).
  static func operationConfiguration() -> CKOperation.Configuration {
    let configuration = CKOperation.Configuration()
    configuration.timeoutIntervalForRequest = requestTimeout
    configuration.timeoutIntervalForResource = resourceTimeout
    configuration.qualityOfService = .userInitiated
    return configuration
  }

  // MARK: - The zone-wide share (the owner, private database)

  /// The household zone's share, or nil when it has none.
  func fetchShare(_ zoneID: CKRecordZone.ID) async throws -> CKShare? {
    let id = shareID(zoneID)
    do {
      let record = try await timed(container.privateCloudDatabase) { db in try await db.record(for: id) }
      guard let share = record as? CKShare else {
        throw HouseholdSyncFailure("internalError", "The household zone's share record is not a share.")
      }
      return share
    } catch let error as CKError where error.code == .unknownItem {
      return nil
    }
  }

  /// Saves the share with ifServerRecordUnchanged; a conflict is thrown as serverRecordChanged.
  private func saveShare(_ share: CKShare) async throws -> CKShare {
    let toSave = share
    do {
      let result = try await timed(container.privateCloudDatabase) { db in
        try await db.modifyRecords(saving: [toSave], deleting: [], savePolicy: .ifServerRecordUnchanged, atomically: true)
      }
      guard let outcome = result.saveResults[toSave.recordID] else {
        throw HouseholdSyncFailure("internalError", "CloudKit did not report the share.")
      }
      guard let saved = try outcome.get() as? CKShare else {
        throw HouseholdSyncFailure("internalError", "CloudKit did not return a share.")
      }
      return saved
    } catch let error as CKError where error.code == .partialFailure {
      if let inner = error.partialErrorsByItemID?.values.first { throw inner }
      throw error
    }
  }

  /// Fetches the share, lets `change` edit it (false: nothing to save) and saves it,
  /// once more after a conflict. Nil when the zone has no share.
  private func updateShare(_ zoneID: CKRecordZone.ID, _ change: (CKShare) throws -> Bool) async throws -> CKShare? {
    for attempt in 0..<2 {
      guard let share = try await fetchShare(zoneID) else { return nil }
      guard try change(share) else { return share }
      do {
        return try await saveShare(share)
      } catch let error as CKError where error.code == .serverRecordChanged && attempt == 0 {
        continue
      }
    }
    throw HouseholdSyncFailure("zoneBusy", "The household's share kept changing while it was saved.")
  }

  static func permissionName(_ permission: CKShare.ParticipantPermission) -> String {
    switch permission {
    case .none: return "none"
    case .readOnly: return "readOnly"
    case .readWrite: return "readWrite"
    default: return "unknown"
    }
  }

  /// The household's share, created when missing (publicPermission none, the household
  /// name as its title), with its link (7.3 step 1).
  func ensureShare(_ zone: [String: Any], _ title: String) async throws -> [String: Any] {
    let zoneID = try householdZoneID(zone)
    var share: CKShare
    if let existing = try await updateShare(zoneID, { share in
      let sameTitle = title.isEmpty || (share[CKShare.SystemFieldKey.title] as? String) == title
      guard Self.isOpen(share) || !sameTitle else { return false }
      Self.makePrivate(share)
      if !title.isEmpty { share[CKShare.SystemFieldKey.title] = title as CKRecordValue }
      return true
    }) {
      share = existing
    } else {
      let fresh = CKShare(recordZoneID: zoneID)
      fresh.publicPermission = .none
      fresh[CKShare.SystemFieldKey.title] = title as CKRecordValue
      do {
        share = try await saveShare(fresh)
      } catch let error as CKError where error.code == .serverRecordChanged {
        // Another of the owner's devices created it at the same moment: use that one.
        guard let server = try await fetchShare(zoneID) else { throw error }
        share = server
      }
    }
    guard let url = share.url else {
      throw HouseholdSyncFailure("internalError", "CloudKit did not give the household's share a link.")
    }
    return ["url": url.absoluteString, "publicPermission": Self.permissionName(share.publicPermission)]
  }

  /// Sets the share's publicPermission back to none (7.3 step 1): `reset`, `none` when
  /// it already was, `noShare` when the household is not shared.
  func resetPublicPermission(_ zone: [String: Any]) async throws -> String {
    let zoneID = try householdZoneID(zone)
    // Set on every attempt, so a retry after a conflict that found nothing to undo reports `none`.
    var changed = false
    let share = try await updateShare(zoneID) { share in
      changed = Self.isOpen(share)
      if changed { Self.makePrivate(share) }
      return changed
    }
    if share == nil { return "noShare" }
    return changed ? "reset" : "none"
  }

  /// Whether the share lets anyone in who was not added: a public permission, or people who joined that way.
  static func isOpen(_ share: CKShare) -> Bool {
    return share.publicPermission != .none || share.participants.contains { $0.role == .publicUser }
  }

  /// Back to private: no public permission, and nobody left who came in through the public link.
  static func makePrivate(_ share: CKShare) {
    share.publicPermission = .none
    for participant in share.participants where participant.role == .publicUser {
      share.removeParticipant(participant)
    }
  }

  /// The people in the share, the owner included (7.6).
  func participants(_ zone: [String: Any]) async throws -> [[String: Any]] {
    let zoneID = try householdZoneID(zone)
    guard let share = try await fetchShare(zoneID) else { return [] }
    let me = share.currentUserParticipant
    return share.participants.map { participant in
      [
        "id": Self.participantKey(participant),
        "name": Self.personName(participant.userIdentity),
        "role": Self.roleName(participant.role),
        "status": Self.statusName(participant.acceptanceStatus),
        "isCurrentUser": me.map { $0 == participant } ?? false,
      ]
    }
  }

  /// Removes one participant from the share; that person loses access (11.1).
  func removeParticipant(_ zone: [String: Any], _ participantId: String) async throws {
    let zoneID = try householdZoneID(zone)
    let share = try await updateShare(zoneID) { share in
      guard !participantId.isEmpty,
            let participant = share.participants.first(where: { Self.participantKey($0) == participantId && $0.role != .owner }) else {
        // Nobody matched (gone already, or a list read before a change): say so, never report a removal.
        throw HouseholdSyncFailure("participantNotFound", "That person is not in the household's share.")
      }
      share.removeParticipant(participant)
      return true
    }
    if share == nil {
      throw HouseholdSyncFailure("unknownItem", "The household is not shared.")
    }
  }

  /// Deletes the share: every participant loses access, the zone and its records stay (11.1).
  func stopSharing(_ zone: [String: Any]) async throws {
    let id = shareID(try householdZoneID(zone))
    try await deleteRecord(id, in: container.privateCloudDatabase)
    // The QR code holds the old link: it goes too.
    Self.deleteQrCodes()
  }

  /// Deletes one record; a record that is already gone counts as deleted.
  private func deleteRecord(_ id: CKRecord.ID, in database: CKDatabase) async throws {
    do {
      let result = try await timed(database) { db in try await db.modifyRecords(saving: [], deleting: [id]) }
      for (_, outcome) in result.deleteResults {
        try outcome.get()
      }
    } catch let error as CKError where error.code == .unknownItem {
      return
    } catch let error as CKError where error.code == .partialFailure {
      let inner = error.partialErrorsByItemID?.values.compactMap { $0 as? CKError } ?? []
      if !inner.isEmpty && inner.allSatisfy({ $0.code == .unknownItem }) { return }
      throw inner.first ?? error
    }
  }

  // MARK: - Joining (a participant, shared database)

  /// A participant leaves the household (11.1) by deleting the share from its shared
  /// database; if CloudKit does not take that, by deleting the shared zone there. A share
  /// or zone that is already gone counts as left.
  func leaveShare(_ zone: [String: Any]) async throws {
    let zoneID = try householdZoneID(zone)
    defer { Self.deleteQrCodes() }
    do {
      try await deleteRecord(shareID(zoneID), in: container.sharedCloudDatabase)
    } catch let error as CKError where error.code == .zoneNotFound || error.code == .userDeletedZone {
      return
    } catch let error as CKError where error.code == .permissionFailure || error.code == .invalidArguments || error.code == .serverRejectedRequest {
      do {
        let result = try await timed(container.sharedCloudDatabase) { db in try await db.modifyRecordZones(saving: [], deleting: [zoneID]) }
        for (_, outcome) in result.deleteResults {
          try outcome.get()
        }
      } catch let zoneError as CKError where zoneError.code == .zoneNotFound || zoneError.code == .userDeletedZone {
        return
      }
    }
  }

  /// Refuses an invitation that is not a household of this app: another container, another zone, or a
  /// share that is not the zone-wide share. Reads only Info.plist (no CKContainer is made for it).
  static func checkInvitation(_ metadata: CKShare.Metadata) throws {
    guard let configured = configuredContainerIdentifier,
          metadata.containerIdentifier == configured,
          metadata.share.recordID.recordName == CKRecordNameZoneWideShare,
          metadata.share.recordID.zoneID.zoneName == householdZoneName else {
      throw HouseholdSyncFailure("notHousehold", "This link is not an OpenSlate household invitation.")
    }
  }

  /// The invitation the scene delegate hook put in the slot (section 5), now held under an id; NSNull when
  /// none. Memory only: it makes no CKContainer and calls no CloudKit API, so a device whose sync is off
  /// can read it at start and on every return to the foreground.
  static func takePendingInvitation() throws -> Any {
    guard let metadata = HouseholdSyncInvitations.take() else { return NSNull() }
    try checkInvitation(metadata)
    return invitationInfo(metadata, id: HouseholdSyncInvitations.keep(metadata))
  }

  /// The paste-link fallback (section 5): CKFetchShareMetadataOperation, held like a tapped invitation.
  func fetchInvitation(_ link: String) async throws -> [String: Any] {
    guard let url = URL(string: link.trimmingCharacters(in: .whitespacesAndNewlines)),
          url.scheme?.lowercased() == "https",
          let host = url.host?.lowercased(),
          host == "icloud.com" || host.hasSuffix(".icloud.com") else {
      throw HouseholdSyncFailure("invalidLink", "This is not an iCloud invitation link.")
    }
    let container = self.container
    let metadata: CKShare.Metadata = try await withCheckedThrowingContinuation { continuation in
      let operation = CKFetchShareMetadataOperation(shareURLs: [url])
      operation.shouldFetchRootRecord = false
      operation.configuration = Self.operationConfiguration()
      var found: Result<CKShare.Metadata, Error>?
      operation.perShareMetadataResultBlock = { _, result in
        found = result
      }
      operation.fetchShareMetadataResultBlock = { result in
        switch (found, result) {
        case (.success(let metadata)?, .success):
          continuation.resume(returning: metadata)
        case (.failure(let error)?, _):
          continuation.resume(throwing: error)
        case (_, .failure(let error)):
          continuation.resume(throwing: error)
        case (nil, .success):
          continuation.resume(throwing: HouseholdSyncFailure("unknownItem", "iCloud did not find this invitation."))
        }
      }
      container.add(operation)
    }
    try Self.checkInvitation(metadata)
    return Self.invitationInfo(metadata, id: HouseholdSyncInvitations.keep(metadata))
  }

  /// CKAcceptSharesOperation for a held invitation, run only after the person confirmed
  /// (7.4 step 3). Returns the shared zone, which the participant reaches through its
  /// shared database.
  func acceptInvitation(_ id: String) async throws -> [String: Any] {
    guard let metadata = HouseholdSyncInvitations.heldInvitation(id) else {
      throw HouseholdSyncFailure("unknownItem", "The invitation is no longer held. Open the invitation link again.")
    }
    try Self.checkInvitation(metadata)
    guard metadata.participantRole != .owner else {
      throw HouseholdSyncFailure("invalidArguments", "This Apple Account owns the household; it does not join it.")
    }
    let container = self.container
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      let operation = CKAcceptSharesOperation(shareMetadatas: [metadata])
      operation.configuration = Self.operationConfiguration()
      var outcome: Result<CKShare, Error>?
      operation.perShareResultBlock = { _, result in
        outcome = result
      }
      operation.acceptSharesResultBlock = { result in
        if case .failure(let error)? = outcome {
          continuation.resume(throwing: error)
          return
        }
        switch result {
        case .success: continuation.resume(returning: ())
        case .failure(let error): continuation.resume(throwing: error)
        }
      }
      container.add(operation)
    }
    HouseholdSyncInvitations.forget(id)
    return HouseholdSyncCoding.zone(metadata.share.recordID.zoneID)
  }

  // MARK: - The sharing sheet (the owner)

  /// Presents UICloudSharingController for the household's share, offering private,
  /// read-write participation only, and resolves when it closes, however it closes:
  /// whether the person changed the share (added or removed someone, or stopped sharing).
  func presentShareSheet(_ zone: [String: Any], anchor: [String: Double], presenter: @escaping @MainActor () -> UIViewController?) async throws -> Bool {
    let zoneID = try householdZoneID(zone)
    guard let share = try await fetchShare(zoneID) else {
      throw HouseholdSyncFailure("unknownItem", "The household is not shared yet.")
    }
    return try await Self.present(share, container: container, anchor: anchor, presenter: presenter)
  }

  @MainActor
  static func present(_ share: CKShare, container: CKContainer, anchor: [String: Double], presenter: @MainActor () -> UIViewController?) async throws -> Bool {
    guard var top = presenter() else {
      throw HouseholdSyncFailure("internalError", "There is no screen to show the sharing sheet on.")
    }
    while let next = top.presentedViewController, !next.isBeingDismissed {
      top = next
    }
    let delegate = HouseholdSharingSheetDelegate(title: share[CKShare.SystemFieldKey.title] as? String ?? "")
    let controller = UICloudSharingController(share: share, container: container)
    controller.availablePermissions = [.allowPrivate, .allowReadWrite]
    controller.delegate = delegate
    // A popover on iPad, pointing at the Invite button; iPhone shows it as a sheet.
    controller.modalPresentationStyle = .popover
    if let popover = controller.popoverPresentationController {
      popover.sourceView = top.view
      if let x = anchor["x"], let y = anchor["y"], let width = anchor["width"], let height = anchor["height"] {
        popover.sourceRect = top.view.convert(CGRect(x: x, y: y, width: width, height: height), from: nil)
      } else {
        popover.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
        popover.permittedArrowDirections = []
      }
    }
    top.present(controller, animated: true)
    // Up within 5 s, or it could not be shown; then wait until it is gone. A cancelled task stops
    // waiting (Task.sleep throws at once then, so the loops would spin otherwise).
    var waited = 0
    while controller.presentingViewController == nil && waited < 50 {
      do { try await Task.sleep(nanoseconds: 100_000_000) } catch { break }
      waited += 1
    }
    guard controller.presentingViewController != nil else {
      throw HouseholdSyncFailure("internalError", "The sharing sheet could not be shown.")
    }
    while controller.presentingViewController != nil {
      do { try await Task.sleep(nanoseconds: 250_000_000) } catch { break }
    }
    return withExtendedLifetime(delegate) { delegate.changed }
  }

  // MARK: - QR code (7.3 step 3)

  /// A QR code of `text` as a PNG in the app's caches (the previous one is deleted), made
  /// with CoreImage on the device. Returns its file:// URI.
  static func qrCodePng(_ text: String, _ size: Int) throws -> String {
    guard !text.isEmpty, text.utf8.count <= 2048 else {
      throw HouseholdSyncFailure("invalidArguments", "The QR code text must be 1 to 2048 bytes.")
    }
    guard let filter = CIFilter(name: "CIQRCodeGenerator") else {
      throw HouseholdSyncFailure("internalError", "CoreImage has no QR code generator.")
    }
    filter.setValue(Data(text.utf8), forKey: "inputMessage")
    filter.setValue("M", forKey: "inputCorrectionLevel")
    guard let output = filter.outputImage, output.extent.width > 0 else {
      throw HouseholdSyncFailure("internalError", "The QR code could not be made.")
    }
    // A white quiet zone of 4 modules all round, so the code scans on a dark screen too.
    let margin: CGFloat = 4
    let canvas = CGRect(x: 0, y: 0, width: output.extent.width + 2 * margin, height: output.extent.height + 2 * margin)
    let paper = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: canvas)
    let framed = output.transformed(by: CGAffineTransform(translationX: margin, y: margin)).composited(over: paper)
    let side = CGFloat(min(max(size, 64), 2048))
    let scale = max(1, (side / canvas.width).rounded(.down))
    let scaled = framed.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    guard let image = CIContext().createCGImage(scaled, from: scaled.extent),
          let png = UIImage(cgImage: image).pngData() else {
      throw HouseholdSyncFailure("internalError", "The QR code could not be drawn.")
    }
    let files = FileManager.default
    guard let folder = qrFolder else {
      throw HouseholdSyncFailure("internalError", "The app has no caches folder.")
    }
    try? files.removeItem(at: folder)
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    let file = folder.appendingPathComponent("\(UUID().uuidString).png")
    try png.write(to: file, options: .atomic)
    return file.absoluteString
  }

  /// Where the QR code PNG is kept: one file at a time, in the app's caches. Erase all data deletes the
  /// folder too (lib/backup/erase-files.ts).
  static var qrFolder: URL? {
    return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("household-invite", isDirectory: true)
  }

  /// Deletes the QR code PNG (stop sharing, here or in Apple's sheet; leave): it holds a link that no longer opens anything here.
  static func deleteQrCodes() {
    guard let folder = qrFolder else { return }
    try? FileManager.default.removeItem(at: folder)
  }

  // MARK: - Coding

  static func invitationInfo(_ metadata: CKShare.Metadata, id: String) -> [String: Any] {
    let zoneID = metadata.share.recordID.zoneID
    return [
      "id": id,
      "title": metadata.share[CKShare.SystemFieldKey.title] as? String ?? "",
      "ownerName": personName(metadata.ownerIdentity),
      "url": metadata.share.url?.absoluteString ?? "",
      "zoneName": zoneID.zoneName,
      "zoneOwner": zoneID.ownerName,
      "isOwner": metadata.participantRole == .owner,
    ]
  }

  /// A person's name as iCloud reports it; the email address or phone number they were
  /// invited with when iCloud gives no name; empty when it gives neither.
  static func personName(_ identity: CKUserIdentity) -> String {
    if let components = identity.nameComponents {
      let name = PersonNameComponentsFormatter.localizedString(from: components, style: .default)
      if !name.isEmpty { return name }
    }
    if let email = identity.lookupInfo?.emailAddress, !email.isEmpty { return email }
    if let phone = identity.lookupInfo?.phoneNumber, !phone.isEmpty { return phone }
    return ""
  }

  /// An id that names the same participant on the next fetch of the share.
  static func participantKey(_ participant: CKShare.Participant) -> String {
    if #available(iOS 17.0, *) {
      return participant.participantID
    }
    let identity = participant.userIdentity
    if let record = identity.userRecordID?.recordName { return "user:\(record)" }
    if let email = identity.lookupInfo?.emailAddress { return "email:\(email)" }
    if let phone = identity.lookupInfo?.phoneNumber { return "phone:\(phone)" }
    return ""
  }

  static func roleName(_ role: CKShare.ParticipantRole) -> String {
    switch role {
    case .owner: return "owner"
    case .privateUser: return "privateUser"
    case .publicUser: return "publicUser"
    default: return "unknown"
    }
  }

  static func statusName(_ status: CKShare.ParticipantAcceptanceStatus) -> String {
    switch status {
    case .pending: return "pending"
    case .accepted: return "accepted"
    case .removed: return "removed"
    default: return "unknown"
    }
  }
}

/// The sharing sheet's delegate: its title, and whether the person changed the share.
@MainActor
final class HouseholdSharingSheetDelegate: NSObject, UICloudSharingControllerDelegate {
  private let itemTitle: String
  private(set) var changed = false

  init(title: String) {
    itemTitle = title
  }

  func cloudSharingController(_ csc: UICloudSharingController, failedToSaveShareWithError error: Error) {}

  func itemTitle(for csc: UICloudSharingController) -> String? {
    return itemTitle.isEmpty ? nil : itemTitle
  }

  func cloudSharingControllerDidSaveShare(_ csc: UICloudSharingController) {
    changed = true
  }

  func cloudSharingControllerDidStopSharing(_ csc: UICloudSharingController) {
    changed = true
    // Stop Sharing in Apple's own sheet: the QR code's link opens nothing any more.
    HouseholdSyncCloud.deleteQrCodes()
  }
}
