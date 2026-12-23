// How detailed the models of the 3D view are.
const KEY = 'se2planner.models'
/** The game's levels of detail, and what the page calls them. */
const LEVELS = [['0', 'Full detail'], ['1', 'High'], ['2', 'Medium'], ['3', 'Low']]
/** Level 1 is hard to tell from full detail and a third of the size. */
const FIRST = ['1', '2', '3', '0']

/** Without the game's models: only our own and those that somebody put into the folder. */
export const OWN = 'own'

/** Model files by folder and block, with a mark that changes with the file. The files
 *  that are in no level's folder have an empty name. */
export type ModelFiles = Record<string, Record<string, string>>

/** What there is to choose from, the most detail first. Nothing without the game's models. */
export function qualities(files: ModelFiles) {
  const levels = LEVELS.filter(([id]) => files[id]).map(([id, name]) => ({ id, name }))
  return levels.length ? [...levels, { id: OWN, name: 'Our own' }] : []
}

/** The last choice in this browser, if it is still there. */
export function storedQuality(files: ModelFiles) {
  const ids = qualities(files).map((q) => q.id)
  try {
    const last = localStorage.getItem(KEY)
    if (last && ids.includes(last)) return last
  } catch { /* Storage is switched off. */ }
  return FIRST.find((id) => ids.includes(id)) ?? OWN
}
export function storeQuality(id: string) {
  try {
    localStorage.setItem(KEY, id)
  } catch { /* Then it lasts until the page is closed. */ }
}

/** Models for what is far away. Level 3 would show: many of its blocks lose their colours. */
export const farAway = (files: ModelFiles, id: string) => (id < '2' ? addresses({ 2: files['2'] ?? {} }, '2') : {})

/** Where the models of a quality are, by block. A file that somebody put into the folder
 *  counts at every quality. */
export function addresses(files: ModelFiles, id: string): Record<string, string> {
  const of = (folder: string) => Object.entries(files[folder] ?? {}).map(([name, mark]) =>
    [name, `/models/${folder && `${folder}/`}${encodeURIComponent(name)}.glb?v=${encodeURIComponent(mark)}`])
  return Object.fromEntries([...(id === OWN ? [] : of(id)), ...of('')])
}
