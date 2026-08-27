/**
 * 화면 로직.
 *
 * 연차 계산은 leave.js, 저장은 store.js 가 전담하고 여기서는 렌더링과 이벤트만 다룬다.
 */
import {
  parseDate, toISO, today, summarizeEmployee, summarizeLeaveYear, round2, completedYears,
} from './leave.js';
import * as store from './store.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/* ------------------------------ 공통 유틸 ------------------------------ */

const KO_DATE = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
const KO_SHORT = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' });

function fmtDate(date) {
  return date ? KO_DATE.format(date) : '-';
}
function fmtShort(date) {
  return date ? KO_SHORT.format(date) : '-';
}
/** 1 → '1', 0.5 → '0.5' */
function fmtDays(n) {
  const v = round2(n);
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, '');
}
function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
function initials(name) {
  const trimmed = String(name).trim();
  if (!trimmed) return '?';
  // 한글 이름은 성을 뺀 이름, 영문은 이니셜
  return /[가-힣]/.test(trimmed) ? trimmed.slice(-2) : trimmed.slice(0, 2).toUpperCase();
}

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function showFormError(el, message) {
  el.textContent = message;
  el.hidden = !message;
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const state = {
  search: '',
  filter: 'active',
  sort: 'hireDate',
};

/* ------------------------------ 잠금 화면 ------------------------------ */

const SESSION_UNLOCK = 'cozian.hr.unlocked';

function initLock() {
  const settings = store.getSettings();
  const unlocked = sessionStorage.getItem(SESSION_UNLOCK) === '1';

  if (!settings.lockEnabled || unlocked) {
    unlock();
    return;
  }
  $('#lockScreen').hidden = false;
  $('#lockInput').focus();

  $('#lockForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const value = $('#lockInput').value;
    if (value === store.getSettings().passcode) {
      try { sessionStorage.setItem(SESSION_UNLOCK, '1'); } catch { /* 시크릿 모드 */ }
      unlock();
    } else {
      $('#lockError').hidden = false;
      $('#lockInput').value = '';
      $('#lockInput').focus();
    }
  });
}

function unlock() {
  $('#lockScreen').hidden = true;
  $('#app').hidden = false;
  render();
}

/* ------------------------------ 렌더링 ------------------------------ */

/** 화면에 쓸 직원 목록 (요약 포함, 검색/필터/정렬 적용). */
function visibleEmployees() {
  const now = today();
  const rows = store.listEmployees()
    .map((emp) => ({ emp, sum: summarizeEmployee(emp, now) }))
    .filter(({ sum }) => sum !== null);

  const q = state.search.trim().toLowerCase();
  const filtered = rows.filter(({ emp }) => {
    if (state.filter === 'active' && !emp.active) return false;
    if (state.filter === 'inactive' && emp.active) return false;
    if (!q) return true;
    return [emp.name, emp.department, emp.position, emp.employeeNo]
      .join(' ').toLowerCase().includes(q);
  });

  const collator = new Intl.Collator('ko');
  filtered.sort((a, b) => {
    switch (state.sort) {
      case 'name': return collator.compare(a.emp.name, b.emp.name);
      case 'remaining': return a.sum.current.remaining - b.sum.current.remaining;
      case 'renewal': return a.sum.daysUntilRenewal - b.sum.daysUntilRenewal;
      default: return a.emp.hireDate < b.emp.hireDate ? -1 : a.emp.hireDate > b.emp.hireDate ? 1 : 0;
    }
  });
  return filtered;
}

function render() {
  $('#companyTitle').textContent = `${store.getSettings().companyName} 직원 연차 관리`;
  $('#todayLabel').textContent = `오늘 ${fmtDate(today())}`;
  const rows = visibleEmployees();
  renderStats(rows);
  renderRenewals(rows);
  renderTable(rows);
}

function renderStats(rows) {
  const active = rows.filter(({ emp }) => emp.active);
  const totalRemaining = active.reduce((n, { sum }) => n + sum.current.remaining, 0);
  const totalUsed = active.reduce((n, { sum }) => n + sum.current.used, 0);
  const soon = active.filter(({ sum }) => sum.daysUntilRenewal <= 30).length;

  const cards = [
    { label: '표시 중인 직원', value: rows.length, unit: '명', cls: '' },
    { label: '이번 연차연도 총 사용', value: fmtDays(totalUsed), unit: '일', cls: 'stat--warn' },
    { label: '총 잔여 연차', value: fmtDays(totalRemaining), unit: '일', cls: 'stat--ok' },
    { label: '30일 내 갱신 예정', value: soon, unit: '명', cls: 'stat--brand' },
  ];

  $('#stats').innerHTML = cards.map((c) => `
    <div class="stat ${c.cls}">
      <div class="stat__label">${c.label}</div>
      <div class="stat__value">${c.value}<span class="stat__unit">${c.unit}</span></div>
    </div>
  `).join('');
}

