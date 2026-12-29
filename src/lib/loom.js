// Loom links pasted into feedback play right in the app (Update 240).
const LOOM = /(?:https?:\/\/)?(?:www\.)?loom\.com\/(?:share|embed)\/([a-zA-Z0-9]+)[^\s]*/g

export const loomIds = text => [...new Set([...String(text || '').matchAll(LOOM)].map(m => m[1]))]
export const withoutLoom = text => String(text || '').replace(LOOM, '').trim()
export function loomEmbed(url) {
  const id = loomIds(url)[0]
  return id ? `https://www.loom.com/embed/${id}` : null
}
