/** For what iOS is asked: a promise that may never end must not keep a person waiting. */
export function within<T>(ms: number, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No answer in time')), ms)
    promise.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
