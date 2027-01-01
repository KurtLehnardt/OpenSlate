import Foundation
import UniformTypeIdentifiers

#if canImport(UIKit)
  import UIKit
#endif

/// Turns what another app shares into one item for OpenSlate: one web address, or one text, or pictures.
///
/// Everything comes from outside. Kind, size and number are checked before anything is read whole.
enum ShareInput {
  /// The app reads at most 256 Ki characters as recipes (MAX_SPLIT_CHARS in packages/shared/src/recipe-import/split.ts).
  static let maxText = 256 * 1024
  /// MAX_URL_CHARS in lib/recipe-import/url-policy.ts.
  static let maxLink = 2048
  /// MAX_PHOTO_PAGES in lib/recipe-import/photo-pages.ts.
  static let maxPictures = 6
  /// A text with fewer lines beside pictures is their caption.
  static let linesOfText = 3

  /// What the person is told. One short sentence each.
  enum Problem: Error, CaseIterable {
    case unsupported, tooManyPictures, longText, longLink, largePicture, unreadablePicture, full, failed

    var words: String {
      switch self {
      case .unsupported: return "OpenSlate can take a web link, text or pictures."
      case .tooManyPictures: return "OpenSlate can take up to \(ShareInput.maxPictures) pictures at a time."
      case .longText: return "This text is too long for OpenSlate."
      case .longLink: return "This link is too long for OpenSlate."
      case .largePicture: return "This picture is too large for OpenSlate."
      case .unreadablePicture: return "OpenSlate cannot read this picture."
      case .full: return "Open OpenSlate first. What you shared before is still waiting there."
      case .failed: return "This could not be saved. Please try again."
      }
    }
  }

  /// Saves one item, or throws the Problem. `texts`: what the other app wrote beside the attachments.
  static func save(_ providers: [NSItemProvider], texts: [String], to items: SharedItems) async throws {
    var longLink = false
    for provider in providers where has(provider, .url) && !has(provider, .fileURL) {
      guard let link = await link(provider) else { continue }
      if link.utf8.count <= maxLink { return try await add(to: items) { _ in [.link(link)] } }
      longLink = true
    }
    if longLink { throw Problem.longLink }

    let pictures = providers.filter { has($0, .image) }
    let text = try await text(providers, texts)
    let lines = text.split(whereSeparator: \.isNewline).filter { !$0.allSatisfy(\.isWhitespace) }.count
    if lines > 0, pictures.isEmpty || lines >= linesOfText { return try await add(to: items) { _ in [.text(text)] } }

    guard !pictures.isEmpty else { throw Problem.unsupported }
    guard pictures.count <= maxPictures else { throw Problem.tooManyPictures }
    try await add(to: items) { draft in
      var parts: [SharedItems.Part] = []
      // One after the other, so that only one is in memory.
      for (i, provider) in pictures.enumerated() {
        guard let place = SharedItems.place(in: draft, part: i, type: "image/jpeg") else { throw Problem.failed }
        try await picture(provider, to: place)
        parts.append(.file(type: "image/jpeg"))
      }
      return parts
    }
  }

  private static func add(to items: SharedItems, _ parts: (URL) async throws -> [SharedItems.Part]) async throws {
    do {
      let draft = try items.begin()
      do {
        let list = try await parts(draft)
        // The person tapped Cancel meanwhile.
        try Task.checkCancellation()
        try items.finish(draft, list)
      } catch {
        items.cancel(draft)
        throw error
      }
    } catch let problem as Problem {
      throw problem
    } catch is CancellationError {
      throw CancellationError()
    } catch SharedItems.Problem.full {
      throw Problem.full
    } catch SharedItems.Problem.tooLong {
      throw Problem.longText
    } catch {
      throw Problem.failed
    }
  }

  private static func has(_ provider: NSItemProvider, _ type: UTType) -> Bool { provider.hasItemConformingToTypeIdentifier(type.identifier) }

  // MARK: - One address

  /// The address when it is one of the web. The app checks it again before it asks for the page (checkWebUrl).
  static func webAddress(_ url: URL?) -> String? {
    guard let url, let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), url.host?.isEmpty == false else { return nil }
    return url.absoluteString
  }

  private static func link(_ provider: NSItemProvider) async -> String? {
    let item = await object(provider, .url)
    if let url = item as? URL { return webAddress(url) }
    if let text = item as? String { return webAddress(URL(string: text)) }
    if let data = item as? Data, data.count <= maxLink * 2 { return webAddress(URL(dataRepresentation: data, relativeTo: nil)) }
    return nil
  }

  // MARK: - Text

  private static func text(_ providers: [NSItemProvider], _ beside: [String]) async throws -> String {
    var found: [String] = []
    for provider in providers where has(provider, .plainText) {
      if let text = try await text(provider) { found.append(text) }
    }
    // Some apps hand over the words only beside the attachments.
    let text = (found.isEmpty ? beside : found).joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
    guard text.utf16.count <= maxText else { throw Problem.longText }
    return text
  }

  private static func text(_ provider: NSItemProvider) async throws -> String? {
    let read: Result<String?, Problem>? = await file(provider, .plainText) { url in
      guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return .success(nil) }
      // Four bytes are the longest character.
      guard size <= maxText * 4 else { return .failure(.longText) }
      var encoding = String.Encoding.utf8
      return .success((try? String(contentsOf: url, encoding: .utf8)) ?? (try? String(contentsOf: url, usedEncoding: &encoding)))
    }
    if let text = try read?.get() { return text }
    let item = await object(provider, .plainText)
    if let data = item as? Data, data.count <= maxText * 4 { return String(data: data, encoding: .utf8) }
    return item as? String ?? (item as? NSAttributedString)?.string
  }

  // MARK: - Pictures

  private static func picture(_ provider: NSItemProvider, to place: URL) async throws {
    let done: Result<Void, Error>? = await file(provider, .image) { url in Result { try SharedPicture.reduce(url, to: place) } }
    do {
      if let done { return try done.get() }
      // The editor of a screenshot hands over the picture itself and no file.
      try write(await object(provider, .image), to: place)
    } catch SharedPicture.Problem.tooLarge {
      throw Problem.largePicture
    } catch {
      throw Problem.unreadablePicture
    }
  }

  private static func write(_ item: Any?, to place: URL) throws {
    if let url = item as? URL, url.isFileURL { return try SharedPicture.reduce(url, to: place) }
    #if canImport(UIKit)
      if let image = item as? UIImage, image.size.width > 0, image.size.height > 0 {
        let most = CGFloat(SharedPicture.longestSide)
        let scale = min(1, most / (max(image.size.width, image.size.height) * image.scale))
        let size = CGSize(width: image.size.width * image.scale * scale, height: image.size.height * image.scale * scale)
        if let small = image.preparingThumbnail(of: size)?.cgImage { return try SharedPicture.write(small, to: place) }
      }
    #endif
    throw SharedPicture.Problem.unreadable
  }

  // MARK: - Providers

  /// Nil: the provider has no file of this kind. iOS deletes the file when `use` returns, so the work is done in it.
  private static func file<T>(_ provider: NSItemProvider, _ type: UTType, _ use: @escaping (URL) -> T) async -> T? {
    await withCheckedContinuation { done in
      _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in done.resume(returning: url.map(use)) }
    }
  }

  private static func object(_ provider: NSItemProvider, _ type: UTType) async -> Any? {
    await withCheckedContinuation { done in
      provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in done.resume(returning: item) }
    }
  }
}
