/**
 * Placeholder for a repository that has not been implemented yet: any method
 * call rejects with a message naming the repository and method. Delete the
 * import from a repo file once its real implementation replaces the stub.
 */
export function notImplemented<T extends object>(repo: string): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      if (typeof prop !== 'string' || prop === 'then') return undefined
      return () => Promise.reject(new Error(`repos.${repo}.${prop} is not implemented yet`))
    },
  })
}
