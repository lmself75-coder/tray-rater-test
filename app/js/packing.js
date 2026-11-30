/* EZC-Tower · 형상 입력 (Packing)
 *
 * 로딩은 로딩 입력 페이지의 설계(TrayStore, EZC-Tower 설계 JSON)를 그대로 쓰고,
 * 이 페이지는 design.packing 만 정한다 (단위는 입력 단위와 관계없이 SI 로 저장):
 *   { column_id [mm], bed_height [m], packing_id, packing_type, pf_multiplier, special_pf,
 *     inc_angle_override [deg], cap_model, cap_model_rnd }
 * 패킹을 고르고 Column ID 가 있으면 바로 계산해 아래에 결과를 보인다.
 * API: GET /api/packing/catalog, POST /api/packing/evaluate {tower}, POST /api/packing/report/<fmt> {tower}
 *      (tray_rater/packing/web.py design_from_tower: 모든 로딩에 같은 패킹 베드 적용, 수정 옵션은 추천 P1·P2·P3·P5)
 */
(function () {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c);
    return n;
  };
  const icon = name => el('i', { 'data-lucide': name });
  const refreshIcons = () => { if (window.lucide) window.lucide.createIcons(); };
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  function fmt(v) {
    if (!isNum(v)) return v === null || v === undefined ? '' : String(v);
    if (v === 0) return '0';
    const a = Math.abs(v);
    const d = a >= 1000 ? 1 : a >= 1 ? 3 : 4;
    return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const fmtN = (v, d) => (isNum(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');

  // ---------------------------------------------------------------- 상태
  let catalog = null;
  let design = TrayStore.getDesign() || {};
  let result = null;
  let seq = 0;                 // 마지막 계산 요청 번호 (늦게 온 이전 응답 무시)
  let timer = null;

  const pk = () => (design.packing = design.packing || {});
  const english = () => String(design.input_unit || 'M').toUpperCase() === 'E';
  const LEN = () => (english() ? ['in', 25.4] : ['mm', 1]);           // 표시 단위, mm 로 바꾸는 계수
  const HGT = () => (english() ? ['ft', 0.3048] : ['m', 1]);          // 표시 단위, m 로 바꾸는 계수
  const packingById = id => (catalog ? catalog.packings.find(p => p.id === Number(id)) : null);
  const save = () => TrayStore.setDesign(design);

  function activeLoadings() {
    return (design.loadings || []).filter(l => l && Number(l.vapor_rate) > 0 && Number(l.vapor_density) > 0
      && Number(l.liquid_density) > 0 && Number(l.liquid_rate) >= 0 && l.liquid_rate !== undefined);
  }

  function toast(msg, isError) {
    const t = $('#toast');
    t.replaceChildren(icon(isError ? 'circle-x' : 'circle-check'), el('span', { text: msg }));
    t.classList.toggle('is-error', !!isError);
    t.hidden = false;
    refreshIcons();
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ---------------------------------------------------------------- 타입 설정
  function fillTypes() {
    $('#pk-type-sel').replaceChildren(el('option', { value: '', text: '선택' }),
      ...catalog.types.map(t => el('option', { value: t.id, text: t.name })));
    $('#cap-model').replaceChildren(...catalog.cap_models.map(m => el('option', { value: m.id, text: `${m.id}. ${m.name}` })));
    $('#cap-model-rnd').replaceChildren(...catalog.cap_models_rnd.map(m => el('option', { value: m.id, text: `${m.id}. ${m.name}` })));
  }

  function fillPackings() {
    const t = Number(pk().packing_type);
    const list = catalog.packings.filter(p => p.type === t);
    $('#pk-id').replaceChildren(el('option', { value: '', text: list.length ? '선택' : '패킹 종류를 먼저 고르세요' }),
      ...list.map(p => el('option', { value: p.id, text: p.packing_factor ? `${p.name} (PF ${p.packing_factor})` : p.name })));
    $('#pk-id').disabled = !list.length;
    $('#pk-id').value = list.some(p => p.id === Number(pk().packing_id)) ? String(pk().packing_id) : '';
  }

  function renderForm() {
    const p = pk();
    document.querySelectorAll('[data-unit="len"]').forEach(s => { s.textContent = LEN()[0]; });
    document.querySelectorAll('[data-unit="height"]').forEach(s => { s.textContent = HGT()[0]; });
    const show = (v, k) => (v !== null && v !== undefined && v !== '' && isNum(Number(v)) ? String(+(Number(v) / k).toPrecision(10)) : '');
    if (document.activeElement !== $('#pk-column')) $('#pk-column').value = show(p.column_id, LEN()[1]);
    if (document.activeElement !== $('#pk-bed')) $('#pk-bed').value = show(p.bed_height, HGT()[1]);
    $('#pk-type-sel').value = p.packing_type ? String(p.packing_type) : '';
    fillPackings();
    $('#pk-pf').value = p.pf_multiplier ?? '';
    $('#pk-spf').value = p.special_pf ?? '';
    $('#pk-angle').value = p.inc_angle_override ?? '';
    $('#cap-model').value = String(p.cap_model ?? 4);
    $('#cap-model-rnd').value = String(p.cap_model_rnd ?? 1);
    const fam = (catalog.types.find(t => t.id === Number(p.packing_type)) || {}).family || null;
    document.querySelectorAll('[data-family]').forEach(f => {
      const want = f.dataset.family;
      f.hidden = !fam || !(fam === want || (want === 'structured' && fam === 'grid'));
    });
    document.querySelectorAll('[data-only]').forEach(f => { f.hidden = Number(p.packing_id) !== Number(f.dataset.only); });
    const n = activeLoadings().length;
    $('#load-meta').replaceChildren(n
      ? el('span', { text: `로딩 ${n}개 (로딩 입력 페이지) · 모든 로딩에 같은 베드 적용` })
      : el('a', { href: 'index.html', text: '로딩 입력 페이지에서 로딩을 먼저 입력하세요' }));
  }

  // 숫자 칸: 빈 칸이면 지움. scale() = 표시 단위 -> 저장 단위 계수
  function numField(id, key, scale = () => 1) {
    $(id).addEventListener('input', e => {
      const raw = e.target.value.trim();
      const v = Number(raw);
      if (raw === '') delete pk()[key];
      else if (Number.isFinite(v)) pk()[key] = +(v * scale()).toPrecision(12);
      else return;
      save();
      schedule();
    });
  }

  function bind() {
    numField('#pk-column', 'column_id', () => LEN()[1]);
    numField('#pk-bed', 'bed_height', () => HGT()[1]);
    numField('#pk-pf', 'pf_multiplier');
    numField('#pk-spf', 'special_pf');
    numField('#pk-angle', 'inc_angle_override');
    $('#pk-type-sel').addEventListener('change', e => {
      const t = Number(e.target.value) || null;
      if (t) pk().packing_type = t; else delete pk().packing_type;
      delete pk().packing_id;
      save();
      renderForm();
      schedule();
    });
    $('#pk-id').addEventListener('change', e => {
      const p = packingById(e.target.value);
      if (p) { pk().packing_id = p.id; pk().packing_type = p.type; } else delete pk().packing_id;
      save();
      renderForm();
      schedule();
    });
    $('#cap-model').addEventListener('change', e => { pk().cap_model = Number(e.target.value); save(); schedule(); });
    $('#cap-model-rnd').addEventListener('change', e => { pk().cap_model_rnd = Number(e.target.value); save(); schedule(); });
  }

  // ---------------------------------------------------------------- 계산
  function ready() {
    const p = pk();
    if (!activeLoadings().length) return '로딩 입력 페이지에서 로딩(증기·액 유량과 밀도)을 입력하세요.';
    if (!(Number(p.column_id) > 0)) return 'Column ID를 입력하세요.';
    if (!packingById(p.packing_id)) return '패킹 종류와 패킹을 고르면 계산 결과가 여기에 나옵니다.';
    return null;
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, 300);
  }

  async function run() {
    const why = ready();
    if (why) { seq++; result = null; renderResults(why); return; }
    const my = ++seq;
    if (!result) {
      $('#results').replaceChildren(el('div', { class: 'card pk-progress' }, icon('loader-circle'), el('span', { text: '계산하고 있습니다…' })));
      refreshIcons();
    }
    let r;
    try {
      const res = await fetch('/api/packing/evaluate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tower: design }),
      });
      r = await res.json();
    } catch (e) {
      r = { ok: false, messages: [`계산 요청 실패: ${e}`] };
    }
    if (my !== seq) return;
    result = r;
    renderResults();
  }

  async function exportFile(fmtName) {
    try {
      const res = await fetch(`/api/packing/report/${fmtName}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tower: design }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error((j.messages || [res.statusText]).join(' '));
      }
      const cd = res.headers.get('Content-Disposition') || '';
      const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
      const name = m ? decodeURIComponent(m[1]) : `packing.${fmtName}`;
      const blob = await res.blob();
      const a = el('a', { href: URL.createObjectURL(blob), download: name });
      document.body.append(a);
      a.click();
      a.remove();
      toast(`${name} 저장`);
    } catch (e) {
      toast(`보고서를 만들 수 없습니다: ${e.message || e}`, true);
    }
  }

  // ---------------------------------------------------------------- 결과
  function alertBox(kind, ico, text) {
    return el('div', { class: `alert alert--${kind}` }, icon(ico), el('span', { text }));
  }

  function capCell(v) {
    if (!isNum(v)) return el('td', { class: 'num err', text: '–' });
    const cls = v > 100 ? 'pk-cap is-over' : v > 80 ? 'pk-cap is-high' : 'pk-cap';
    return el('td', { class: 'num' },
      el('div', { class: cls },
        el('span', { class: 'pk-cap__bar', style: `width:${Math.min(v, 120) / 1.2}%` }),
        el('span', { class: 'pk-cap__val', text: `${fmtN(v, 1)} %` })));
  }

  function summaryTable(r) {
    const tb = el('tbody');
    for (const k of r.kpis) {
      tb.append(el('tr', {},
        el('td', { class: 'lab', text: k.label }),
        capCell(k.capacity),
        el('td', { class: 'num', text: isNum(k.system_limit) ? `${fmtN(k.system_limit, 1)} %` : '–' }),
        el('td', { class: 'num', text: fmtN(k.c_factor, 4) }),
        el('td', { class: 'num', text: isNum(k.holdup) && k.family !== 'random' ? fmtN(k.holdup, 4) : '–' }),   // 랜덤 패킹은 holdup 계산 없음
        el('td', { class: k.dp_error ? 'num err' : 'num', text: k.dp_error || fmtN(k.dp_mmhg_m, 3) }),
        el('td', { class: 'num strong', text: fmtN(k.dp_total_mmhg, 3) })));
    }
    const pkName = (r.kpis[0] || {}).packing || '';
    return el('section', { class: 'card card--flush' },
      el('div', { class: 'card__head card__head--pad' },
        el('h2', { class: 'card__title' }, icon('gauge'), '핵심 결과'),
        el('span', { class: 'card__meta', text: `${pkName} · capacity 막대 80 % 주의, 100 % 초과 flood` })),
      el('div', { class: 'table-wrap' }, el('table', { class: 'report-table' },
        el('thead', {}, el('tr', {}, ...['케이스', 'Capacity', 'System limit', 'C-factor (m/s)', 'Holdup (m3/m3)',
          'ΔP (mmHg/m)', 'Total ΔP (mmHg)'].map(t => el('th', { scope: 'col', text: t })))), tb)));
  }

  function reportTable(title, ico, rows, labels, sections, keyOf, note) {
    const tb = el('tbody');
    for (const row of rows) {
      const sec = sections[keyOf(row)];
      if (sec) tb.append(el('tr', { class: 'sec' }, el('td', { colspan: labels.length + 2, text: sec })));
      tb.append(el('tr', { class: keyOf(row) === 29 ? 'key' : '' },
        el('td', { class: 'lab', text: row.label }), el('td', { class: 'u', text: row.unit }),
        ...row.values.map(v => {
          const err = typeof v === 'string' && v.startsWith('#');
          return el('td', { class: err ? 'num err' : isNum(v) ? 'num' : 'txt', text: v === null ? '–' : fmt(v) });
        })));
    }
    return el('section', { class: 'card card--flush' },
      el('div', { class: 'card__head card__head--pad' }, el('h2', { class: 'card__title' }, icon(ico), title),
        note ? el('span', { class: 'card__meta', text: note }) : null),
      el('div', { class: 'table-wrap' }, el('table', { class: 'report-table' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: '항목' }), el('th', { scope: 'col', text: '단위' }),
          ...labels.map(c => el('th', { scope: 'col', text: c })))), tb)));
  }

  function renderResults(hint) {
    const box = $('#results');
    const r = result;
    if (!r) {
      box.replaceChildren(...(hint ? [el('div', { class: 'card pk-empty' }, icon('info'), el('span', { text: hint }))] : []));
      refreshIcons();
      return;
    }
    if (!r.ok) {
      box.replaceChildren(el('div', { class: 'alerts' }, ...(r.messages || ['계산할 수 없습니다']).map(m => alertBox('error', 'circle-x', m))));
      refreshIcons();
      return;
    }
    const kids = [];
    const alerts = (r.warnings || []).map(w => alertBox('warning', 'triangle-alert', w));
    if (!(Number(pk().bed_height) > 0)) alerts.push(alertBox('info', 'info', 'Bed Height를 입력하면 Total pressure drop을 계산합니다.'));
    if (alerts.length) kids.push(el('div', { class: 'alerts' }, alerts));
    kids.push(el('div', { class: 'pk-result-head' },
      el('div', {},
        el('h2', { class: 'pk-result-title', text: '계산 결과' }),
        el('p', { class: 'card__meta', text: `케이스 ${r.case_labels.length}개 · ${Math.round(r.elapsed_ms)} ms · 원본 수정 옵션 ${(r.fixes || []).map(f => f.split(' ')[0]).join('·') || '없음'} 적용` })),
      el('div', { class: 'page-actions' },
        el('button', { class: 'btn btn--secondary btn--sm', type: 'button', onclick: () => exportFile('html') }, icon('file-text'), 'HTML'),
        el('button', { class: 'btn btn--secondary btn--sm', type: 'button', onclick: () => exportFile('csv') }, icon('file-spreadsheet'), 'CSV'),
        el('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => exportFile('xlsx') }, icon('download'), 'Excel 저장'))));
    kids.push(summaryTable(r));
    kids.push(reportTable('고객 보고서', 'file-text', r.main.filter(x => x.row !== 6), r.case_labels,
      { 7: '로딩', 10: '증기', 15: '액체', 21: '탑', 24: '수력 결과', 30: '패킹' }, x => x.row,
      `원본 GENERAL_DEFAULT_P 형식 · ${r.unit === 'E' ? 'English' : 'Metric'} · Total pressure drop 은 추가 항목`));
    kids.push(reportTable('상세 (SI 단위)', 'list', r.detail, r.case_labels,
      { uv: '기본량', cs_flood: 'Flood', holdup: 'Holdup', dp_struct_pa_m: '압력강하' }, x => x.field));
    box.replaceChildren(...kids);
    refreshIcons();
  }

  // ---------------------------------------------------------------- 시작
  async function init() {
    refreshIcons();
    try {
      catalog = await (await fetch('/api/packing/catalog')).json();
    } catch (e) {
      $('#results').replaceChildren(alertBox('error', 'circle-x', `패킹 목록을 불러오지 못했습니다: ${e}`));
      refreshIcons();
      return;
    }
    fillTypes();
    renderForm();
    bind();
    run();
  }

  // 다른 탭(로딩 입력)에서 설계를 바꾸면 다시 읽어 계산
  window.addEventListener('storage', e => {
    if (e.key !== TrayStore.KEY) return;
    design = TrayStore.getDesign() || {};
    if (catalog) { renderForm(); schedule(); }
  });

  init();
})();
