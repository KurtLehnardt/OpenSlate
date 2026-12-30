Pod::Spec.new do |s|
  s.name           = 'OpenSlateCommands'
  s.version        = '1.0.0'
  s.summary        = 'Hands a command from an App Intent to the JavaScript of OpenSlate'
  s.description    = 'Passes a command to JavaScript and waits for the answer, with a time limit. Nothing is sent, stored or logged.'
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

  # The intents are not here: iOS reads them from the main app target only (../app.plugin.js).
  s.source_files = "**/*.{h,m,swift}"
end
