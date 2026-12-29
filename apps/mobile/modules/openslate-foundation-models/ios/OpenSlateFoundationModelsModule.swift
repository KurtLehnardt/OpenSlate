import ExpoModulesCore

/// JavaScript's door to `OnDeviceModel`. What decides that nothing leaves the device is there.
public class OpenSlateFoundationModelsModule: Module {
  private let model = OnDeviceModel()

  public func definition() -> ModuleDefinition {
    let model = self.model

    Name("OpenSlateFoundationModels")

    // The app's JavaScript is loaded again or goes: nobody waits for the answer any more.
    OnDestroy {
      model.queue.async { model.cancelAll() }
    }

    // statusAsync() -> { state, language, contextSize, variant }
    AsyncFunction("statusAsync") { () -> [String: Any] in
      let status = model.status()
      return [
        "state": status.state.rawValue,
        "language": status.language,
        "contextSize": status.contextSize,
        "variant": status.variant ?? "",
      ]
    }
    .runOnQueue(model.queue)

    // writeRecipeAsync(id, instructions, prompt, limitSeconds) -> { json } or { failure }. Never rejects.
    AsyncFunction("writeRecipeAsync") { (id: Int, instructions: String, prompt: String, limitSeconds: Double, promise: Promise) in
      model.writeRecipe(id: id, instructions: instructions, prompt: prompt, limit: limitSeconds) { outcome in
        switch outcome {
        case .answer(let json): promise.resolve(["json": json])
        case .failure(let failure): promise.resolve(["failure": failure.rawValue])
        }
      }
    }
    .runOnQueue(model.queue)

    AsyncFunction("cancelAsync") { (id: Int) in
      model.cancel(id: id)
    }
    .runOnQueue(model.queue)
  }
}
