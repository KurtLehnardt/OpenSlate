Pod::Spec.new do |s|
  # Not OpenSlateWidgets: that is the name of the extension, and two products with one name would be ambiguous.
  s.name           = 'OpenSlateWidgetFile'
  s.version        = '1.0.0'
  s.summary        = 'Writes the file that the Home Screen widgets of OpenSlate read'
  s.description    = 'Writes and deletes one file in the App Group of the app and its widgets. Nothing is sent or logged.'
  s.license        = { :type => 'MIT' }
  s.author         = 'OpenSlate'
  s.homepage       = 'https://github.com/KurtLehnardt/OpenSlate'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/KurtLehnardt/OpenSlate.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  # The widgets are not here: they are a target of their own (../target, ../app.plugin.js).
  # Only Swift: lib/no-cloud-code.test.ts reads the Swift files, so nothing else may be compiled.
  s.source_files = "**/*.swift"
end
