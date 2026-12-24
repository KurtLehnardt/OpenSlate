/**
 * vitest's jsdom environment, evaluated in Vite's server (ssr) module graph
 * instead of the client one. The client transform refuses Node built-ins
 * ("Cannot bundle Node.js built-in node:sqlite"), which is why the component
 * tests elsewhere fake the database. Here the DOM and node:sqlite coexist, so
 * a journey can render the app over the real repositories.
 */
import { builtinEnvironments, type Environment } from 'vitest/runtime'

const jsdomSsr: Environment = {
  ...builtinEnvironments.jsdom,
  name: 'jsdom-ssr',
  viteEnvironment: 'ssr',
}

export default jsdomSsr
