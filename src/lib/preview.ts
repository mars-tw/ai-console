// Renderer hints only. The server is authoritative for all preview restrictions.
export function isPreview() {
  return typeof window !== 'undefined' && window.location?.port === '5187'
}
