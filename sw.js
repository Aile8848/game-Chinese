/* 汉字拼音配对消消乐 · Service Worker
   作用：缓存站点外壳，让网页断网也能打开。
   音频文件不在这里缓存 —— 由 index.html 的 IndexedDB 统一管理，避免双份占用空间。*/
const CACHE_VER = 'hzpy-v5.3.2';
const SHELL = ['./', './index.html', './zku-data.js', './manifest.json', './logo.png', './reward.webp'];

/* 需要与页面版本保持一致的文件：网络优先，断网回退缓存 */
const MUST_FRESH = ['/zku-data.js', '/manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_VER)
      .then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VER).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  if(url.origin !== self.location.origin) return;
  if(url.pathname.indexOf('/audio') >= 0) return;   // 音频（audio/ 与 audio2/ 双包）交给 IndexedDB 管

  /* 页面导航：优先网络，断网回退缓存 */
  if(req.mode === 'navigate'){
    e.respondWith(
      fetch(req).then(r => {
        const copy = r.clone();
        caches.open(CACHE_VER).then(c => c.put('./index.html', copy));
        return r;
      }).catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  /* 字库 / manifest：网络优先，保证与页面版本一致；断网回退缓存 */
  if(MUST_FRESH.some(p => url.pathname === p || url.pathname === p + '/')){
    e.respondWith(
      fetch(req).then(r => {
        if(r && r.ok){
          const copy = r.clone();
          caches.open(CACHE_VER).then(c => c.put(req, copy));
        }
        return r;
      }).catch(() => caches.match(req))
    );
    return;
  }

  /* 其它资源：缓存优先 + 后台更新 */
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(r => {
        if(r && r.ok){
          const copy = r.clone();
          caches.open(CACHE_VER).then(c => c.put(req, copy));
        }
        return r;
      }).catch(() => hit);
      return hit || net;
    })
  );
});