function renderRenewals(rows) {
  const soon = rows
    .filter(({ emp, sum }) => emp.active && sum.daysUntilRenewal <= 30)
    .sort((a, b) => a.sum.daysUntilRenewal - b.sum.daysUntilRenewal);

  $('#renewalPanel').hidden = soon.length === 0;
  $('#renewalList').innerHTML = soon.map(({ emp, sum }) => `
    <span class="chip">${escapeHTML(emp.name)} · ${fmtShort(sum.renewalDate)}
      (D-${sum.daysUntilRenewal}) → ${sum.current.index + 2}년차</span>
  `).join('');
}

function remainingClass(remaining, total) {
  if (remaining <= 0) return 'remain-none';
  if (total > 0 && remaining / total <= 0.25) return 'remain-low';
  return 'remain-ok';
}

function renderTable(rows) {
  const body = $('#employeeBody');
  $('#emptyState').hidden = rows.length > 0;
  $('#employeeTable').hidden = rows.length === 0;

  body.innerHTML = rows.map(({ emp, sum }) => {
    const cur = sum.current;
    const d = sum.daysUntilRenewal;
    const renewBadge = d <= 30
      ? `<span class="badge badge--soon">D-${d}</span>`
      : `<span class="muted mono">D-${d}</span>`;
    const statusBadge = emp.active ? '' : '<span class="badge badge--off">퇴사</span>';
    const firstYearBadge = cur.index === 0 ? '<span class="badge badge--new">1년 미만</span>' : '';

    return `
      <tr data-id="${emp.id}">
        <td class="person-cell">
          <div class="person">
            <div class="avatar">${escapeHTML(initials(emp.name))}</div>
            <div>
              <div class="person__name">${escapeHTML(emp.name)} ${statusBadge}</div>
              <div class="person__meta">${escapeHTML(
                [emp.department, emp.position, emp.employeeNo].filter(Boolean).join(' · ') || '-'
              )}</div>
            </div>
          </div>
        </td>
        <td class="mono" data-label="입사일">${escapeHTML(emp.hireDate)}</td>
        <td data-label="근속">${escapeHTML(sum.serviceLabel)}<span class="muted">${sum.nthYear}년차 ${firstYearBadge}</span></td>
        <td class="mono muted" data-label="연차 연도">${toISO(cur.start)} ~ ${toISO(cur.end)}</td>
        <td class="num mono" data-label="부여">${fmtDays(cur.total)}${cur.adjusted ? `<span class="muted">기본 ${fmtDays(cur.granted)} ${cur.adjusted > 0 ? '+' : ''}${fmtDays(cur.adjusted)}</span>` : ''}</td>
        <td class="num mono" data-label="사용">${fmtDays(cur.used)}</td>
        <td class="num mono big ${remainingClass(cur.remaining, cur.total)}" data-label="잔여">${fmtDays(cur.remaining)}</td>
        <td data-label="갱신까지">${toISO(sum.renewalDate)} ${renewBadge}</td>
        <td class="actions-col" data-label="관리">
          <span class="row-actions">
            <button class="btn btn--sm btn--primary" data-action="use">차감</button>
            <button class="btn btn--sm" data-action="detail">상세</button>
            <button class="btn btn--sm" data-action="edit">수정</button>
            <button class="btn btn--sm btn--danger" data-action="delete">삭제</button>
          </span>
        </td>
      </tr>`;
  }).join('');
}

/* --------------------------- 직원 추가/수정 --------------------------- */

const employeeModal = $('#employeeModal');
const employeeForm = $('#employeeForm');

