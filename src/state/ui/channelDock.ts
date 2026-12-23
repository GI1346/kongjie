import {
  CHANNEL_DOCK_SITES,
  type ChannelDockSite,
} from '../../platform/channelWebviewBridge'
import { closeGlobalSettings } from './globalSettings'

export const CHANNEL_DOCK_WIDTH_MIN = 360
export const CHANNEL_DOCK_WIDTH_DEFAULT = 460

export interface ChannelDockAccountSlot {
  id: string
  profileId: string
  label: string
  isDefault: boolean
}

export const CHANNEL_DOCK_PROFILE_SLOTS = [
  { id: 'default', label: '账号 1' },
  { id: 'slot-2', label: '账号 2' },
  { id: 'slot-3', label: '账号 3' },
] as const

const WIDTH_STORAGE_KEY = 'kongjie.channelDock.width'
const SITE_STORAGE_KEY = 'kongjie.channelDock.site'
const PROFILES_STORAGE_KEY = 'kongjie.channelDock.profiles'

const ALL_SITE_IDS: readonly ChannelDockSite[] = CHANNEL_DOCK_SITES.map((s) => s.id)
const VALID_SITES = new Set<string>(ALL_SITE_IDS)

export interface ChannelDockState {
  open: boolean
  activeSite: ChannelDockSite
  enabledSites: readonly ChannelDockSite[]
  accountsBySite: Record<ChannelDockSite, readonly ChannelDockAccountSlot[]>
  profileBySite: Record<ChannelDockSite, string>
  width: number
  /** 最近一次从画布发图到右侧网页的上游节点（供下载回传自动连线） */
  sourceProjectId: string | null
  sourceNodeIds: readonly string[]
}

function defaultProfiles(): Record<ChannelDockSite, string> {
  return {
    gemini: 'default',
    flow: 'default',
    doubao: 'default',
    jimeng: 'default',
    muse: 'default',
    chatgpt: 'default',
  }
}

function defaultAccountsBySite(): Record<ChannelDockSite, readonly ChannelDockAccountSlot[]> {
  const mk = (site: ChannelDockSite): readonly ChannelDockAccountSlot[] => [
    { id: `${site}-default`, profileId: 'default', label: '账号 1', isDefault: true },
  ]
  return {
    gemini: mk('gemini'),
    flow: mk('flow'),
    doubao: mk('doubao'),
    jimeng: mk('jimeng'),
    muse: mk('muse'),
    chatgpt: mk('chatgpt'),
  }
}

export function isChannelDockSite(value: unknown): value is ChannelDockSite {
  return typeof value === 'string' && VALID_SITES.has(value)
}

export function clampChannelDockWidth(width: number, maxAvailable?: number): number {
  const finite = Number.isFinite(width) ? width : CHANNEL_DOCK_WIDTH_DEFAULT
  const upper =
    typeof maxAvailable === 'number' && Number.isFinite(maxAvailable)
      ? Math.max(1, Math.floor(maxAvailable))
      : Number.MAX_SAFE_INTEGER
  return Math.min(upper, Math.max(CHANNEL_DOCK_WIDTH_MIN, Math.round(finite)))
}

function readStoredWidth(): number {
  if (typeof localStorage === 'undefined') return CHANNEL_DOCK_WIDTH_DEFAULT
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY)
    if (!raw) return CHANNEL_DOCK_WIDTH_DEFAULT
    return clampChannelDockWidth(Number(raw))
  } catch {
    return CHANNEL_DOCK_WIDTH_DEFAULT
  }
}

function readStoredSite(): ChannelDockSite {
  if (typeof localStorage === 'undefined') return 'gemini'
  try {
    const raw = localStorage.getItem(SITE_STORAGE_KEY)
    return isChannelDockSite(raw) ? raw : 'gemini'
  } catch {
    return 'gemini'
  }
}

function readStoredProfiles(): Record<ChannelDockSite, string> {
  const base = defaultProfiles()
  if (typeof localStorage === 'undefined') return base
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const site of CHANNEL_DOCK_SITES) {
      const value = parsed[site.id]
      if (typeof value === 'string' && value.trim()) {
        base[site.id] = value.trim()
      }
    }
    return base
  } catch {
    return base
  }
}

function persistWidth(width: number): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(width))
  } catch {
    // ignore
  }
}

function persistSite(site: ChannelDockSite): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(SITE_STORAGE_KEY, site)
  } catch {
    // ignore
  }
}

function persistProfiles(profiles: Record<ChannelDockSite, string>): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles))
  } catch {
    // ignore
  }
}

let state: ChannelDockState = {
  open: false,
  activeSite: readStoredSite(),
  enabledSites: ALL_SITE_IDS,
  accountsBySite: defaultAccountsBySite(),
  profileBySite: readStoredProfiles(),
  width: readStoredWidth(),
  sourceProjectId: null,
  sourceNodeIds: [],
}

const listeners = new Set<() => void>()

