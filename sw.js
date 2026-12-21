// Overtime App service worker
// Goal: the app must ALWAYS open, even with no network / very weak network.
// Rule #1: respondWith() is never allowed to resolve to undefined (that is what produced ERR_FAILED).
const V = "overtime-gdrive-v18"; // cache number = app version number (zip name + label in the app)
const CORE = ["./index.html", "./config.js", "./manifest.webmanifest"];            // install fails if these can't be cached
const EXTRA = ["./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./privacy.html", "./terms.html"]; // best effort
const OPT = { ignoreSearch: true, ignoreVary: true };
const NET_TIMEOUT = 4000; // weak network: don't make the user wait on a hanging request

const OFFLINE_HTML = '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Overtime App</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#04141a;color:#e6f1ee;font-family:system-ui,sans-serif;text-align:center;padding:24px}button{margin-top:18px;padding:12px 26px;border:0;border-radius:12px;background:#2dd4bf;color:#04201c;font-size:1rem;font-weight:700}p{line-height:1.8;color:#93aba5}</style></head><body><div><h2>التطبيق محتاج يتحمّل مرة واحدة بالنت</h2><p>افتح التطبيق مرة وانت متصل بالإنترنت عشان يتخزّن على الموبايل، وبعدها هيشتغل بدون نت.<br>بياناتك المسجّلة محفوظة على جهازك ومش هتضيع.</p><button onclick="location.reload()">جرّب تاني</button></div></body></html>';
const offlinePage = () => new Response(OFFLINE_HTML, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });

const withTimeout = (p, ms) => new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error("timeout")), ms);
  p.then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); no(e); });
});
// A redirected response can't be served to a navigation request (-> ERR_FAILED), so rebuild it.
const clean = res => res.redirected
  ? res.blob().then(b => new Response(b, { status: res.status, statusText: res.statusText, headers: res.headers }))
  : Promise.resolve(res);
const fetchFresh = url => fetch(url, { cache: "reload" }).then(r => { if (!r.ok) throw new Error(url + " " + r.status); return clean(r); });

async function fillMissing(cache, list, must) {
  const jobs = list.map(async u => {
    if (await cache.match(u, OPT)) return;
    try { await cache.put(u, await fetchFresh(u)); }
    catch (e) { if (must) throw e; }
  });
  await Promise.all(jobs);
}

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    await fillMissing(c, CORE, true);   // if this fails the old (working) worker stays in charge
    await fillMissing(c, EXTRA, false);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("overtime-gdrive-") && k !== V).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// The page asks the worker to re-check the cache each time the app is opened online (self-healing).
self.addEventListener("message", e => {
  if (e.data === "check") e.waitUntil((async () => {
    const c = await caches.open(V);
    try { await fillMissing(c, CORE, false); await fillMissing(c, EXTRA, false); } catch (_) {}
  })());
});

async function cachePut(key, res) {
  try { const c = await caches.open(V); await c.put(key, res); } catch (_) {}
}

async function navigate(req, url) {
  const p = url.pathname;
  const key = /\/privacy\.html$/.test(p) ? "./privacy.html" : /\/terms\.html$/.test(p) ? "./terms.html" : "./index.html";
  const hit = await caches.match(key, OPT);
  if (hit) {
    // open instantly from the phone, refresh quietly in the background
    fetchFresh(key).then(r => cachePut(key, r)).catch(() => {});
    return hit;
  }
  try {
    const res = await withTimeout(fetchFresh(key), NET_TIMEOUT);
    cachePut(key, res.clone());
    return res;
  } catch (_) {
    return (await caches.match("./index.html", OPT)) || offlinePage();
  }
}

async function asset(req) {
  const hit = await caches.match(req, OPT);
  const net = fetch(req).then(res => { if (res && res.ok) cachePut(req, res.clone()); return res; });
  if (hit) { net.catch(() => {}); return hit; }
  try { return await withTimeout(net, NET_TIMEOUT); }
  catch (_) { return new Response("", { status: 504, statusText: "offline" }); }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith((req.mode === "navigate" ? navigate(req, url) : asset(req))
    .then(r => r || offlinePage())
    .catch(() => caches.match("./index.html", OPT).then(r => r || offlinePage())));
});
