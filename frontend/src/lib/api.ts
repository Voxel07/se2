import type { ModelFiles } from './quality.ts'
import type { AdminPlan, BlueprintChanges, BlueprintResult, BlueprintView, ChangeRequest, Entry, FirstPart, Me, Plan, PlanData, PlanSummary, SyncStatus, TrafficStats } from './types.ts'

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function call<T>(method: string, path: string, body?: unknown, file = false): Promise<T> {
  const form = body instanceof FormData
  const text = body === undefined || form ? undefined : JSON.stringify(body)
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: text !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: form ? body : text,
      // Lets a save finish after the page is closed. Browsers allow that up to 64 KB.
      keepalive: method === 'PUT' && text !== undefined && text.length < 20_000,
    })
  } catch {
    throw new ApiError('The planner server cannot be reached.', 0)
  }
  if (file && res.ok) return (await res.blob()) as T
  const out = await res.json().catch(() => undefined)
  if (!res.ok) throw new ApiError(out?.error ?? `The server answered with an error (${res.status}).`, res.status)
  return out as T
}

type EntryBody = Pick<Entry, 'kind' | 'name' | 'category' | 'data'>
export interface OpenedPlan extends Plan {
  /** False when another browser made it. Then it can only be viewed and copied. */
  mine: boolean
  /** It is this browser's, or it is shared among those who are signed in and someone is here. */
  editable: boolean
}

const id = encodeURIComponent
/** The server refuses larger files, but only after they were sent. */
function upload(file: File, mostMB = 64) {
  if (file.size > mostMB << 20) throw new ApiError(`This file is too large. The planner takes blueprints of up to ${mostMB} MB.`, 413)
  const form = new FormData()
  form.append('file', file, file.name)
  return form
}

export const api = {
  /** The browser keeps the answer and downloads it again only if it changed. */
  catalog: () => call<Entry[]>('GET', '/catalog'),
  addEntry: (e: EntryBody) => call<Entry>('POST', '/catalog', e),
  saveEntry: (slug: string, e: EntryBody) => call<Entry>('PUT', `/catalog/${id(slug)}`, e),
  /** Answers with the wiki's entry, or null if the wiki has none. */
  resetEntry: (slug: string) => call<Entry | null>('DELETE', `/catalog/${id(slug)}`),
  setFirst: (slug: string, f: FirstPart) => call('PUT', `/catalog/${id(slug)}/first`, f),
  clearFirst: (slug: string) => call('DELETE', `/catalog/${id(slug)}/first`),
  /** This browser's own requests, the latest first. */
  requests: () => call<ChangeRequest[]>('GET', '/requests'),
  /** Asks for a change of an entry, or for a new one if there is no slug. */
  request: (e: EntryBody & { slug: string; note: string }) => call<ChangeRequest>('POST', '/requests', e),
  openRequests: () => call<{ requests: ChangeRequest[]; total: number }>('GET', '/admin/requests'),
  acceptRequest: (rid: string) => call<Entry>('POST', `/admin/requests/${id(rid)}/accept`),
  declineRequest: (rid: string) => call('POST', `/admin/requests/${id(rid)}/decline`),
  me: () => call<Me>('GET', '/me'),
  logout: () => call('POST', '/auth/logout'),
  traffic: (range: string) => call<TrafficStats>('GET', `/admin/traffic?range=${range}`),
  allPlans: (q: { search: string; sort: string; desc: boolean; page: number }) =>
    call<{ plans: AdminPlan[]; total: number; pageSize: number }>('GET', `/admin/plans?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`),
  session: () => call<{ days: number; expiresAt: string; buildDays: number }>('GET', '/session'),
  syncStatus: () => call<SyncStatus>('GET', '/sync'),
  startSync: (full: boolean) => call<SyncStatus>('POST', '/sync', { full }),
  plans: () => call<PlanSummary[]>('GET', '/plans'),
  plan: (pid: string) => call<OpenedPlan>('GET', `/plans/${id(pid)}`),
  createPlan: (name: string, data: PlanData) => call<Plan>('POST', '/plans', { name, data }),
  /** Answers with null while there is no newer version than the one saved at that time. */
  newerPlan: (pid: string, since: string) => call<OpenedPlan | null>('GET', `/plans/${id(pid)}?${new URLSearchParams({ since })}`),
  /** With base, the updatedAt of the version that was changed, a newer one is not replaced: error 412. */
  savePlan: (pid: string, name: string, data: PlanData, base?: string) => call<Plan>('PUT', `/plans/${id(pid)}`, { name, data, base }),
  deletePlan: (pid: string) => call('DELETE', `/plans/${id(pid)}`),
  deletePlans: (ids: string[]) => call<{ deleted: number }>('POST', '/plans/delete', { ids }),
  /** For administrators: builds of any browser. */
  deleteAnyPlans: (ids: string[]) => call<{ deleted: number }>('POST', '/admin/plans/delete', { ids }),
  copyPlan: (pid: string) => call<Plan>('POST', `/plans/${id(pid)}/copy`),
  /** The ship that was saved with a build. */
  planBlueprint: async (pid: string) => new File([await call<Blob>('GET', `/plans/${id(pid)}/blueprint`, undefined, true)], 'blueprint'),
  savePlanBlueprint: async (pid: string, file: File) => call<Plan>('PUT', `/plans/${id(pid)}/blueprint`, upload(file, 8)),
  readBlueprint: async (file: File) => call<BlueprintResult>('POST', '/blueprints', upload(file)),
  /** Every block of a blueprint with its place, for the 3D view. */
  viewBlueprint: async (file: File) => call<BlueprintView>('POST', '/blueprints?blocks', upload(file)),
  /** The blocks that the editor can add. Those in later are only in a newer version of the game, such as the Playtest. */
  placeable: () => call<{ names: string[]; later: string[] | null }>('GET', '/blueprints/blocks'),
  /** Writes a changed or new ship and answers with a zip archive for the game's folder. */
  editBlueprint(changes: BlueprintChanges & { name: string; pcu: number }, icon: Blob | null, opened?: { file: File; info?: File }) {
    const form = new FormData()
    form.append('changes', new Blob([JSON.stringify(changes)], { type: 'application/json' }))
    if (icon) form.append('icon', icon)
    if (opened) form.append('file', opened.file)
    if (opened?.info) form.append('info', opened.info)
    return call<Blob>('POST', '/blueprints/edit', form, true)
  },
  models: () => call<ModelFiles>('GET', '/models'),
}