function notify(): void {
  for (const fn of listeners) fn()
}

export function getChannelDockState(): ChannelDockState {
  return state
}

export function subscribeChannelDock(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 将「全局设置 → 网页渠道」的站点启用开关与账号槽位同步到右侧 ChannelWebviewDock，
 * 确保两边共用唯一事实源。
 */
export function syncChannelDockConfig(params: {
  enabledSites: readonly ChannelDockSite[]
  accountsBySite: Record<ChannelDockSite, readonly ChannelDockAccountSlot[]>
}): void {
  const nextEnabled = params.enabledSites.filter((s) => isChannelDockSite(s))
  let nextActive = state.activeSite
  if (nextEnabled.length > 0 && !nextEnabled.includes(nextActive)) {
    nextActive = nextEnabled[0]!
    persistSite(nextActive)
  }

  let profilesChanged = false
  const nextProfiles: Record<ChannelDockSite, string> = { ...state.profileBySite }
  for (const site of ALL_SITE_IDS) {
    const slots = params.accountsBySite[site] ?? []
    const current = nextProfiles[site]
    if (slots.length > 0 && !slots.some((slot) => slot.profileId === current)) {
      const preferred = slots.find((slot) => slot.isDefault) ?? slots[0]!
      nextProfiles[site] = preferred.profileId
      profilesChanged = true
    } else if (slots.length === 0 && current !== 'default') {
      nextProfiles[site] = 'default'
      profilesChanged = true
    }
  }
  if (profilesChanged) persistProfiles(nextProfiles)

  state = {
    ...state,
    activeSite: nextActive,
    enabledSites: nextEnabled,
    accountsBySite: params.accountsBySite,
    profileBySite: profilesChanged ? nextProfiles : state.profileBySite,
  }
  notify()
}

export function openChannelDock(site?: ChannelDockSite, profileId?: string): void {
  closeGlobalSettings()
  const preferredSite =
    site && isChannelDockSite(site)
      ? site
      : state.enabledSites.includes(state.activeSite)
        ? state.activeSite
        : (state.enabledSites[0] ?? state.activeSite)
  let nextProfiles = state.profileBySite
  if (profileId && profileId.trim() && state.profileBySite[preferredSite] !== profileId.trim()) {
    nextProfiles = { ...state.profileBySite, [preferredSite]: profileId.trim() }
    persistProfiles(nextProfiles)
  }
  if (preferredSite !== state.activeSite) {
    persistSite(preferredSite)
  }
  if (state.open && preferredSite === state.activeSite && nextProfiles === state.profileBySite) {
    return
  }
  state = {
    ...state,
    open: true,
    activeSite: preferredSite,
    profileBySite: nextProfiles,
  }
  notify()
}

export function closeChannelDock(): void {
  if (!state.open) return
  state = { ...state, open: false }
  notify()
}

export function toggleChannelDock(): void {
  if (state.open) closeChannelDock()
  else openChannelDock()
}

export function setChannelDockSite(site: ChannelDockSite): void {
  if (!isChannelDockSite(site) || state.activeSite === site) return
  persistSite(site)
  state = { ...state, activeSite: site }
  notify()
}

export function setChannelDockProfile(site: ChannelDockSite, profileId: string): void {
  const clean = profileId.trim() || 'default'
  if (!isChannelDockSite(site) || state.profileBySite[site] === clean) return
  const nextProfiles = { ...state.profileBySite, [site]: clean }
  persistProfiles(nextProfiles)
  state = { ...state, profileBySite: nextProfiles }
  notify()
}

export function setChannelDockWidth(width: number, persist = true, maxAvailable?: number): void {
  const clamped = clampChannelDockWidth(width, maxAvailable)
  if (persist) persistWidth(clamped)
  if (state.width === clamped) return
  state = { ...state, width: clamped }
  notify()
}

export function resetChannelDockWidth(maxAvailable?: number): void {
  setChannelDockWidth(CHANNEL_DOCK_WIDTH_DEFAULT, true, maxAvailable)
}

export const resetWidth = resetChannelDockWidth

export function rememberChannelDockSources(projectId: string, nodeIds: readonly string[]): void {
  const unique = [...new Set(nodeIds.filter(Boolean))]
  state = {
    ...state,
    sourceProjectId: unique.length > 0 ? projectId : null,
    sourceNodeIds: unique,
  }
  notify()
}

export function clearChannelDockSources(): void {
  if (state.sourceProjectId === null && state.sourceNodeIds.length === 0) return
  state = { ...state, sourceProjectId: null, sourceNodeIds: [] }
  notify()
}

export function resetChannelDockForTest(): void {
  state = {
    open: false,
    activeSite: 'gemini',
    enabledSites: ALL_SITE_IDS,
    accountsBySite: defaultAccountsBySite(),
    profileBySite: defaultProfiles(),
    width: CHANNEL_DOCK_WIDTH_DEFAULT,
    sourceProjectId: null,
    sourceNodeIds: [],
  }
  notify()
}
