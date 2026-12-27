import type { LocaleCopy } from '../i18n/locales'
import type { PreviewSessionSummary } from './mockHost'

export function groupSessions(sessions: PreviewSessionSummary[], filter: string, copy: LocaleCopy) {
  const q = filter.trim().toLowerCase()
  const filteredSessions = q ? sessions.filter(
    s => s.title.toLowerCase().includes(q) || s.preview.toLowerCase().includes(q),
  ) : sessions
  const now = Date.now()
  const DAY7 = 7 * 86_400_000
  const DAY30 = 30 * 86_400_000
  const active = filteredSessions.filter((s) => !s.archived)
  const archived = filteredSessions
    .filter((s) => s.archived)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
  const pinned = active
    .filter((s) => s.pinned)
    .sort((a, b) => (b.pinnedAtMs ?? b.updatedAtMs) - (a.pinnedAtMs ?? a.updatedAtMs))
  const unpinned = active.filter((s) => !s.pinned).sort((a, b) => b.updatedAtMs - a.updatedAtMs)
  const recent7 = unpinned.filter((s) => now - s.updatedAtMs <= DAY7)
  const recent30 = unpinned.filter((s) => now - s.updatedAtMs > DAY7 && now - s.updatedAtMs <= DAY30)
  const older = unpinned.filter((s) => now - s.updatedAtMs > DAY30)
  const groups: { id: string; title: string; items: typeof filteredSessions }[] = []
  if (pinned.length > 0) groups.push({ id: 'pinned', title: copy.sessionGroupPinned, items: pinned })
  if (recent7.length > 0) groups.push({ id: '7d', title: copy.sessionGroup7d, items: recent7 })
  if (recent30.length > 0) groups.push({ id: '30d', title: copy.sessionGroup30d, items: recent30 })
  if (older.length > 0) groups.push({ id: 'older', title: copy.sessionGroupOlder, items: older })
  return { groups, archived }
}
