import AVFAudio
import AVFoundation
import Foundation
import Speech
import UIKit

/// Listens to the microphone and turns speech into text on this device.
///
/// Two promises, which `on-device.test.ts` checks in this source:
/// - Recognition starts in one place only, `beginRecognition`, and only when the recogniser supports
///   on-device recognition and the request demands it. Apple may otherwise send the audio to its servers.
/// - Audio goes from the microphone into the request and nowhere else. No file, no copy, no network.
///
/// Everything runs on `queue`, one listening at a time. The microphone stops on `finish`, `cancel`, the
/// time limit, the app leaving the foreground, a call or another interruption, and when the module goes.
/// The JavaScript side stops it earlier (silence, another screen, the screensaver); what is here holds
/// even when JavaScript does not answer.
final class OnDeviceListener: NSObject {
  /// The raw values are what JavaScript reads.
  enum StartResult: String {
    case listening
    case notOnDevice
    case notAllowed
    case busy
    case failed
  }

  enum EndReason: String {
    case finished
    case limit
    case background
    case interrupted
    case dictationOff
    case failed
  }

  let queue = DispatchQueue(label: "com.openslate.speech", qos: .userInitiated)
  /// (id, text so far, whether the recogniser starts its text again after this one)
  var onText: ((Int, String, Bool) -> Void)?
  var onEnd: ((Int, EndReason) -> Void)?

  /// How long the last words may take after the microphone is off.
  private static let lastWords: TimeInterval = 2
  /// More hints than this make recognition worse, says Apple.
  private static let maxHints = 100

  private final class Listening {
    let id: Int
    let recognizer: SFSpeechRecognizer
    let request: SFSpeechAudioBufferRecognitionRequest
    let engine: AVAudioEngine
    var task: SFSpeechRecognitionTask?
    var observers: [NSObjectProtocol] = []
    var microphoneOn = true
    /// Why the microphone went off, while the last words are still to come.
    var ending: EndReason?

    init(id: Int, recognizer: SFSpeechRecognizer, request: SFSpeechAudioBufferRecognitionRequest, engine: AVAudioEngine) {
      self.id = id
      self.recognizer = recognizer
      self.request = request
      self.engine = engine
    }
  }

  private struct AudioSettings {
    let category: AVAudioSession.Category
    let mode: AVAudioSession.Mode
    let policy: AVAudioSession.RouteSharingPolicy
    let options: AVAudioSession.CategoryOptions
  }

  private var current: Listening?
  /// What the audio session was before the microphone went on. Nil when there is nothing to put back.
  private var settingsBefore: AudioSettings?
  /// This listener turned the audio session on, so it has to turn it off.
  private var sessionIsOn = false

  // MARK: - What this device can do

