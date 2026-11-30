/* EZC-Tower · 상단 메뉴 (모든 페이지 공통)
 *
 * 로딩 입력 페이지에서 고른 계산 대상(설계 JSON 의 tower_type: 'TRAY' | 'PACKING')에 따라 메뉴를 바꾼다.
 *   TRAY    : 로딩 입력 · 자동 설계(design.html) · 형상 입력(geometry.html) · 계산 결과(results.html)
 *   PACKING : 로딩 입력 · 자동 설계(packing-design.html, 준비 중) · 형상 입력(packing.html, 결과 포함)
 * 다른 대상의 페이지를 열면 같은 단계의 페이지로 옮긴다.
 * <head> 끝에서 불러온다 (이동은 바로, 메뉴는 DOM 이 준비되면 그린다).
 */
window.EZCNav = (function () {
  'use strict';

  const KEY = 'trayRater.loadingDraft.v1';        // store.js 와 같은 키
  const TABS = {
    TRAY: [['index.html', 'table-2', '로딩 입력'], ['design.html', 'wand-sparkles', '자동 설계'],
           ['geometry.html', 'ruler', '형상 입력'], ['results.html', 'chart-column', '계산 결과']],
    PACKING: [['index.html', 'table-2', '로딩 입력'], ['packing-design.html', 'wand-sparkles', '자동 설계'],
              ['packing.html', 'ruler', '형상 입력']],
  };
  const REDIRECT = {
    PACKING: { 'design.html': 'packing-design.html', 'geometry.html': 'packing.html', 'results.html': 'packing.html' },
    TRAY: { 'packing-design.html': 'design.html', 'packing.html': 'geometry.html' },
  };

  function mode() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || 'null');
      return o && o.design && String(o.design.tower_type || '').toUpperCase() === 'PACKING' ? 'PACKING' : 'TRAY';
    } catch (e) { return 'TRAY'; }
  }
  const page = () => (location.pathname.split('/').pop() || 'index.html');
  // 정적 사이트는 페이지 주소에 ?v=빌드번호 가 붙는다 (캐시 무효화). 메뉴 링크에도 그대로 붙인다.
  function withVersion(href) {
    const v = new URLSearchParams(location.search).get('v');
    return v ? `${href}?v=${encodeURIComponent(v)}` : href;
  }

  const target = REDIRECT[mode()][page()];
  if (target) location.replace(withVersion(target));

  function render() {
    const nav = document.querySelector('.app-nav');
    if (!nav) return;
    const m = mode(), cur = page();
    nav.replaceChildren(...TABS[m].map(([href, ic, text]) => {
      const a = document.createElement('a');
      a.className = 'app-nav__tab' + (href === cur ? ' is-active' : '');
      a.href = withVersion(href);
      if (href === cur) a.setAttribute('aria-current', 'page');
      const i = document.createElement('i');
      i.setAttribute('data-lucide', ic);
      a.append(i, text);
      return a;
    }));
    const brand = document.querySelector('.brand');
    if (brand) {
      let tag = brand.querySelector('.brand__mode');
      if (!tag) {
        tag = document.createElement('span');
        tag.className = 'brand__mode';
        brand.append(tag);
      }
      tag.textContent = m === 'PACKING' ? 'Packing' : 'Tray';
    }
    if (window.lucide) window.lucide.createIcons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
  else render();
  return { mode, render, KEY };
})();
