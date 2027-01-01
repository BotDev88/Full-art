// Bump SHELL when you upload a new index.html so phones pick it up.
const SHELL='fullart-shell-1', DATA='fullart-data', PICS='fullart-pics', KEPT='fullart-kept';
const FILES=['./','index.html','manifest.webmanifest','cabin.woff2','icon-192.png','icon-512.png'];
const APIS=['api.tcgdex.net','pokeapi.co'], IMAGES=['assets.tcgdex.net','raw.githubusercontent.com'];
const MAX={[DATA]:250,[PICS]:700};
const noCors=new Set(); // image hosts that refuse readable responses; the browser's own cache handles those

self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys()
  .then(ks=>Promise.all(ks.filter(k=>k.startsWith('fullart-shell-')&&k!==SHELL).map(k=>caches.delete(k))))
  .then(()=>self.clients.claim())));

async function put(name,req,res){
  try{const c=await caches.open(name);await c.put(req,res);
    if(Math.random()<.05){const ks=await c.keys();await Promise.all(ks.slice(0,Math.max(0,ks.length-MAX[name])).map(k=>c.delete(k)))}
  }catch{/* storage full: carry on without caching */}
}
async function data(e){
  const hit=await caches.match(e.request);
  const net=fetch(e.request).then(r=>{if(r.ok)e.waitUntil(put(DATA,e.request,r.clone()));return r});
  if(hit){e.waitUntil(net.catch(()=>{}));return hit}   // show the stored copy now, refresh it for next time
  return net;
}
async function picture(e){
  const url=e.request.url, host=new URL(url).host, hit=await caches.match(url);
  if(hit)return hit;
  if(!noCors.has(host)){
    try{const r=await fetch(url,{mode:'cors',credentials:'omit'});
      if(r.ok)e.waitUntil(put(PICS,url,r.clone()));return r}
    catch{if(navigator.onLine)noCors.add(host)}
  }
  return fetch(e.request);
}
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const u=new URL(e.request.url);
  if(u.origin===location.origin){
    e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request)));
  }else if(APIS.includes(u.host))e.respondWith(data(e));
  else if(IMAGES.includes(u.host)&&e.request.destination==='image')e.respondWith(picture(e));
});
// Saved cards are stored separately so they stay available offline.
self.addEventListener('message',e=>{
  if(!e.data?.keep)return;
  e.waitUntil(caches.open(KEPT).then(c=>Promise.all(e.data.keep.map(async u=>{
    let r;try{r=await fetch(u,{mode:'cors',credentials:'omit'})}catch{r=await fetch(u,{mode:'no-cors'})}
    if(r.ok||r.type==='opaque')await c.put(u,r)}))).catch(()=>{}));
});
