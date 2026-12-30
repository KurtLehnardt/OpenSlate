import ExpoModulesCore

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
      CommandBridge.shared.settle(id, .answered(text))
    }

    Function("fail") { (id: String, code: String) -> Bool in
      CommandBridge.shared.settle(id, .failed(code))
    }
  }
}
