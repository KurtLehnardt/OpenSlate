import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Makes a shared picture small enough for an extension, which may use far less memory than an app.
///
/// ImageIO reads it from its file and decodes it at the smaller size, never at the full one. The copy is a JPEG without
/// the place, the time and the camera that the original may name.
enum SharedPicture {
  /// What the app reads text from (OCR_MAX_DIMENSION in lib/recipe-import/photo-flow.ts). More would be thrown away there.
  static let longestSide = 3072
  /// Some kinds can only be decoded whole. This is the largest picture for which that is tried: that of a 100 megapixel camera.
  static let maxPixels = 110_000_000
  static let maxBytes = 100 * 1024 * 1024

  enum Problem: Error { case tooLarge, unreadable }

  static func reduce(_ original: URL, to copy: URL) throws {
    guard let size = try? original.resourceValues(forKeys: [.fileSizeKey]).fileSize else { throw Problem.unreadable }
    guard size <= maxBytes else { throw Problem.tooLarge }
    // Not the whole picture in memory for a later use either.
    let cold = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(original as CFURL, cold),
      let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, cold) as? [CFString: Any],
      let width = facts[kCGImagePropertyPixelWidth] as? Int, let height = facts[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0
    else { throw Problem.unreadable }
    guard width <= maxPixels / height else { throw Problem.tooLarge }

    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: min(longestSide, max(width, height)),
    ]
    guard let small = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw Problem.unreadable }
    try write(small, to: copy)
  }

  static func write(_ picture: CGImage, to copy: URL) throws {
    guard let target = CGImageDestinationCreateWithURL(copy as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw Problem.unreadable }
    CGImageDestinationAddImage(target, onWhite(picture), [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    guard CGImageDestinationFinalize(target) else { throw Problem.unreadable }
  }

  /// JPEG knows no transparency and would make it black, and with it black letters on a clear ground.
  private static func onWhite(_ picture: CGImage) -> CGImage {
    if [.none, .noneSkipFirst, .noneSkipLast].contains(picture.alphaInfo) { return picture }
    let area = CGRect(x: 0, y: 0, width: picture.width, height: picture.height)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil, width: picture.width, height: picture.height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return picture }
    context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    context.fill(area)
    context.draw(picture, in: area)
    return context.makeImage() ?? picture
  }
}
