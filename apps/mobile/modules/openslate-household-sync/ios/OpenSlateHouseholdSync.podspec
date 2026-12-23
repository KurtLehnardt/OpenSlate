Pod::Spec.new do |s|
  s.name           = 'OpenSlateHouseholdSync'
  s.version        = '1.0.0'
  s.summary        = 'Household sync for OpenSlate through the user\'s own iCloud (CloudKit)'
  s.description    = 'Reads and writes the household zone in the private or shared CloudKit database of the signed-in Apple ID, shares it with the people the owner invites (never publicly), and holds a tapped share invitation until the person confirms. Uses CloudKit only: no server, no public database, no push.'
  s.license        = { :type => 'MIT' }
  s.author         = 'OpenSlate'
  s.homepage       = 'https://github.com/KurtLehnardt/OpenSlate'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/KurtLehnardt/OpenSlate.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # System frameworks only; no third-party pod. UIKit presents Apple's sharing sheet, CoreImage draws the invitation QR code.
  s.frameworks = 'CloudKit', 'CoreImage', 'UIKit'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
