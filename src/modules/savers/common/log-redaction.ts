/**
 * Savers URLs that carry secrets in the query (the gift / nominee link token on `GET /api/savers/invites/resolve`).
 * The app-wide request log in main.ts writes `req.url`; this keeps the path and hides those values. Other URLs are
 * returned unchanged, so existing log lines stay exactly as they were.
 */
const SECRET_QUERY_PARAMS = ['token'];

export function redactSaversUrl(url: string): string {
  if (!url.startsWith('/api/savers/') || !url.includes('?')) return url;
  const [path, query] = url.split('?', 2);
  const parts = query.split('&').map((pair) => {
    const name = decodeSafe(pair.split('=', 1)[0]);
    return SECRET_QUERY_PARAMS.includes(name) ? `${pair.split('=', 1)[0]}=[redacted]` : pair;
  });
  return `${path}?${parts.join('&')}`;
}

function decodeSafe(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}
