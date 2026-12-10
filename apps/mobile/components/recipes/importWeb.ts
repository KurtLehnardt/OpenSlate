/**
 * The real platform pieces for importing a recipe from a web page: expo's
 * streaming fetch and the app version for the User-Agent. The rules (address
 * policy, redirects, limits, errors) are pure and live in lib/recipe-import/.
 */
import { fetch as expoFetch } from 'expo/fetch'
import { getAppVersionInfo } from '../../lib/app-info'
import { importRecipeFromUrl, type ImportFromUrlResult, type PageFetch } from '../../lib/recipe-import/fetch-page'
import { buildUserAgent } from '../../lib/recipe-import/user-agent'

const pageFetch: PageFetch = (url, init) => expoFetch(url, init) as unknown as ReturnType<PageFetch>

/** Fetches the address the user typed and reads a recipe from it. Never throws. */
export async function importRecipeFromLink(url: string, signal?: AbortSignal): Promise<ImportFromUrlResult> {
  return importRecipeFromUrl(url, {
    fetchImpl: pageFetch,
    userAgent: buildUserAgent(getAppVersionInfo().version),
    signal,
  })
}
