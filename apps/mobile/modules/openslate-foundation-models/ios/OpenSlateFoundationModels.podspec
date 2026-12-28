Pod::Spec.new do |s|
  s.name           = 'OpenSlateFoundationModels'
  s.version        = '1.0.0'
  s.summary        = "Recipes from Apple's on-device model for OpenSlate (Foundation Models)"
  s.description    = 'Asks the system language model of the device for a recipe. Runs on the device only; nothing is sent, stored or logged.'
  s.license        = { :type => 'MIT' }
  s.author         = 'OpenSlate'
  s.homepage       = 'https://github.com/KurtLehnardt/OpenSlate'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/KurtLehnardt/OpenSlate.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # Weak: the framework exists from iOS 26 on, and the app also starts on iPadOS 17.
  s.weak_frameworks = 'FoundationModels'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
