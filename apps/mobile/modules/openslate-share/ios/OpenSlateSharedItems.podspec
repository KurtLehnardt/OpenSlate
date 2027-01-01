Pod::Spec.new do |s|
  # Not OpenSlateShare: that is the name of the extension, and two products with one name would be ambiguous.
  s.name           = 'OpenSlateSharedItems'
  s.version        = '1.0.0'
  s.summary        = 'Takes over what was shared to OpenSlate'
  s.description    = 'Reads and deletes the items that the Share extension of OpenSlate leaves in the App Group. Nothing is sent or logged.'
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

  # The extension is not here: it is a target of its own (../target, ../app.plugin.js), which compiles SharedItems.swift too.
  # Only Swift: lib/no-cloud-code.test.ts reads the Swift files, so nothing else may be compiled.
  s.source_files = "**/*.swift"
end
