/* 정적 사이트용: 앱 페이지의 /api 요청을 부모 창(index.html)의 브라우저 안 계산 엔진으로 연결.
 * 페이지 스크립트(loading.js, geometry.js, results.js)는 서버 버전과 같은 코드를 그대로 쓴다.
 * 입장 화면을 거치지 않고 열면 입장 화면으로 돌려보낸다.
 */
(function () {
  'use strict';
  let api = null;
  try { api = window.parent !== window ? window.parent.trayApi : null; } catch (e) { api = null; }
  if (!api) {
    location.replace('../index.html');
    return;
  }
  document.documentElement.classList.add('is-static');
  // 빌드 번호(?v=...)를 다음 페이지로 넘긴다: 스크립트가 만든 링크도 브라우저 캐시의 옛 페이지 대신 새 페이지를 연다
  const ver = new URLSearchParams(location.search).get('v');
  // 입장 화면이 예전 빌드의 계산 엔진을 갖고 있으면 (사이트 갱신 전에 입장한 창) 새 페이지의 API 가 없다.
  // 입장 화면을 새 빌드로 다시 연다 (비밀번호를 다시 입력). 같은 빌드로 두 번 넘기지는 않는다.
  if (ver && api.version !== ver) {
    let tried = null;
    try { tried = sessionStorage.getItem('ezc.reloadFor'); sessionStorage.setItem('ezc.reloadFor', ver); } catch (e) { /* 무시 */ }
    if (tried !== ver) {
      window.top.location.replace(`../index.html?r=${encodeURIComponent(ver)}`);
      return;
    }
  }
  if (ver) {
    document.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (/^[\w.-]+\.html(#.*)?$/.test(href)) a.setAttribute('href', href.replace(/(\.html)/, `$1?v=${ver}`));
    }, true);
  }
  const original = window.fetch.bind(window);
  const intercept = url => /\/api\/|original_design\.json/.test(url);

  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : input.url;
    if (!intercept(url)) return original(input, init);
    const method = (init && init.method) || 'GET';
    const body = (init && typeof init.body === 'string') ? init.body : '';
    const r = await api.request(method, url, body);
    const data = r.base64 ? Uint8Array.from(atob(r.body), c => c.charCodeAt(0)) : r.body;
    const headers = { 'Content-Type': r.type };
    if (r.filename) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(r.filename)}`;
    return new Response(data, { status: r.status, headers });
  };
})();
