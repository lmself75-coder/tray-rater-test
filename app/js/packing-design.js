/* EZC-Tower · 자동 설계 (Packing)
 *
 * 로딩 입력의 설계(TrayStore)로 POST /api/packing/autodesign 을 호출해
 *   - 추천 설계 (패킹, Column ID, 핵심 지표, 추천 이유)
 *   - 패킹 크기별 후보 비교 표 (행을 고르면 아래에 기준 판정 목록)
 *   - "형상 입력에 적용": 고른 후보의 패킹·Column ID 를 design.packing 에 저장하고 형상 입력으로 이동
 * 기준: docs/packing_design_criteria.md, 엔진: tray_rater/packing/autodesign.py
 */
(function () {
  'use strict';

  const OPT_KEY = 'ezcTower.packingAutodesign.v2';   // v2: 압력강하 한계 단위가 mmHg/m 로 바뀜
  const SERVICES = [['absorption', '흡수·탈거'], ['distillation', '상압·중압 증류'], ['vacuum', '진공']];
  const SVC_HINT = {
    absorption: '권장 설계 ΔP 1.1 ~ 3.7 mmHg/m (15 ~ 50 mm H2O/m)',
    distillation: '권장 설계 ΔP 2.9 ~ 5.9 mmHg/m (40 ~ 80 mm H2O/m)',
    vacuum: 'ΔP 상한은 design limit으로 판정. 분배를 위해 0.6 mmHg/m 이상 권장',
  };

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
  const english = () => String((TrayStore.getDesign() || {}).input_unit || 'M').toUpperCase() === 'E';
  const fmt = (v, d = 1) => (isNum(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
  const pct = (v, d = 1) => (isNum(v) ? fmt(v * 100, d) : '–');

  // ---------------------------------------------------------------- 상태
  let design = TrayStore.getDesign() || {};
  let catalog = null;
  let opts = readOpts();
  let result = null;
  let selected = null;          // 선택한 후보의 packing id
  let busy = false;

  // 자동 설계 입력은 이 페이지에만 저장한다 (형상 입력의 패킹 설정과 따로). bed_height 는 m 로 저장
  function readOpts() {
    const d = { packing_type: 6, packing_id: '', service: 'distillation', dp_max: '', stages: '', bed_height: '',
                cap_model: 4, cap_model_rnd: 1 };
    try {
      const o = JSON.parse(localStorage.getItem(OPT_KEY) || 'null');
      if (o && typeof o === 'object') return Object.assign(d, o);
    } catch (e) { /* 무시 */ }
    return d;
  }
  function saveOpts() {
    try { localStorage.setItem(OPT_KEY, JSON.stringify(opts)); } catch (e) { /* 무시 */ }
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

  function activeLoadings() {
    return (design.loadings || []).filter(l => l && Number(l.vapor_rate) > 0 && Number(l.vapor_density) > 0);
  }

  // ---------------------------------------------------------------- 조건
  function renderSetup() {
    const loads = activeLoadings();
    const rate = `${design.min_rate ?? 100} ~ ${design.max_rate ?? 100} %`;
    const item = (label, value, warn) => el('div', { class: 'basis__item' },
      el('span', { class: 'basis__label', text: label }),
      el('span', { class: `basis__value${warn ? ' is-warn' : ''}`, text: value }));
    $('#basis').replaceChildren(
      item('로딩', loads.length ? `${loads.length}개 · ${loads.map((l, i) => l.name || `L${i + 1}`).slice(0, 4).join(', ')}${loads.length > 4 ? ' …' : ''}` : '입력 없음', !loads.length),
      item('부하 범위', rate),
      item('입력 단위', english() ? 'English' : 'Metric'),
    );
    $('#bed-unit').textContent = english() ? 'ft' : 'm';
    if (document.activeElement !== $('#bed')) {
      $('#bed').value = opts.bed_height === '' || !isNum(+opts.bed_height) ? '' : String(+(opts.bed_height / (english() ? 0.3048 : 1)).toPrecision(10));
    }
    const fam = catalog ? (catalog.types.find(t => t.id === Number(opts.packing_type)) || {}).family : null;
    $('#cap-field').hidden = fam === 'random';
    $('#cap-rnd-field').hidden = fam !== 'random';
    if ($('#cap-model').options.length) $('#cap-model').value = String(opts.cap_model || 4);
    if ($('#cap-model-rnd').options.length) $('#cap-model-rnd').value = String(opts.cap_model_rnd || 1);
    if (catalog) {
      $('#pk-type-sel').value = String(opts.packing_type || '');
      fillSizes();
    }
    $('#svc-seg').replaceChildren(...SERVICES.map(([v, t]) => {
      const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(opts.service === v), text: t });
      b.addEventListener('click', () => { opts.service = v; saveOpts(); renderSetup(); });
      return b;
    }));
    $('#svc-hint').textContent = SVC_HINT[opts.service] || '';
    if (document.activeElement !== $('#dp-max')) $('#dp-max').value = opts.dp_max;
    if (document.activeElement !== $('#stages')) $('#stages').value = opts.stages;
    $('#btn-run').disabled = busy || !loads.length || !opts.packing_type;
  }

  function fillSizes() {
    const t = Number(opts.packing_type);
    const list = catalog.packings.filter(p => p.type === t);
    $('#pk-id').replaceChildren(el('option', { value: '', text: `모든 크기 비교 (${list.length}개)` }),
      ...list.map(p => el('option', { value: p.id, text: p.name })));
    $('#pk-id').value = list.some(p => p.id === Number(opts.packing_id)) ? String(opts.packing_id) : '';
  }

  // ---------------------------------------------------------------- 실행
  async function run() {
    if (busy) return;
    if (!activeLoadings().length) return renderEmpty();
    busy = true;
    renderSetup();
    $('#btn-run').replaceChildren(icon('loader-circle'), '설계 중…');
    $('#content').replaceChildren(el('div', { class: 'card running', role: 'status' },
      el('div', { class: 'running__bar', 'aria-hidden': 'true' }),
      el('p', { text: document.documentElement.classList.contains('is-static')
        ? '패킹 크기마다 최소 지름을 찾는 중입니다. 브라우저 안에서 계산해 10~40 초 걸리고, 그동안 화면이 멈춘 것처럼 보일 수 있습니다.'
        : '패킹 크기마다 최소 지름을 찾는 중입니다. 보통 2~8 초 걸립니다.' })));
    refreshIcons();
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 50)));
    try {
      const res = await fetch('/api/packing/autodesign', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tower: design, packing_type: Number(opts.packing_type) || null,
                               packing_id: Number(opts.packing_id) || null, service: opts.service,
                               dp_limit_mmhg_m: opts.dp_max === '' ? null : opts.dp_max,
                               stages: opts.stages === '' ? null : opts.stages,
                               bed_height: opts.bed_height === '' ? null : opts.bed_height,
                               cap_model: Number(opts.cap_model) || 4, cap_model_rnd: Number(opts.cap_model_rnd) || 1 }),
      });
      result = await res.json();
    } catch (e) {
      result = { ok: false, messages: ['계산 서버에 연결할 수 없습니다. python -m tray_rater.webapp 로 실행한 주소에서 여세요.'] };
    }
    busy = false;
    $('#btn-run').replaceChildren(icon('wand-sparkles'), '자동 설계 실행');
    const rec = result.ok && result.candidates.find(c => c.recommended);
    selected = rec ? rec.packing.id : (result.ok && result.candidates[0] ? result.candidates[0].packing.id : null);
    renderSetup();
    render();
  }

  // ---------------------------------------------------------------- 결과
  function renderEmpty() {
    $('#content').replaceChildren(el('section', { class: 'card empty-state' },
      el('h2', { text: '로딩 데이터가 없습니다' }),
      el('p', { text: '로딩 입력 페이지에서 증기·액체 유량과 밀도를 입력하세요.' }),
      el('div', { class: 'empty-state__actions' },
        el('a', { class: 'btn btn--primary', href: 'index.html' }, icon('table-2'), '로딩 입력'))));
    refreshIcons();
  }

  function stat(label, value, unit, limit, caption, digits = 1) {
    const over = isNum(limit) && isNum(value) && value > limit;
    return el('div', { class: 'stat' },
      el('div', { class: 'stat__label', text: label }),
      el('div', { class: 'stat__value' }, isNum(value) ? fmt(value, digits) : '–', el('small', { text: unit })),
      el('div', { class: 'stat__caption' }, caption || null,
        isNum(limit) ? el('span', { class: `badge badge--${over ? 'warning' : 'success'}` },
          icon(over ? 'triangle-alert' : 'circle-check'), `${over ? '초과' : '이내'} · ${limit}${unit}`) : null));
  }

  function renderHero(c) {
    const m = c.metrics, p = c.packing;
    const dims = [
      ['패킹', p.name], ['Column ID', `${fmt(c.column_id, 0)} mm`],
      ['계열', p.family === 'random' ? '랜덤' : p.family === 'grid' ? 'Grid' : '정형'],
      p.family === 'random' && p.size_mm ? ['지름 / 패킹 크기', fmt(c.column_id / p.size_mm, 0)] : null,
      isNum(m.hetp_m) ? ['HETP (경험식)', `${fmt(m.hetp_m, 2)} m`] : null,
      isNum(m.required_height_m) ? ['필요 높이 (추정)', `${fmt(m.required_height_m, 2)} m`] : null,
      ['Drip point', `${m.drip_points} 점/m2 이상`],
    ].filter(Boolean);
    return el('section', { class: 'card hero', 'aria-labelledby': 'hero-title' },
      el('div', { class: 'hero__main' },
        el('p', { class: 'overline', text: 'RECOMMENDED' }),
        el('h2', { class: 'hero__title', id: 'hero-title' },
          el('span', { text: p.name.replace(/^GT-/, '') }), el('span', { class: 'hero__sep', 'aria-hidden': 'true', text: '·' }),
          el('span', { class: 'num', text: fmt(c.column_id, 0) }), el('small', { text: 'mm' })),
        el('p', { class: 'hero__reason', text: result.reason }),
        el('dl', { class: 'dims' }, dims.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { class: 'num', text: v })))),
        el('div', { class: 'hero__actions' },
          el('button', { class: 'btn btn--primary', type: 'button', onclick: () => apply(c) }, icon('ruler'), '형상 입력에 적용하고 결과 보기'))),
      el('div', { class: 'hero__stats' },
        stat('설계 케이스 Capacity', m.capacity_design * 100, '%', 80, `전체 최대 ${pct(m.capacity_all)} %`),
        stat('System limit 대비', m.system_limit * 100, '%', 85, null),
        stat('최대 압력강하', m.dp_max_mmhg_m, ' mmHg/m', result.basis.dp_limit_mmHg_m,
          `설계 케이스 ${fmt(m.dp_design_mmhg_m, 2)}${result.basis.dp_limit_default ? ' · 기본 한계' : ''}`, 2),
        stat('Bed 압력강하', m.dp_total_mmhg, ' mmHg', null, isNum(m.dp_total_mmhg) ? '최대 ΔP x Bed Height' : 'Bed Height 필요', 2),
        stat('최소 액 부하', m.liquid_load_min, ' m3/m2h', null, '실제 유량', 2),
        stat('액 부하 범위', isNum(m.liquid_load_min) && m.liquid_load_min > 0 ? m.liquid_load_max / m.liquid_load_min : null, ' : 1', 2, '분배기 turndown')));
  }

  function statusBadge(c) {
    if (!c.feasible) return el('span', { class: 'badge badge--error' }, icon('circle-x'), '불가');
    if (c.recommended) return el('span', { class: 'badge badge--navy' }, icon('star'), '추천');
    return el('span', { class: 'badge badge--success' }, icon('circle-check'), '통과');
  }
  function cell(v, limit, digits = 1) {
    const over = isNum(limit) && isNum(v) && v > limit;
    return el('td', { class: `num${over ? ' is-over' : ''}` }, isNum(v) ? fmt(v, digits) : '–');
  }

  function renderTable() {
    const rows = result.candidates.map(c => {
      const m = c.metrics || {};
      const soft = (c.checks || []).filter(x => x.grade === 'SOFT' && !x.ok).length;
      return el('tr', {
        class: c.packing.id === selected ? 'is-selected' : '', tabindex: '0', 'aria-selected': String(c.packing.id === selected),
        onclick: () => select(c.packing.id),
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(c.packing.id); } },
      },
      el('th', { scope: 'row', class: 'lab', text: c.packing.name }),
      c.feasible ? el('td', { class: 'num strong', text: fmt(c.column_id, 0) }) : el('td', { class: 'note', colspan: 7, text: c.note || '기준을 만족하는 지름 없음' }),
      ...(c.feasible ? [
        cell(m.capacity_design * 100, 80), cell(m.system_limit * 100, 85), cell(m.dp_max_mmhg_m, result.basis.dp_limit_mmHg_m, 2),
        cell(m.dp_total_mmhg, null, 2), cell(m.liquid_load_min, null, 2),
        el('td', { class: 'num', text: String(soft) }),
      ] : []),
      el('td', {}, statusBadge(c)));
    });
    return el('section', { class: 'card card--flush', 'aria-labelledby': 'cand-title' },
      el('div', { class: 'card__head card__head--pad' },
        el('h2', { class: 'card__title', id: 'cand-title' }, icon('list-checks'), '패킹 크기 비교'),
        el('span', { class: 'card__meta', text: `${result.basis.service_name} · 계산 ${result.evaluations}회 · ${fmt(result.elapsed_s, 1)} 초` })),
      el('p', { class: 'cand-hint', text: '패킹 크기마다 기준을 모두 만족하는 가장 작은 지름입니다. 행을 고르면 아래에 기준 판정이 나옵니다.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'report-table cand-table' },
          el('thead', {}, el('tr', {},
            ...['패킹', 'Column ID mm', 'Capacity %', 'System limit %', '최대 ΔP mmHg/m', 'Bed ΔP mmHg', '최소 액 부하 m3/m2h', '경고', '판정']
              .map(t => el('th', { scope: 'col', text: t })))),
          el('tbody', {}, rows))),
      el('p', { class: 'cand-foot', text: `값은 설계 여유를 반영한 부하(${fmt(result.basis.margin_pct, 0)} %) 기준 (최소 액 부하는 실제 유량). Capacity는 설계 케이스(100 %), ΔP는 모든 케이스 최대값 (design limit ${fmt(result.basis.dp_limit_mmHg_m, 2)} mmHg/m).` }));
  }

  function select(id) {
    selected = id;
    render();
    const row = document.querySelector('.cand-table tr.is-selected');
    if (row) row.focus();
  }

  function renderDetail() {
    const c = result.candidates.find(x => x.packing.id === selected);
    if (!c) return null;
    const group = (grade, title, ico) => {
      const items = (c.checks || []).filter(x => x.grade === grade);
      if (!items.length) return null;
      items.sort((a, b) => Number(a.ok) - Number(b.ok));
      return el('div', { class: 'checks' },
        el('h3', { class: 'checks__title' }, icon(ico), title,
          grade === 'REF' ? null : el('span', { class: 'checks__count', text: `${items.filter(x => x.ok).length} / ${items.length} 만족` })),
        el('ul', {}, items.map(x => el('li', { class: x.ok ? 'is-ok' : (grade === 'HARD' ? 'is-fail' : 'is-warn') },
          icon(grade === 'REF' ? 'info' : x.ok ? 'circle-check' : grade === 'HARD' ? 'circle-x' : 'triangle-alert'),
          el('span', { class: 'checks__id', text: x.id }), el('span', { text: x.text })))));
    };
    return el('section', { class: 'card', 'aria-labelledby': 'detail-title' },
      el('div', { class: 'card__head' },
        el('h2', { class: 'card__title', id: 'detail-title' }, icon('clipboard-check'),
          `${c.packing.name}${c.feasible ? ` · ${fmt(c.column_id, 0)} mm` : ''} 기준 판정`),
        c.feasible && !c.recommended ? el('div', { class: 'card__tools' },
          el('button', { class: 'btn btn--secondary btn--sm', type: 'button', onclick: () => apply(c) }, icon('ruler'), '이 후보를 형상 입력에 적용')) : null),
      el('div', { class: 'checks-grid' },
        group('HARD', '설계 한계 (넘으면 불가)', 'shield-check'),
        group('SOFT', '권장 기준 (넘으면 경고)', 'triangle-alert')),
      group('REF', '내부품 권장', 'info'),
      el('p', { class: 'hint' }, icon('info'), '기준: docs/packing_design_criteria.md (Koch-Glitsch Packed Tower Internals, Perry\'s 14장, Coulson & Richardson, Kister).'));
  }

  function render() {
    if (!result) return;
    if (!result.ok) {
      $('#content').replaceChildren(el('div', { class: 'alerts' },
        ...(result.messages || ['자동 설계를 할 수 없습니다']).map(m => el('div', { class: 'alert alert--error' }, icon('circle-x'), el('span', { text: m })))));
      refreshIcons();
      return;
    }
    const rec = result.candidates.find(c => c.recommended);
    const kids = [];
    if (rec) kids.push(renderHero(rec));
    else kids.push(el('div', { class: 'alerts' }, el('div', { class: 'alert alert--error' }, icon('circle-x'), el('span', { text: result.reason }))));
    kids.push(renderTable());
    const d = renderDetail();
    if (d) kids.push(d);
    $('#content').replaceChildren(...kids);
    refreshIcons();
  }

  // ---------------------------------------------------------------- 적용
  function apply(c) {
    const cur = TrayStore.getDesign() || design;
    // 자동 설계에 쓴 값 그대로 형상 입력에 넣는다 (자동 설계가 쓰지 않는 override 는 지움)
    const b = result.basis || {};
    cur.packing = Object.assign({}, cur.packing || {}, { column_id: c.column_id, packing_id: c.packing.id, packing_type: c.packing.type,
      cap_model: b.cap_model, cap_model_rnd: b.cap_model_rnd });
    if (isNum(b.bed_height_m)) cur.packing.bed_height = b.bed_height_m; else delete cur.packing.bed_height;
    for (const k of ['pf_multiplier', 'special_pf', 'inc_angle_override']) delete cur.packing[k];
    TrayStore.setDesign(cur);
    design = cur;
    toast(`${c.packing.name} · ${fmt(c.column_id, 0)} mm 를 적용했습니다`);
    setTimeout(() => { location.href = 'packing.html' + location.search; }, 450);   // 정적 사이트의 빌드 번호 유지
  }

  // ---------------------------------------------------------------- 시작
  $('#btn-run').addEventListener('click', run);
  $('#pk-type-sel').addEventListener('change', e => { opts.packing_type = Number(e.target.value) || ''; opts.packing_id = ''; saveOpts(); renderSetup(); });
  $('#pk-id').addEventListener('change', e => { opts.packing_id = e.target.value ? Number(e.target.value) : ''; saveOpts(); });
  $('#dp-max').addEventListener('input', e => { opts.dp_max = e.target.value; saveOpts(); });
  $('#stages').addEventListener('input', e => { opts.stages = e.target.value; saveOpts(); });
  $('#bed').addEventListener('input', e => {
    const raw = e.target.value.trim(), v = Number(raw);
    if (raw === '') opts.bed_height = '';
    else if (Number.isFinite(v) && v > 0) opts.bed_height = +(v * (english() ? 0.3048 : 1)).toPrecision(12);
    else return;
    saveOpts();
  });
  $('#cap-model').addEventListener('change', e => { opts.cap_model = Number(e.target.value); saveOpts(); });
  $('#cap-model-rnd').addEventListener('change', e => { opts.cap_model_rnd = Number(e.target.value); saveOpts(); });

  async function init() {
    renderSetup();
    try {
      catalog = await (await fetch('/api/packing/catalog')).json();
      $('#pk-type-sel').replaceChildren(...catalog.types.filter(t => t.id !== 12).map(t => el('option', { value: t.id, text: t.name })));
      $('#cap-model').replaceChildren(...catalog.cap_models.map(m => el('option', { value: m.id, text: `${m.id}. ${m.name}` })));
      $('#cap-model-rnd').replaceChildren(...catalog.cap_models_rnd.map(m => el('option', { value: m.id, text: `${m.id}. ${m.name}` })));
    } catch (e) { /* 서버 없음: 실행할 때 오류 표시 */ }
    renderSetup();
    if (!activeLoadings().length) renderEmpty();
    refreshIcons();
  }
  init();
})();
