// Copied from Infinitary (MIT, see ../../LICENSE):
// tests/helpers/deferred.ts at commit 205dcebba.
// Unchanged.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/** A promise whose completion the test controls, using the project's supported library. */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
