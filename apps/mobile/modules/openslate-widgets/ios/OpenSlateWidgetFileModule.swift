import ExpoModulesCore
import WidgetKit

/// The JavaScript side of WidgetFile. See ../index.ts. Without widgets (another build, iOS 16 and older) every function
/// does nothing.
public final class OpenSlateWidgetFileModule: Module {
  public func definition() -> ModuleDefinition {
    // Looked up once: neither the Info.plist nor the group changes while the app runs.
    let file = Self.widgetFile()

    Name("OpenSlateWidgetFile")

    // Away from the JavaScript thread. False: nothing was written.
    AsyncFunction("write") { (text: String) -> Bool in
      file?.write(text) ?? false
    }

    // Not async: Erase all data deletes its files one after the other and must know the result. False: the file is still there.
    Function("clear") { () -> Bool in
      file?.clear() ?? true
    }

    Function("reload") { (kinds: [String]) in
      guard file != nil else { return }
      for kind in kinds { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
    }
  }

  private static func widgetFile() -> WidgetFile? {
    guard #available(iOS 17.0, *) else { return nil }
    return WidgetFile.inAppGroup()
  }
}
