// Finds a picture for every card TCGdex has no scan of.
// Run by .github/workflows/pictures.yml:  bun tools/pictures.ts <cards-database folder> <pokemon-tcg-data folder> <output folder>
// Result: id -> "p/set/number" (pokemontcg.io), "s/id" (Scrydex) or "t/product" (TCGplayer), best first, split by |
import { Glob } from 'bun'
import { resolve, basename } from 'node:path'
import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'

const [db, alt, out] = process.argv.slice(2)
const have = process.env.PICS_FILE ? JSON.parse(readFileSync(process.env.PICS_FILE, 'utf8')) : await (await fetch('https://assets.tcgdex.net/datas.json')).json()
const num = (s: string) => decodeURIComponent(s).toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1')
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/δ|delta species/g, '').replace(/☆|★/g, 'star').replace(/[^a-z0-9]/g, '')

// every card the second source knows, by set
const other = new Map<string, Map<string, { name: string, ref: string }>>()
for (const f of readdirSync(`${alt}/cards/en`)) {
  const m = new Map()
  for (const c of JSON.parse(readFileSync(`${alt}/cards/en/${f}`, 'utf8'))) {
    const small = c.images?.small ?? '', a = small.match(/^https:\/\/images\.pokemontcg\.io\/([^/]+\/[^/]+)\.png$/), b = small.match(/^https:\/\/images\.scrydex\.com\/pokemon\/([^/]+)\/small$/)
    if (a || b) m.set(num(c.number), { name: plain(c.name), ref: a ? 'p/' + a[1] : 's/' + b![1] })
  }
  other.set(f.replace('.json', ''), m)
}

const sets = new Map<string, any[]>()
for await (const file of new Glob('data/*/*/*.ts').scan(db)) {
  let c: any; try { c = (await import(resolve(db, file))).default } catch { continue }
  if (!c?.set?.id || !c.name?.en) continue
  const localId = basename(file, '.ts'), s = c.set
  const product = c.thirdParty?.tcgplayer ?? (Array.isArray(c.variants) ? c.variants : []).find((v: any) => v.thirdParty?.tcgplayer && v.size !== 'jumbo')?.thirdParty.tcgplayer
  const row = { id: `${s.id}-${localId}`, localId, name: plain(c.name.en), set: s.name?.en, product, scan: !!have.en?.[s.serie?.id]?.[s.id]?.[localId] }
  ;(sets.get(s.id) ?? sets.set(s.id, []).get(s.id)!).push(row)
}

const pics: Record<string, string> = {}, report: Record<string, string> = {}
for (const [id, cards] of sets) {
  const gaps = cards.filter(c => !c.scan)
  if (!gaps.length) continue
  // the matching set is the one where most numbers carry the same names
  let best: any, score = 0
  for (const m of other.values()) { const n = cards.filter(c => m.get(num(c.localId))?.name === c.name).length; if (n > score) { score = n; best = m } }
  if (score < cards.length * .5) best = undefined
  let found = 0
  for (const c of gaps) {
    const hit = best?.get(num(c.localId)), refs = [hit && hit.name === c.name && hit.ref, c.product && 't/' + c.product].filter(Boolean)
    if (refs.length) { pics[c.id] = refs.join('|'); found++ }
  }
  report[id] = `${cards[0].set}: ${found} of ${gaps.length}`
}
mkdirSync(out, { recursive: true })
writeFileSync(`${out}/pictures.json`, JSON.stringify({ updated: new Date().toISOString(), pics, report }))
console.log(Object.keys(pics).length, 'pictures found'); console.log(Object.values(report).join('\n'))
