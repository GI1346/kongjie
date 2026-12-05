/** Model options never use their display name as a selectable value. */
export function modelDisplayOption(id: string, displayNameOf: (id: string) => string) {
  const label = displayNameOf(id)
  return { value: id, label, title: label === id ? id : `${label}（${id}）` }
}

/** Each term can match either the visible label or the original ID. */
export function matchesChoiceQuery(query: string, ...text: string[]): boolean {
  const source = text.join(' ').toLowerCase()
  return query.toLowerCase().trim().split(/\s+/).every((term) => source.includes(term))
}
