// Measures what Apple Vision finds in photos of fridges and cupboards (docs/specs/recipe-ideas.md, section 6.1).
//
//   swiftc -O measure.swift -o measure
//   ./measure <folder with <id>.jpg files> > raw.json
//
// It uses only calls that iPadOS 17 has: VNClassifyImageRequest on the whole picture and on overlapping cut-outs, and
// VNRecognizeTextRequest. The picture is decoded no larger than 2,048 pixels, as the app does, and one cut-out is
// looked at at a time, because the 6th generation iPad has 2 GB of memory. It maps nothing to foods: what counts as a
// food, and from which confidence on, is decided by score.mjs, so that a threshold can be tuned without a new run.
import Foundation
import ImageIO
import Vision

let maxDimension = 2048
/// Labels below this are never written out.
let lowest: Float = 0.05
/// Side of a cut-out as a part of the picture's short side, by level. Neighbours overlap by half.
let levels: [(name: String, part: Double)] = [("half", 1.0 / 2), ("third", 1.0 / 3), ("fifth", 1.0 / 5)]

func decode(_ url: URL) -> CGImage? {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceShouldCacheImmediately: true,
    kCGImageSourceThumbnailMaxPixelSize: maxDimension,
  ]
  return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
}

/// [label, confidence, whether Apple's own curve promises 90 % precision at this confidence]
func classify(_ image: CGImage) throws -> [[Any]] {
  let request = VNClassifyImageRequest()
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  return (request.results ?? []).filter { $0.confidence >= lowest }.map {
    let precise = $0.hasPrecisionRecallCurve && $0.hasMinimumRecall(0.01, forPrecision: 0.9)
    return [$0.identifier, (Double($0.confidence) * 1000).rounded() / 1000, precise]
  }
}

/// Small print is only found when a cut-out is enlarged first: Vision overlooks text that is a few pixels high.
let textSide = 1024

func enlarged(_ image: CGImage) -> CGImage {
  let factor = Double(textSide) / Double(min(image.width, image.height))
  if factor <= 1 { return image }
  let (width, height) = (Int(Double(image.width) * factor), Int(Double(image.height) * factor))
  guard let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
  else { return image }
  context.interpolationQuality = .high
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  return context.makeImage() ?? image
}

func read(_ image: CGImage) throws -> [[Any]] {
  let request = VNRecognizeTextRequest()
  request.minimumTextHeight = 0
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.revision = VNRecognizeTextRequestRevision3
  request.automaticallyDetectsLanguage = true
  let handler = VNImageRequestHandler(cgImage: enlarged(image), options: [:])
  // The very first run after an update of macOS can fail once, while the system prepares the model.
  do { try handler.perform([request]) } catch { try handler.perform([request]) }
  return (request.results ?? []).compactMap { line in
    guard let best = line.topCandidates(1).first else { return nil }
    return [best.string, (Double(best.confidence) * 100).rounded() / 100]
  }
}

/// Starting points that cover `length` with pieces of `side`, neighbours overlapping by at least half.
func starts(_ length: Int, _ side: Int) -> [Int] {
  if length <= side { return [0] }
  let steps = Int((Double(length - side) / (Double(side) / 2)).rounded(.up))
  return (0...steps).map { $0 * (length - side) / steps }
}

func cutouts(_ image: CGImage, _ part: Double) -> [CGRect] {
  let side = Int(Double(min(image.width, image.height)) * part)
  return starts(image.height, side).flatMap { y in
    starts(image.width, side).map { x in CGRect(x: x, y: y, width: side, height: side) }
  }
}

func seconds(since start: Date) -> Double { (Date().timeIntervalSince(start) * 100).rounded() / 100 }

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
  .filter { $0.pathExtension == "jpg" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
var out: [String: Any] = [:]
for file in files {
  try autoreleasepool {
    guard let image = decode(file) else { fatalError("Cannot read \(file.lastPathComponent)") }
    var start = Date()
    var labels: [String: [[Any]]] = ["whole": try classify(image)]
    var time = ["whole": seconds(since: start)]
    for level in levels {
      start = Date()
      // The best confidence of each label over all cut-outs of this level, and how many cut-outs have it.
      var best: [String: (Double, Bool, Int)] = [:]
      for rect in cutouts(image, level.part) {
        try autoreleasepool {
          for label in try classify(image.cropping(to: rect)!) {
            let (name, confidence, precise) = (label[0] as! String, label[1] as! Double, label[2] as! Bool)
            let old = best[name] ?? (0, false, 0)
            best[name] = (max(old.0, confidence), old.1 || precise, old.2 + 1)
          }
        }
      }
      labels[level.name] = best.sorted { $0.key < $1.key }.map { [$0.key, $0.value.0, $0.value.1, $0.value.2] }
      time[level.name] = seconds(since: start)
    }
    start = Date()
    var text = ["whole": try read(image)]
    time["text"] = seconds(since: start)
    for level in levels.prefix(2) {
      start = Date()
      text[level.name] = try cutouts(image, level.part).flatMap { rect in
        try autoreleasepool { try read(image.cropping(to: rect)!) }
      }
      time["text-" + level.name] = seconds(since: start)
    }
    out[file.deletingPathExtension().lastPathComponent] = [
      "width": image.width, "height": image.height, "labels": labels, "text": text, "seconds": time,
    ]
    FileHandle.standardError.write("\(file.lastPathComponent) \(time)\n".data(using: .utf8)!)
  }
}
let json = try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys, .prettyPrinted])
FileHandle.standardOutput.write(json)
