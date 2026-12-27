// 서비스워커: 홈화면 설치를 가능하게 해주고, 핵심 파일을 캐싱해서 다음 접속부터 더 빨리 열리게 함
// (Google Sheets 데이터 동기화는 항상 네트워크로 이루어지므로, 오프라인이어도 화면은 뜨지만
//  최신 데이터 동기화는 인터넷이 연결되어야 정상 작동합니다)

const CACHE_NAME = 'activity-calendar-v7';
// index.html에 인라인이던 CSS/JS를 style.css/script.js로 분리하면서 캐싱 대상도 같이 추가함.
// (예전에 이 파일들을 실제로 만들지 않은 채로 캐싱만 시도했다가 cache.addAll이 통째로 실패해서
//  install 자체가 항상 실패하던 버그가 있었음 - 이번엔 실제로 존재하는 파일들이라 안전함)
// script.js는 토큰 절감을 위해 탭 단위로 js/*.js로 분할됨 - 반드시 index.html의 <script> 로딩
// 순서(main.js가 항상 가장 먼저)와 동일한 목록을 유지해야 함
const CORE_ASSETS = [
  './index.html',
  './style.css',
  './js/main.js',
  './js/icons.js',
  './js/category-manage.js',
  './js/search.js',
  './js/calendar-activity.js',
  './js/todo-memo.js',
  './js/ai-helper.js',
  './js/comprehensive-eval.js',
  './js/ask-log.js',
  './js/savings-projects.js',
  './js/trend-analysis.js',
  './js/maintenance.js',
  './js/inventory.js',
  './js/flowchart.js',
  './js/team-report.js',
  './js/settings.js',
  './js/admin.js',
  './js/history-insights.js',
  './js/record-tools.js',
  './js/quick-actions.js',
  './js/sticky-memo.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 우리 사이트의 정적 파일(html/css/js)은 네트워크 우선(온라인이면 항상 최신 버전, 오프라인일 때만
  // 캐시로 대체)으로 처리. 예전에는 캐시 우선이라 배포 직후에도 접속자가 갱신 전 화면을
  // 계속 보게 되는 문제가 있었음(백그라운드에서 캐시는 갱신되지만 그 화면이 뜨는 건 그 다음 접속부터였음).
  // Google Apps Script API 요청 등 다른 모든 요청은 서비스워커가 손대지 않고 그대로 네트워크로 통과시킴
  // (항상 최신 데이터를 받아야 하므로)
  // 주소가 폴더(…/)로 끝나도 index.html과 같은 화면이므로, 같은 사본을 갱신하고 오프라인일 때도 그걸로 열어 줌
  const isAppRoot = url.pathname === new URL('./', self.location).pathname;
  const isCoreAsset = isAppRoot || CORE_ASSETS.some((a) => url.pathname.endsWith(a.replace('./', '')));
  if (event.request.method === 'GET' && url.origin === self.location.origin && isCoreAsset) {
    const cacheKey = isAppRoot ? './index.html' : event.request;
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse.ok) {
            // 복제는 응답을 화면에 넘기기 전에 바로 해야 함. 예전엔 캐시를 연 뒤에 복제해서, 그 사이 화면이
            // 응답을 다 읽어버려 복제가 실패하고 저장된 사본이 한 번도 갱신되지 않았음
            const copy = networkResponse.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, copy)).catch(() => {}));
          }
          return networkResponse;
        })
        .catch(() => caches.match(cacheKey, { ignoreSearch: true }))
    );
  }
});
