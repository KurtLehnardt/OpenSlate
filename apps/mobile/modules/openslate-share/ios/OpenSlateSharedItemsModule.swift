import ExpoModulesCore

/// The JavaScript side of SharedItems. See ../index.ts. In a build without the Share extension every function does nothing.
public final class OpenSlateSharedItemsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OpenSlateSharedItems")

    // Whether this build has the Share extension and can reach its folder. The app asks once.
    Function("available") { () -> Bool in
      Self.items != nil
    }

    AsyncFunction("waiting") { () -> [String] in
      Self.items?.waiting() ?? []
    }

    AsyncFunction("read") { (name: String) -> String? in
      Self.items?.read(name)
    }

    // Not async: the screen that takes the item over must have it, or know that it has not, in one step.
    Function("take") { (name: String) -> String? in
      Self.items?.take(name)?.absoluteString
    }

    Function("drop") { (name: String) in
      Self.items?.drop(name)
    }

    // Not async: Erase all data must know the result. False: something is left. In a build that cannot reach the folder,
    // false says that an earlier build may have left something.
    Function("clear") { () -> Bool in
      Self.items?.clear() ?? !SharedItems.mayBeLeft()
    }
  }

  /// Looked up at the first use and once. Not in definition(), which Expo calls while the app starts: the lookup asks
  /// another process of iOS.
  private static let items: SharedItems? = SharedItems.inAppGroup()
}