function openEmployeeModal(employee = null) {
  showFormError($('#employeeFormError'), '');
  employeeForm.reset();
  $('#employeeModalTitle').textContent = employee ? '직원 정보 수정' : '직원 추가';
  employeeForm.elements.id.value = employee?.id || '';
  employeeForm.elements.name.value = employee?.name || '';
  employeeForm.elements.employeeNo.value = employee?.employeeNo || '';
  employeeForm.elements.department.value = employee?.department || '';
  employeeForm.elements.position.value = employee?.position || '';
  employeeForm.elements.hireDate.value = employee?.hireDate || '';
  employeeForm.elements.active.value = employee ? String(employee.active) : 'true';
  employeeForm.elements.memo.value = employee?.memo || '';
  employeeModal.showModal();
}

employeeForm.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;      // 취소는 그대로 닫힘

  const f = employeeForm.elements;
  const name = f.name.value.trim();
  const hireDate = f.hireDate.value.trim();

  if (!name) return blockSubmit(e, '#employeeFormError', '이름을 입력하세요.');
  if (!parseDate(hireDate)) return blockSubmit(e, '#employeeFormError', '입사일을 올바르게 선택하세요.');
  if (parseDate(hireDate) > today()) {
    return blockSubmit(e, '#employeeFormError', '입사일이 오늘보다 미래일 수 없습니다.');
  }

  store.upsertEmployee({
    id: f.id.value || undefined,
    name,
    employeeNo: f.employeeNo.value.trim(),
    department: f.department.value.trim(),
    position: f.position.value.trim(),
    hireDate,
    active: f.active.value === 'true',
    memo: f.memo.value.trim(),
  });
  toast(f.id.value ? '직원 정보를 수정했습니다.' : '직원을 추가했습니다.');
  render();
});

/** 검증 실패 시 모달을 닫지 않고 오류만 보여준다. */
function blockSubmit(event, errorSel, message) {
  event.preventDefault();
  showFormError($(errorSel), message);
}

/* ------------------------------ 연차 차감 ------------------------------ */

const leaveModal = $('#leaveModal');
const leaveForm = $('#leaveForm');

function openLeaveModal(employee) {
  showFormError($('#leaveFormError'), '');
  leaveForm.reset();
  leaveForm.elements.employeeId.value = employee.id;
  leaveForm.elements.date.value = toISO(today());
  leaveForm.elements.days.value = '1';
  leaveForm.elements.type.value = '연차';
  $('#leaveModalWho').textContent =
    `${employee.name} · 입사일 ${employee.hireDate}`;
  updateLeaveHint();
  leaveModal.showModal();
}

/** 선택한 사용일이 속한 연차 연도의 잔여를 보여준다. */
function updateLeaveHint() {
  const empId = leaveForm.elements.employeeId.value;
  const employee = store.getEmployee(empId);
  const hint = $('#leaveBalanceHint');
  if (!employee) return;

  const date = parseDate(leaveForm.elements.date.value);
  if (!date) {
    hint.innerHTML = '사용일을 선택하면 해당 연차 연도의 잔여가 표시됩니다.';
    return;
  }
  const hire = parseDate(employee.hireDate);
  if (date < hire) {
    hint.className = 'callout callout--warn';
    hint.innerHTML = `⚠️ 입사일(${employee.hireDate}) 이전 날짜입니다.`;
    return;
  }
  const index = completedYears(hire, date);
  const y = summarizeLeaveYear(employee, index, today());
  const requested = Number(leaveForm.elements.days.value) || 0;
  const after = round2(y.remaining - requested);

  hint.className = after < 0 ? 'callout callout--warn' : 'callout';
  hint.innerHTML = `
    적용 연차 연도: <b>${index + 1}년차</b> (${toISO(y.start)} ~ ${toISO(y.end)})<br />
    부여 <b>${fmtDays(y.total)}일</b> · 사용 <b>${fmtDays(y.used)}일</b> ·
    잔여 <b>${fmtDays(y.remaining)}일</b>
    → 차감 후 <b>${fmtDays(after)}일</b>
    ${after < 0 ? '<br />⚠️ 잔여 연차를 초과합니다. 그래도 등록할 수 있습니다.' : ''}`;
}

$('#leaveType').addEventListener('change', (e) => {
  const days = e.target.selectedOptions[0]?.dataset.days;
  if (days) leaveForm.elements.days.value = days;
  updateLeaveHint();
});
leaveForm.elements.date.addEventListener('change', updateLeaveHint);
leaveForm.elements.days.addEventListener('input', updateLeaveHint);

