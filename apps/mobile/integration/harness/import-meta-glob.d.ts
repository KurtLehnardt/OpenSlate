// Vite's import.meta.glob, used by integration/harness/router.tsx to build the route table from app/.
// Declared here rather than through vite/client, which would add Vite's asset and env types to the whole app.
interface ImportMeta {
  glob<T = unknown>(pattern: string | string[], options?: { eager?: false; import?: string }): Record<string, () => Promise<T>>
}
