import ExpoModulesCore
import WidgetKit

/// The JavaScript side of WidgetFile. See ../index.ts. Without widgets (another build, iOS 16 and older) every function
/// does nothing.
public final class OpenSlateWidgetFileModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OpenSlateWidgetFile")

    // Whether this build has widgets and can reach their file. The app asks once, and does nothing for widgets after a no.
    Function("available") { () -> Bool in
      Self.file != nil
    }

    // Away from the JavaScript thread, as write. Nil: no file, or iOS does not hand it out.
    AsyncFunction("read") { () -> String? in
      Self.file?.read()
    }

    // False: nothing was written.
    AsyncFunction("write") { (text: String) -> Bool in
      Self.file?.write(text) ?? false
    }

    // Not async: Erase all data must know the result. False: the file is still there. In a build that cannot reach the
    // file, false says that an earlier build may have left one.
    Function("clear") { () -> Bool in
      Self.file?.clear() ?? !WidgetFile.mayBeLeft()
    }

    Function("reload") { (kinds: [String]) in
      guard Self.file != nil else { return }
      for kind in kinds { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
    }
  }

  /// Swift looks it up at the first use and once: neither the Info.plist nor the group changes while the app runs. Not in
  /// definition(), which Expo calls while the app starts: the lookup asks another process of iOS. No function above runs
  /// on the main thread.
  private static let file: WidgetFile? = {
    guard #available(iOS 17.0, *) else { return nil }
    return WidgetFile.inAppGroup()
  }()
}
