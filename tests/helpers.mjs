/** Small shared helpers for the test files. */

/** Collect one async iterable into an array. */
export async function drain(stream) {
  const collected = [];
  for await (const chunk of stream) collected.push(chunk);
  return collected;
}

/** Turn a list of chunks into an async iterable, like an adapter stream. */
export async function* chunks(list) {
  for (const chunk of list) yield chunk;
}

/** Yield once so pending microtasks (an async dispatch chain) can run. */
export function tick() {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}