leaveForm.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;

  const f = leaveForm.elements;
  const employee = store.getEmployee(f.employeeId.value);
  if (!employee) return blockSubmit(e, '#leaveFormError', '직원을 찾을 수 없습니다.');

  const date = parseDate(f.date.value);
  const days = Number(f.days.value);

  if (!date) return blockSubmit(e, '#leaveFormError', '사용일을 올바르게 선택하세요.');
  if (date < parseDate(employee.hireDate)) {
    return blockSubmit(e, '#leaveFormError', '입사일 이전 날짜는 등록할 수 없습니다.');
  }
  if (!(days > 0)) return blockSubmit(e, '#leaveFormError', '차감 일수는 0보다 커야 합니다.');

  store.addLeave(employee.id, {
    date: f.date.value,
    days,
    type: f.type.value,
    reason: f.reason.value.trim(),
  });
  toast(`${employee.name} 연차 ${fmtDays(days)}일을 차감했습니다.`);
  render();
});

/* ---------------------------- 연차 수동 조정 ---------------------------- */

const adjustModal = $('#adjustModal');
const adjustForm = $('#adjustForm');

function openAdjustModal(employee) {
  showFormError($('#adjustFormError'), '');
  adjustForm.reset();
  adjustForm.elements.employeeId.value = employee.id;
  adjustForm.elements.date.value = toISO(today());
  adjustForm.elements.days.value = '1';
  $('#adjustModalWho').textContent = `${employee.name} · 입사일 ${employee.hireDate}`;
  adjustModal.showModal();
}

adjustForm.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;

  const f = adjustForm.elements;
  const employee = store.getEmployee(f.employeeId.value);
  if (!employee) return blockSubmit(e, '#adjustFormError', '직원을 찾을 수 없습니다.');

  const date = parseDate(f.date.value);
  const days = Number(f.days.value);

  if (!date) return blockSubmit(e, '#adjustFormError', '적용일을 올바르게 선택하세요.');
  if (date < parseDate(employee.hireDate)) {
    return blockSubmit(e, '#adjustFormError', '입사일 이전 날짜는 등록할 수 없습니다.');
  }
  if (!days) return blockSubmit(e, '#adjustFormError', '조정 일수는 0이 될 수 없습니다.');
  if (!f.reason.value.trim()) return blockSubmit(e, '#adjustFormError', '사유를 입력하세요.');

  store.addAdjustment(employee.id, {
    date: f.date.value,
    days,
    type: '조정',
    reason: f.reason.value.trim(),
  });
  toast(`연차를 ${days > 0 ? '+' : ''}${fmtDays(days)}일 조정했습니다.`);
  render();
  if (detailModal.open) openDetailModal(store.getEmployee(employee.id));
});

/* ------------------------------ 직원 상세 ------------------------------ */

const detailModal = $('#detailModal');

