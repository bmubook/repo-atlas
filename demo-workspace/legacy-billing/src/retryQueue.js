/**
 * Exponential backoff retry queue with jitter for outbound webhook delivery.
 */
export async function withExponentialRetry(fn, { maxAttempts = 5, baseDelayMs = 250 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) break;
      const jitter = Math.floor(Math.random() * 100);
      const delay = baseDelayMs * 2 ** (attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
