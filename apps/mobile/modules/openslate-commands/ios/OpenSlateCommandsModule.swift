import ExpoModulesCore
import UIKit

/// The JavaScript side of CommandBridge. See ../index.ts.
public final class OpenSlateCommandsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OpenSlateCommands")

    Events("onCommand")

    OnStartObserving("onCommand") { [weak self] in
      guard let self else { return }
      CommandBridge.shared.attach(self) { [weak self] request in
        self?.sendEvent("onCommand", ["id": request.id, "kind": request.kind, "payload": request.payload])
      }
    }

    OnStopObserving("onCommand") { [weak self] in
      guard let self else { return }
      CommandBridge.shared.detach(self)
    }

    OnDestroy { [weak self] in
      guard let self else { return }
      CommandBridge.shared.detach(self)
    }

    // False: the command was settled before, so nobody hears this answer.
    Function("answer") { (id: String, text: String) -> Bool in
      CommandBridge.shared.answer(id, text)
    }

    Function("fail") { (id: String, code: String) -> Bool in
      CommandBridge.shared.fail(id, code)
    }

    // Everything below is a Function and not an AsyncFunction: the claim is asked within a transaction of the database,
    // and must answer at once.
    Function("claim") { (run: String) -> Bool in
      CommandBridge.shared.claim(run)
    }

    // An unknown advice keeps the file, and an unknown question is only a sentence.
    Function("finish") { (run: String, advice: String, sentence: String, lost: String, question: [String: String]?, done: Bool) -> Bool in
      CommandBridge.shared.finish(run, CommandQueue.Advice(rawValue: advice) ?? .keep, sentence, lost: lost, question: CommandQuestion(question), done: done)
    }

    Function("waiting") { () -> [String] in
      CommandBridge.shared.queue.waiting()
    }

    Function("take") { (id: String) -> [String: String]? in
      CommandBridge.shared.take(id).map { ["run": $0.run, "text": $0.text] }
    }

    Function("held") { () -> [[String: String]] in
      CommandBridge.shared.held().map { item in
        var held = ["id": item.id, "place": item.place.rawValue]
        if let text = item.text { held["text"] = text }
        return held
      }
    }

    Function("discard") { (id: String) in
      CommandBridge.shared.queue.discard(id)
    }

    Function("undone") { () -> [String] in
      CommandBridge.shared.queue.undone()
    }

    Function("clear") { (ids: [String]) -> Bool in
      CommandBridge.shared.queue.clear(ids)
    }

    // Time from iOS to finish something after the intent has ended or the app has left the screen. iOS may end it early.
    Function("beginWork") { () -> Int in
      let work = Work()
      work.id = UIApplication.shared.beginBackgroundTask(withName: "OpenSlate command") {
        UIApplication.shared.endBackgroundTask(work.id)
      }
      return work.id.rawValue
    }

    Function("endWork") { (id: Int) in
      UIApplication.shared.endBackgroundTask(UIBackgroundTaskIdentifier(rawValue: id))
    }
  }

  /// The end that iOS sets needs the identifier, which is known only after the task has begun.
  private final class Work: @unchecked Sendable {
    var id = UIBackgroundTaskIdentifier.invalid
  }
}