function openDetailModal(employee) {
  const sum = summarizeEmployee(employee, today());
  if (!sum) return;

  $('#detailTitle').textContent =
    `${employee.name} ${[employee.department, employee.position].filter(Boolean).join(' ')}`.trim();

  const cur = sum.current;
  const cells = [
    ['입사일', employee.hireDate],
    ['근속', sum.serviceLabel],
    ['현재', `${sum.nthYear}년차`],
    ['부여', `${fmtDays(cur.total)}일`],
    ['사용', `${fmtDays(cur.used)}일`],
    ['잔여', `${fmtDays(cur.remaining)}일`],
    ['다음 갱신', `${toISO(sum.renewalDate)} (D-${sum.daysUntilRenewal})`],
  ];

  const head = `
    <div class="detail-grid">
      ${cells.map(([label, value]) => `
        <div class="detail-cell">
          <div class="detail-cell__label">${label}</div>
          <div class="detail-cell__value">${escapeHTML(value)}</div>
        </div>`).join('')}
    </div>
    ${employee.memo ? `<p class="muted">메모: ${escapeHTML(employee.memo)}</p>` : ''}
    <div class="stack" style="flex-direction:row;margin-bottom:16px">
      <button class="btn btn--primary btn--sm" data-detail-action="use">연차 차감</button>
      <button class="btn btn--sm" data-detail-action="adjust">연차 수동 조정</button>
    </div>`;

  const years = sum.history.map((y) => {
    const records = [
      ...y.leaves.map((r) => ({ ...r, kind: 'leave' })),
      ...y.adjustments.map((r) => ({ ...r, kind: 'adjust' })),
    ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    const items = records.length
      ? records.map((r) => `
          <li class="record">
            <span class="record__date mono">${escapeHTML(r.date)}</span>
            <span class="record__type badge">${escapeHTML(r.kind === 'adjust' ? '조정' : r.type)}</span>
            <span class="record__reason">${escapeHTML(r.reason || '')}</span>
            <span class="record__days ${r.kind === 'adjust'
              ? (r.days >= 0 ? 'record__days--plus' : 'record__days--minus')
              : 'record__days--minus'}">
              ${r.kind === 'adjust'
                ? `${r.days >= 0 ? '+' : ''}${fmtDays(r.days)}일`
                : `-${fmtDays(r.days)}일`}
            </span>
            <button class="btn btn--sm btn--danger"
                    data-remove="${r.kind}" data-record-id="${r.id}">삭제</button>
          </li>`).join('')
      : '<li class="record-empty">기록 없음</li>';

    return `
      <div class="year-block ${y.index === cur.index ? 'year-block--current' : ''}">
        <div class="year-head">
          <div>
            <div class="year-head__title">
              ${y.index + 1}년차 ${y.index === cur.index ? '<span class="badge badge--new">현재</span>' : ''}
            </div>
            <div class="year-head__range">${toISO(y.start)} ~ ${toISO(y.end)}</div>
          </div>
          <div class="year-head__nums">
            부여 <b>${fmtDays(y.total)}</b>일
            ${y.adjusted ? `<span class="muted">(기본 ${fmtDays(y.granted)} ${y.adjusted > 0 ? '+' : ''}${fmtDays(y.adjusted)})</span>` : ''}
            · 사용 <b>${fmtDays(y.used)}</b>일
            · 잔여 <b class="${remainingClass(y.remaining, y.total)}">${fmtDays(y.remaining)}</b>일
          </div>
        </div>
        <ul class="record-list">${items}</ul>
      </div>`;
  }).join('');

  $('#detailContent').innerHTML = head + years;
  $('#detailContent').dataset.employeeId = employee.id;
  if (!detailModal.open) detailModal.showModal();
}

$('#detailContent').addEventListener('click', (e) => {
  const employeeId = $('#detailContent').dataset.employeeId;
  const employee = store.getEmployee(employeeId);
  if (!employee) return;

  const actionBtn = e.target.closest('[data-detail-action]');
  if (actionBtn) {
    if (actionBtn.dataset.detailAction === 'use') openLeaveModal(employee);
    else openAdjustModal(employee);
    return;
  }

  const removeBtn = e.target.closest('[data-remove]');
  if (!removeBtn) return;
  const { remove, recordId } = removeBtn.dataset;
  if (!confirm('이 기록을 삭제할까요? 삭제하면 잔여 연차가 다시 계산됩니다.')) return;

  if (remove === 'adjust') store.removeAdjustment(employeeId, recordId);
  else store.removeLeave(employeeId, recordId);

  toast('기록을 삭제했습니다.');
  render();
  openDetailModal(store.getEmployee(employeeId));
});

/* ------------------------------ 표 액션 ------------------------------ */

$('#employeeBody').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.closest('tr')?.dataset.id;
  const employee = store.getEmployee(id);
  if (!employee) return;

  switch (btn.dataset.action) {
    case 'use': openLeaveModal(employee); break;
    case 'detail': openDetailModal(employee); break;
    case 'edit': openEmployeeModal(employee); break;
    case 'delete':
      if (confirm(`${employee.name} 직원을 삭제할까요?\n연차 사용 기록도 함께 삭제되며 되돌릴 수 없습니다.`)) {
        store.removeEmployee(id);
        toast('직원을 삭제했습니다.');
        render();
      }
      break;
  }
});

/* ------------------------------ 검색/필터 ------------------------------ */

