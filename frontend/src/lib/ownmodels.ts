/** The addresses of our own model files, by block. They are made in Blender, see
 *  frontend/blender. Only a page can load this: Vite fills in the list. */
const files = import.meta.glob<string>('./models/*.glb', { eager: true, query: '?url&no-inline', import: 'default' })

export const ownModels = Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice('./models/'.length, -'.glb'.length), url]))