  /// The recogniser for the person's English, or American English. Nil when none works on the device.
  /// English only: the app's own words for "no" and the food names are English.
  private static func onDeviceRecognizer() -> SFSpeechRecognizer? {
    let english = Locale.preferredLanguages.filter { $0.lowercased().hasPrefix("en") }
    for identifier in english + ["en-US"] {
      // For a locale that it does not have, iOS may answer with the language of the keyboard.
      guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: identifier)),
            recognizer.locale.identifier.lowercased().hasPrefix("en"),
            recognizer.supportsOnDeviceRecognition
      else { continue }
      return recognizer
    }
    return nil
  }

  /// Asks nobody for anything.
  func isSupported() -> Bool {
    return Self.onDeviceRecognizer() != nil
  }

  // MARK: - Permissions

  /// Asks for the microphone, and for speech recognition only when the microphone was allowed.
  static func requestPermissions(_ done: @escaping (_ microphone: String, _ speech: String) -> Void) {
    requestMicrophone { allowed in
      guard allowed else {
        done(refusedMicrophone(), "undetermined")
        return
      }
      SFSpeechRecognizer.requestAuthorization { status in
        done("granted", name(of: status))
      }
    }
  }

  private static func requestMicrophone(_ done: @escaping (Bool) -> Void) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: done)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(done)
    }
  }

  /// Settings cannot help when Screen Time or an administrator blocks the microphone. The audio session only knows
  /// "denied"; the capture device tells the two apart.
  private static func refusedMicrophone() -> String {
    return AVCaptureDevice.authorizationStatus(for: .audio) == .restricted ? "restricted" : "denied"
  }

  private static func name(of status: SFSpeechRecognizerAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "granted"
    case .restricted: return "restricted"
    case .notDetermined: return "undetermined"
    default: return "denied"
    }
  }

  private static func isAllowed() -> Bool {
    let microphone: Bool
    if #available(iOS 17.0, *) {
      microphone = AVAudioApplication.shared.recordPermission == .granted
    } else {
      microphone = AVAudioSession.sharedInstance().recordPermission == .granted
    }
    return microphone && SFSpeechRecognizer.authorizationStatus() == .authorized
  }

  // MARK: - Listening

  /// Call on `queue`. Never asks for a permission.
  func start(id: Int, hints: [String], limit: TimeInterval) -> StartResult {
    dispatchPrecondition(condition: .onQueue(queue))
    if let old = current { close(old) }
    guard let recognizer = Self.onDeviceRecognizer() else { return .notOnDevice }
    guard Self.isAllowed() else { return .notAllowed }
    // The app may have left the screen while the permission question was up.
    guard DispatchQueue.main.sync(execute: { UIApplication.shared.applicationState != .background }) else { return .failed }

    do {
      try takeAudioSession()
    } catch {
      giveBackAudioSession()
      return Self.isBusy(error) ? .busy : .failed
    }

    let engine = AVAudioEngine()
    let request = Self.makeRequest(hints: hints)
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // Without an input the format is empty, and a tap on it would crash.
    guard format.sampleRate > 0, format.channelCount > 0 else {
      giveBackAudioSession()
      return .failed
    }

    let listening = Listening(id: id, recognizer: recognizer, request: request, engine: engine)
    current = listening
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
    watch(listening)
    engine.prepare()
    do {
      try engine.start()
    } catch {
      close(listening)
      return .failed
    }
    guard beginRecognition(listening) else {
      close(listening)
      return .notOnDevice
    }
    queue.asyncAfter(deadline: .now() + limit) { [weak self, weak listening] in
      guard let self, let listening else { return }
      self.wrapUp(listening, reason: .limit)
    }
    return .listening
  }

  /// The person is done: the microphone goes off now, the last words may still come.
  func finish(id: Int) {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let listening = current, listening.id == id else { return }
    wrapUp(listening, reason: .finished)
  }

  /// Nobody wants the words any more. Sends nothing.
  func cancel(id: Int) {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let listening = current, listening.id == id else { return }
    close(listening)
  }

  func cancelAll() {
    dispatchPrecondition(condition: .onQueue(queue))
    if let listening = current { close(listening) }
  }

  /// The only place that makes a request, so that every request stays on the device.
  private static func makeRequest(hints: [String]) -> SFSpeechAudioBufferRecognitionRequest {
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.contextualStrings = Array(hints.prefix(maxHints))
    if #available(iOS 16.0, *) {
      request.addsPunctuation = true
    }
    return request
  }

  /// The only place that starts recognition. False when it would not stay on the device.
  private func beginRecognition(_ listening: Listening) -> Bool {
    let recognizer = listening.recognizer
    let request = listening.request
    let callbacks = OperationQueue()
    callbacks.underlyingQueue = queue
    recognizer.queue = callbacks
    guard recognizer.supportsOnDeviceRecognition && request.requiresOnDeviceRecognition else { return false }
    listening.task = recognizer.recognitionTask(with: request) { [weak self, weak listening] result, error in
      guard let self, let listening, self.current === listening else { return }
      self.heard(listening, result, error)
    }
    return true
  }

  private func heard(_ listening: Listening, _ result: SFSpeechRecognitionResult?, _ error: Error?) {
    if let result {
      // From iOS 18 on, text on the device starts again after a pause. The metadata comes with the end of each part.
      let ended = result.isFinal || result.speechRecognitionMetadata != nil
      onText?(listening.id, result.bestTranscription.formattedString, ended)
      if result.isFinal {
        end(listening, listening.ending ?? .finished)
        return
      }
    }
    if let error {
      end(listening, listening.ending ?? Self.reason(for: error as NSError))
    }
  }

  private static func reason(for error: NSError) -> EndReason {
    switch (error.domain, error.code) {
    // Nobody said anything.
    case ("kAFAssistantErrorDomain", 1110): return .finished
    // Siri and Dictation are off, and recognition on the device needs one of them.
    case ("kLSRErrorDomain", 201): return .dictationOff
    default: return .failed
    }
  }

  /// The microphone goes off, and the recogniser gets a moment for the last words.
  private func wrapUp(_ listening: Listening, reason: EndReason) {
    guard current === listening, listening.ending == nil else { return }
    listening.ending = reason
    microphoneOff(listening)
    listening.request.endAudio()
    queue.asyncAfter(deadline: .now() + Self.lastWords) { [weak self, weak listening] in
      guard let self, let listening else { return }
      self.end(listening, reason)
    }
  }

  private func end(_ listening: Listening, _ reason: EndReason) {
    guard current === listening else { return }
    close(listening)
    onEnd?(listening.id, reason)
  }

  /// Stops everything, whatever state it is in.
  private func close(_ listening: Listening) {
    guard current === listening else { return }
    current = nil
    listening.observers.forEach(NotificationCenter.default.removeObserver)
    listening.observers = []
    microphoneOff(listening)
    listening.task?.cancel()
    listening.task = nil
  }

  private func microphoneOff(_ listening: Listening) {
    guard listening.microphoneOn else { return }
    listening.microphoneOn = false
    listening.engine.inputNode.removeTap(onBus: 0)
    listening.engine.stop()
    giveBackAudioSession()
  }

  // MARK: - What stops it from outside

  private func watch(_ listening: Listening) {
    // iOS sends "resign active" for a call, Control Center, Siri and the app switcher, before "background".
    observe(listening, UIApplication.willResignActiveNotification) { _ in .background }
    observe(listening, UIApplication.didEnterBackgroundNotification) { _ in .background }
    observe(listening, AVAudioSession.mediaServicesWereResetNotification) { _ in .interrupted }
    observe(listening, AVAudioSession.interruptionNotification) { note in
      let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      return type == AVAudioSession.InterruptionType.began.rawValue ? .interrupted : nil
    }
    // Headphones were plugged in or pulled out. The engine stops by itself then.
    observe(listening, .AVAudioEngineConfigurationChange, object: listening.engine) { [weak listening] _ in
      listening?.engine.isRunning == false ? .interrupted : nil
    }
    #if compiler(>=6.4)
    if #available(iOS 27.0, *) {
      // Takes the place of the interruption notification, which iOS 27 deprecates.
      observe(listening, AVAudioSession.didBecomeInactiveNotification) { note in
        // The app turns the session off itself too, perhaps for the listening before this one.
        let context = note.userInfo?[AVAudioSession.deactivationContextKey] as? AVAudioSession.DeactivationContext
        return context?.source == .system ? .interrupted : nil
      }
    }
    #endif
  }

  private func observe(
    _ listening: Listening,
    _ name: Notification.Name,
    object: Any? = nil,
    _ reason: @escaping (Notification) -> EndReason?
  ) {
    let observer = NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { [weak self, weak listening] note in
      // Not on the thread that sends this: the audio engine must not be stopped or asked from there.
      self?.queue.async { [weak self, weak listening] in
        guard let self, let listening, let reason = reason(note) else { return }
        self.end(listening, listening.ending ?? reason)
      }
    }
    listening.observers.append(observer)
  }

  // MARK: - The audio session

  private func takeAudioSession() throws {
    let session = AVAudioSession.sharedInstance()
    settingsBefore = AudioSettings(
      category: session.category, mode: session.mode, policy: session.routeSharingPolicy, options: session.categoryOptions)
    // Apple's own example for speech: no processing of the sound between the microphone and the recogniser.
    try session.setCategory(.record, mode: .measurement, options: [])
    try session.setActive(true, options: [])
    sessionIsOn = true
  }

  /// Other apps may play again, and this app's photo videos find the session as they left it.
  private func giveBackAudioSession() {
    guard let before = settingsBefore else { return }
    settingsBefore = nil
    let session = AVAudioSession.sharedInstance()
    // Also when a video has changed the category since: without this, the music that stopped for the microphone
    // would not come back.
    if sessionIsOn {
      sessionIsOn = false
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
    // Something else in the app, a video for example, has set the session for itself since. Its settings stay.
    guard session.category == .record else { return }
    try? session.setCategory(before.category, mode: before.mode, policy: before.policy, options: before.options)
  }

  /// A phone or FaceTime call has the microphone.
  private static func isBusy(_ error: Error) -> Bool {
    let code = (error as NSError).code
    return code == AVAudioSession.ErrorCode.insufficientPriority.rawValue
      || code == AVAudioSession.ErrorCode.cannotInterruptOthers.rawValue
      || code == AVAudioSession.ErrorCode.isBusy.rawValue
  }
}
