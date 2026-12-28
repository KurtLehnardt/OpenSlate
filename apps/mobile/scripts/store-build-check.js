/**
 * Stops a production build for iOS early when a setting of the store build is
 * missing or wrong. The owner decided on 28 December 2026 (issue #258) that the store build
 * has Household sharing and Sign in with Kroger. Without this check such a build
 * would still succeed, and only lack the feature that the listing describes:
 *   - OPENSLATE_ICLOUD_SYNC comes from the production profile in eas.json;
 *   - the two Kroger settings come from the production environment on EAS. They are
 *     never written into this repository (Kroger's terms, section 4b);
 *   - EXPO_PUBLIC_OPENSLATE_AI is "off" in the production profile, because the first
 *     version is submitted without AI (lib/ai/build.ts). A later version that has AI
 *     removes this rule and the setting together (SUBMIT.md, "When AI is switched on").
 *
 * It runs twice on the EAS builder: first as the npm hook eas-build-pre-install
 * (package.json), before anything is installed, and again in app.config.ts. Every
 * other profile, Android, CI and local builds pass, because it acts only when EAS says
 * that this is its production build for iOS. It does not act on the computer that runs
 * `eas build`: eas-cli reads the app config there once before it has loaded the EAS
 * environment, so a missing value would mean nothing.
 *
 * To check the EAS environment before a build is started:
 *   npx eas-cli@latest env:exec production "OPENSLATE_ICLOUD_SYNC=1 EXPO_PUBLIC_OPENSLATE_AI=off node scripts/store-build-check.js --now"
 *
 * It names settings and never prints a value. Plain JavaScript without a dependency,
 * because the hook runs before the install.
 */

/** True on the EAS builder for the production profile, iOS. */
function isStoreBuild(env) {
  return env.EAS_BUILD === 'true' && env.EAS_BUILD_PROFILE === 'production' && env.EAS_BUILD_PLATFORM !== 'android'
}

/**
 * The same rules as parseProjectApp in lib/grocery/kroger/broker.ts, which turns Sign in
 * with Kroger off without a word when a value is malformed (lib/store-build.test.ts
 * holds the two together).
 */
function isKrogerClientId(value) {
  return /^[\x21-\x7e]{1,200}$/.test(value) && !value.includes(':')
}

function isTokenServerOrigin(value) {
  if (!/^https:\/\/[^/?#@\s]+\/?$/.test(value)) return false
  try {
    const host = new URL(value).hostname.replace(/\.+$/, '')
    return host !== '' && !/(^|\.)kroger\.com$/i.test(host)
  } catch {
    return false
  }
}

/** What is wrong with the settings of a store build, one plain sentence each. Empty: nothing. */
function storeBuildProblems(env) {
  const problems = []
  if (env.OPENSLATE_ICLOUD_SYNC !== '1') {
    problems.push('OPENSLATE_ICLOUD_SYNC is not 1, so Household sharing would be missing. Set it in the production profile of apps/mobile/eas.json.')
  }
  if (env.EXPO_PUBLIC_OPENSLATE_AI !== 'off') {
    problems.push('EXPO_PUBLIC_OPENSLATE_AI is not "off", so AI with your own key would be in Labs, which the store texts do not cover. Set it in the production profile of apps/mobile/eas.json.')
  }
  const clientId = (env.EXPO_PUBLIC_KROGER_CLIENT_ID || '').trim()
  if (!clientId) {
    problems.push('EXPO_PUBLIC_KROGER_CLIENT_ID is missing, so Sign in with Kroger would be missing. Add it to the production environment on EAS.')
  } else if (!isKrogerClientId(clientId)) {
    problems.push('EXPO_PUBLIC_KROGER_CLIENT_ID is not a usable client id. Correct it in the production environment on EAS.')
  }
  const origin = (env.EXPO_PUBLIC_KROGER_BROKER_URL || '').trim()
  if (!origin) {
    problems.push('EXPO_PUBLIC_KROGER_BROKER_URL is missing, so Sign in with Kroger would be missing. Add it to the production environment on EAS.')
  } else if (!isTokenServerOrigin(origin)) {
    problems.push('EXPO_PUBLIC_KROGER_BROKER_URL must be an https address without a path. Correct it in the production environment on EAS.')
  }
  return problems
}

function message(problems) {
  return ['This store build is not complete, so it was stopped:', ...problems.map((p) => `  - ${p}`), 'See apps/mobile/SUBMIT.md, "The build".'].join('\n')
}

/** Throws in a store build with a missing setting; does nothing in any other build. */
function assertStoreBuild(env) {
  if (!isStoreBuild(env)) return
  const problems = storeBuildProblems(env)
  if (problems.length > 0) throw new Error(message(problems))
}

module.exports = { isStoreBuild, storeBuildProblems, assertStoreBuild }

if (require.main === module) {
  if (process.argv.includes('--now') || isStoreBuild(process.env)) {
    const problems = storeBuildProblems(process.env)
    if (problems.length > 0) {
      console.error(message(problems))
      process.exit(1)
    }
    console.log('The store build has Household sharing and Sign in with Kroger, and no AI.')
  }
}
