// Builds prices.json (every card) and top.json (ranked lists) for the app.
// Run by .github/workflows/prices.yml:  bun tools/prices.ts <cards-database folder> <output folder>
// Card list: TCGdex. Prices: TCGplayer, through tcgcsv.com, which asks for one sync a day and a named User-Agent.
import { Glob } from 'bun'
import { resolve, basename } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'

const [db, out] = process.argv.slice(2)
const UA = { headers: { 'User-Agent': 'FullArtCardViewer/1.0.0' } }
const BASE = process.env.PRICES_BASE || 'https://tcgcsv.com/tcgplayer/3'
const PICS = process.env.PICS_BASE || 'https://assets.tcgdex.net/datas.json'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function json(url: string, tries = 3): Promise<any> {
  for (let i = 1; ; i++) {
    try { const r = await fetch(url, UA); if (!r.ok) throw Error(`${r.status} ${url}`); return await r.json() }
    catch (e) { if (i >= tries) throw e; await sleep(3000 * i) }
  }
}

// 1. prices for every product, by printing
type Row = { t: string, p: number }
const products = new Map<number, Row[]>()
const groups = (await json(`${BASE}/groups`)).results
let failed = 0
for (const g of groups) {
  try {
    for (const r of (await json(`${BASE}/${g.groupId}/prices`)).results) {
      // a few listings have no sales; a lone asking price isn't a market price, so they are only used as a fallback per card
      const p = r.marketPrice ?? r.midPrice
      if (p > 0) (products.get(r.productId) ?? products.set(r.productId, []).get(r.productId)!).push({ t: r.subTypeName, p: r.marketPrice ? p : -p })
    }
  } catch (e) { failed++; console.warn(String(e)) }
  await sleep(process.env.PRICES_BASE ? 0 : 120)
}
console.log(`${groups.length} groups, ${failed} failed, ${products.size} products`)
if (products.size < 5000 && !process.env.PRICES_BASE) throw Error('Too few prices came back, so the old lists are kept')

// 2. match them to cards
const TIERS = [[], ['Common'], ['Uncommon'], ['Rare', 'Rare Holo', 'Holo Rare', 'Double rare', 'Holo Rare V'], [],
  ['Special illustration rare', 'Hyper rare', 'Secret Rare', 'Shiny Ultra Rare', 'Rare Shining', 'LEGEND', 'Black White Rare', 'Mega Hyper Rare', 'Mega Attack Rare', 'Character Super Rare', 'Futuristic Rare', 'Pikachu Rare', 'RGB Rare']]
const pics = await json(PICS)
const words = (s: string) => s.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase())
const all: Record<string, number> = {}
const special: Record<string, string> = {} // rarer than the printed rarity says
const cards: any[] = []
for await (const file of new Glob('data/*/*/*.ts').scan(db)) {
  let c: any
  try { c = (await import(resolve(db, file))).default } catch (e) { console.warn('skipped', file); continue }
  const set = c?.set, name = c?.name?.en
  if (!set?.id || !name || set.serie?.id === 'tcgp') continue
  const localId = basename(file, '.ts'), id = `${set.id}-${localId}`
  const list = Array.isArray(c.variants) ? c.variants.filter((v: any) => v.size !== 'jumbo') : []
  const versions: { p: number, v: string, sold: boolean }[] = []
  const seen = new Set<number>()
  const sources = [...(c.thirdParty?.tcgplayer ? [{ thirdParty: c.thirdParty }] : []), ...list]
  for (const v of sources) {
    const pid = v.thirdParty?.tcgplayer
    if (!pid || seen.has(pid)) continue
    seen.add(pid)
    const rank = (t: string) => { const o = [c.variants?.normal || list.some((x: any) => x.type === 'normal') ? 'Normal' : 'Holofoil', 'Normal', 'Holofoil', 'Unlimited', 'Unlimited Holofoil'].indexOf(t); return o < 0 ? 9 : o }
    for (const r of (products.get(pid) ?? []).slice().sort((a, b) => rank(a.t) - rank(b.t))) {
      const extra = versions.length ? [v.subtype !== 'unlimited' && v.subtype, v.foil && v.foil + ' foil', ...(v.stamp ?? []).map((x: string) => x === '1st-edition' ? '' : x + ' stamp')].filter(Boolean).map(words) : []
      versions.push({ p: Math.abs(r.p), sold: r.p > 0, v: [...extra, r.t.replace('Holofoil', 'holo').replace('Edition', 'edition')].join(', ') })
    }
  }
  if (!versions.length) continue
  const sold = versions.filter(v => v.sold)
  if (!sold.length) continue // only asking prices: not a market value
  all[id] = sold[0].p
  const best = sold.reduce((a, b) => b.p > a.p ? b : a)
  const date = typeof set.releaseDate === 'object' ? set.releaseDate.en : set.releaseDate
  const year = +String(date).slice(0, 4), official = set.cardCount?.official
  const label = /(\bStar|☆)( δ)?$/.test(name) && /^ex/.test(set.id) ? 'Gold Star' : /^Shining /.test(name) && year <= 2003 ? 'Shining'
    : year < 2011 && official > 20 && /^\d+$/.test(localId) && +localId > official ? 'Secret card' : ''
  if (label) special[id] = label
  const has = pics.en?.[set.serie.id]?.[set.id]?.[localId] || ['30th', 'me06'].includes(set.id)
  cards.push({
    id, localId, name, set: set.name?.en, year, rarity: label || c.rarity,
    tier: label ? 5 : Math.max(0, TIERS.findIndex(t => t.includes(c.rarity))) || 4,
    usd: best.p, version: best.v, image: has ? `https://assets.tcgdex.net/en/${set.serie.id}/${set.id}/${localId}` : undefined
  })
}
console.log(`${Object.keys(all).length} cards priced`)
if (Object.keys(all).length < 5000) throw Error('Too few cards matched, so the old lists are kept')

// 3. ranked lists
cards.sort((a, b) => b.usd - a.usd)
const pick = (f: (c: any) => boolean, n = 200) => cards.filter(f).slice(0, n).map(c => c.id)
const now = new Date().toISOString(), year = new Date().getFullYear()
const lists = { price: pick(() => true), rare: pick(c => c.tier === 5), vintage: pick(c => c.year <= 2003), recent: pick(c => c.year >= year - 1) }
const need = new Set(Object.values(lists).flat())
mkdirSync(out, { recursive: true })
writeFileSync(`${out}/prices.json`, JSON.stringify({ updated: now, usd: all, special }))
writeFileSync(`${out}/top.json`, JSON.stringify({ updated: now, lists, cards: Object.fromEntries(cards.filter(c => need.has(c.id)).map(({ id, tier, ...c }) => [id, { ...c, tier }])) }))
console.log('top 10:', cards.slice(0, 10).map(c => `${c.name} (${c.set}, ${c.version}) $${c.usd}`).join('; '))
