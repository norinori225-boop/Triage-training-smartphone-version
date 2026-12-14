/* トリアージ訓練 スマホ版 PWA Service Worker */
/* アプリ更新時は CACHE_VERSION を上げること（古いキャッシュを自動削除します） */
const CACHE_VERSION = 'triage-v9';

/* 記載訓練の音声（audio/start・audio/pat の mp3）は事前キャッシュせず、再生したものから保存する。
   アプリ更新で消えないよう別キャッシュにし、音声を作り直したときだけ版を変える。
   AUDIO_VERSION は tools/build-mobile-audio.mjs が自動で書き換える（手で編集しない）。 */
const AUDIO_VERSION = 'triage-audio-de120811';

/* このアプリのキャッシュ名（同じサイトに置いた別版のキャッシュは消さない） */
const OWN_CACHE = /^triage-(v\d+|audio-)/;

/* オフラインで動かすために事前キャッシュするファイル */
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './fonts/orbitron.woff2'
];

/* インストール時：必要ファイルをキャッシュ */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      /* アイコン未配置でも失敗させないため個別に追加 */
      /* cache:'reload' でブラウザのHTTPキャッシュを飛ばし、必ずサーバーの最新を保存する */
      Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' }))))
    ).then(() => self.skipWaiting())
  );
});

/* 有効化時：古いバージョンのキャッシュを削除 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => OWN_CACHE.test(k) && k !== CACHE_VERSION && k !== AUDIO_VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

/* 取得時の戦略 */
self.addEventListener('fetch', (event) => {
  const req = event.request;

  /* GET 以外（結果送信の POST など）はキャッシュせずネットワークへ */
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  /* 別オリジン（Googleスプレッドシート送信など）はネットワーク優先 */
  if (url.origin !== self.location.origin) {
    event.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }

  /* 音声：キャッシュ優先（無ければ取得して保存）。2回目以降はオフラインでも再生できる */
  if (/\/audio\/(start|pat)\/p\d+\.mp3$/.test(url.pathname)) {
    event.respondWith(
      caches.open(AUDIO_VERSION).then((cache) =>
        cache.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
          if (res && res.status === 200) cache.put(req, res.clone());
          return res;
        }))
      )
    );
    return;
  }

  /* 画面本体（index.html）：ネットワーク優先。つながれば常に最新版を表示し、キャッシュも更新する。
     圏外や4秒以内に応答が無いときだけキャッシュを出す（オフラインでも起動できる）。
     ※ キャッシュ優先だと、更新後の1回目は古い版が出てしまうため（Ver.1.2→2.0 で発生） */
  if (req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = () => cache.match(req, { ignoreSearch: true }).then((hit) => hit || cache.match('./index.html'));
      try {
        const res = await Promise.race([
          fetch(req, { cache: 'no-cache' }),
          new Promise((_, ng) => setTimeout(() => ng(new Error('timeout')), 4000))
        ]);
        if (res && res.status === 200) cache.put(req, res.clone());
        return res;
      } catch (e) {
        return (await cached()) || fetch(req);
      }
    })());
    return;
  }

  /* その他の同一オリジン（アイコン・フォント等）：キャッシュ優先＋裏で更新（stale-while-revalidate） */
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
