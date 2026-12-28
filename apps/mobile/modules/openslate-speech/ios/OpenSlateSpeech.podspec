Pod::Spec.new do |s|
  s.name           = 'OpenSlateSpeech'
  s.version        = '1.0.0'
  s.summary        = 'On-device speech recognition for OpenSlate (Apple Speech)'
  s.description    = 'Turns speech into text with SFSpeechRecognizer. Runs on the device only (requiresOnDeviceRecognition); audio is never stored or sent.'
  s.license        = { :type => 'MIT' }
  s.author         = 'OpenSlate'
  s.homepage       = 'https://github.com/KurtLehnardt/OpenSlate'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/KurtLehnardt/OpenSlate.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'AVFAudio', 'AVFoundation', 'Speech', 'UIKit'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
