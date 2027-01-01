import SwiftUI
import WidgetKit

/// The widgets of OpenSlate (docs/specs/widgets.md). ../app.plugin.js compiles the files of this folder into a target of
/// their own, only in a build with OPENSLATE_WIDGETS=1. They read one file, and have no network code.
@main
struct OpenSlateWidgetsBundle: WidgetBundle {
  var body: some Widget {
    NextEventWidget()
    TodayWidget()
    ChoresWidget()
  }
}
