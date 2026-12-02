const CACHE = "volley-v8";
const FILES = ["./", "./index.html", "./style.css", "./app.js", "./manifest.json"];

// インストール時に、アプリのファイルを端末に保存する
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

// 古いバージョンのキャッシュを消す
self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
});

// 通信の代わりに、保存済みのファイルを先に返す
self.addEventListener("fetch", e => {
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});