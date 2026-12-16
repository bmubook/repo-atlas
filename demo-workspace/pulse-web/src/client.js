// Cross-repo mismatch: calls /api/v2/metrics, while pulse-api exposes /api/v1/metrics
export async function fetchTenantMetrics(apiBaseUrl, token) {
  const res = await fetch(`${apiBaseUrl}/api/v2/metrics`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!res.ok) {
    throw new Error(`Pulse API error: ${res.status}`);
  }
  return res.json();
}
