import ExpoModulesCore

/// JavaScript's door to `OnDeviceListener`. Speech becomes text on this device only; what decides that is there.
public class OpenSlateSpeechModule: Module {
  private let listener = OnDeviceListener()

  public func definition() -> ModuleDefinition {
    let listener = self.listener

    Name("OpenSlateSpeech")

    // onSpeechText { id, text, ended }, onSpeechEnd { id, reason }
    Events("onSpeechText", "onSpeechEnd")

    OnCreate { [weak self] in
      listener.onText = { [weak self] id, text, ended in
        self?.sendEvent("onSpeechText", ["id": id, "text": text, "ended": ended])
      }
      listener.onEnd = { [weak self] id, reason in
        self?.sendEvent("onSpeechEnd", ["id": id, "reason": reason.rawValue])
      }
    }

    // The app's JavaScript is loaded again or goes: nobody could press Done any more.
    OnDestroy {
      listener.queue.async { listener.cancelAll() }
    }

    // isSupportedAsync() -> Bool. Shows no question.
    AsyncFunction("isSupportedAsync") { () -> Bool in
      return listener.isSupported()
    }
    .runOnQueue(listener.queue)

    // requestPermissionsAsync() -> { microphone, speech }: "granted", "denied", "restricted" or "undetermined"
    AsyncFunction("requestPermissionsAsync") { (promise: Promise) in
      OnDeviceListener.requestPermissions { microphone, speech in
        promise.resolve(["microphone": microphone, "speech": speech])
      }
    }

    // startAsync(id, hints, limitSeconds) -> "listening", "notOnDevice", "notAllowed", "busy" or "failed"
    AsyncFunction("startAsync") { (id: Int, hints: [String], limitSeconds: Double) -> String in
      return listener.start(id: id, hints: hints, limit: limitSeconds).rawValue
    }
    .runOnQueue(listener.queue)

    AsyncFunction("finishAsync") { (id: Int) in
      listener.finish(id: id)
    }
    .runOnQueue(listener.queue)

    AsyncFunction("cancelAsync") { (id: Int) in
      listener.cancel(id: id)
    }
    .runOnQueue(listener.queue)
  }
}