$('#search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
$('#filterActive').addEventListener('change', (e) => { state.filter = e.target.value; render(); });
$('#sortBy').addEventListener('change', (e) => { state.sort = e.target.value; render(); });

/* ------------------------------ 데이터 ------------------------------ */

const dataModal = $('#dataModal');
$('#btnData').addEventListener('click', () => dataModal.showModal());
$$('[data-close-data]').forEach((b) => b.addEventListener('click', () => dataModal.close()));
$$('[data-close-detail]').forEach((b) => b.addEventListener('click', () => detailModal.close()));

const stamp = () => toISO(today());

$('#btnExportJSON').addEventListener('click', () => {
  downloadFile(`연차관리_백업_${stamp()}.json`, store.exportJSON(), 'application/json');
  toast('백업 파일을 내려받았습니다.');
});

/** Excel 이 UTF-8 로 열도록 BOM 을 붙인다. */
function toCSV(rows) {
  const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + rows.map((r) => r.map(escape).join(',')).join('\r\n');
}

$('#btnExportCSV').addEventListener('click', () => {
  const now = today();
  const rows = [[
    '이름', '사번', '부서', '직급', '입사일', '재직상태', '근속',
    '연차연도', '연차연도 시작', '연차연도 종료',
    '기본부여', '조정', '총부여', '사용', '잔여', '다음갱신일',
  ]];
  for (const emp of store.listEmployees()) {
    const sum = summarizeEmployee(emp, now);
    if (!sum) continue;
    const c = sum.current;
    rows.push([
      emp.name, emp.employeeNo, emp.department, emp.position, emp.hireDate,
      emp.active ? '재직' : '퇴사', sum.serviceLabel,
      `${c.index + 1}년차`, toISO(c.start), toISO(c.end),
      c.granted, c.adjusted, c.total, c.used, c.remaining, toISO(sum.renewalDate),
    ]);
  }
  downloadFile(`연차현황_${stamp()}.csv`, toCSV(rows), 'text/csv');
  toast('현황표를 내려받았습니다.');
});

$('#btnExportLeaveCSV').addEventListener('click', () => {
  const rows = [['이름', '사번', '부서', '입사일', '구분', '일자', '일수', '종류', '사유']];
  for (const emp of store.listEmployees()) {
    const all = [
      ...emp.leaves.map((r) => ({ ...r, kind: '사용' })),
      ...emp.adjustments.map((r) => ({ ...r, kind: '조정' })),
    ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const r of all) {
      rows.push([
        emp.name, emp.employeeNo, emp.department, emp.hireDate,
        r.kind, r.date, r.kind === '사용' ? -r.days : r.days, r.type, r.reason,
      ]);
    }
  }
  downloadFile(`연차사용내역_${stamp()}.csv`, toCSV(rows), 'text/csv');
  toast('사용 내역을 내려받았습니다.');
});

$('#importFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const mode = $('#importMode').value;
  const label = mode === 'replace' ? '기존 데이터를 모두 지우고 교체합니다.' : '기존 데이터에 합칩니다.';
  if (!confirm(`${file.name}\n${label}\n계속할까요?`)) {
    e.target.value = '';
    return;
  }
  try {
    store.importJSON(await file.text(), mode);
    toast('데이터를 가져왔습니다.');
    dataModal.close();
    render();
  } catch (err) {
    alert(`가져오기에 실패했습니다.\n${err.message}`);
  } finally {
    e.target.value = '';
  }
});

$('#btnResetAll').addEventListener('click', () => {
  if (!confirm('모든 직원과 연차 기록을 삭제합니다. 되돌릴 수 없습니다.\n계속할까요?')) return;
  if (!confirm('정말 삭제할까요? 먼저 백업을 내려받는 것을 권장합니다.')) return;
  store.resetAll();
  toast('전체 데이터를 삭제했습니다.');
  dataModal.close();
  render();
});

/* ------------------------------ 설정 ------------------------------ */

const settingsModal = $('#settingsModal');
const settingsForm = $('#settingsForm');

$('#btnSettings').addEventListener('click', () => {
  const s = store.getSettings();
  settingsForm.elements.companyName.value = s.companyName;
  settingsForm.elements.passcode.value = s.passcode;
  settingsForm.elements.lockEnabled.checked = s.lockEnabled;
  settingsModal.showModal();
});

settingsForm.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  const f = settingsForm.elements;
  store.saveSettings({
    companyName: f.companyName.value.trim() || '코지안',
    passcode: f.passcode.value || '0000',
    lockEnabled: f.lockEnabled.checked,
  });
  toast('설정을 저장했습니다.');
  render();
});

/* ------------------------------ 시작 ------------------------------ */

$('#btnAddEmployee').addEventListener('click', () => openEmployeeModal());

// 자정을 넘겨 창을 계속 열어둔 경우에도 갱신일/근속이 맞도록 다시 그린다.
let lastRenderedDay = toISO(today());
setInterval(() => {
  const now = toISO(today());
  if (now !== lastRenderedDay) {
    lastRenderedDay = now;
    render();
  }
}, 60_000);

initLock();
