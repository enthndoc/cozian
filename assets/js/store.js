/**
 * 데이터 저장소.
 *
 * Netlify 정적 호스팅이라 서버가 없으므로 브라우저 localStorage 에 저장한다.
 * 기기/브라우저 단위로 데이터가 남으므로, 백업과 다른 기기 이전은
 * JSON 내보내기/가져오기로 처리한다.
 */

const STORAGE_KEY = 'cozian.hr.v1';
const SCHEMA_VERSION = 1;

const DEFAULT_DATA = {
  version: SCHEMA_VERSION,
  settings: {
    companyName: '코지안',
    passcode: '0000',
    lockEnabled: true,
  },
  employees: [],
};

export function newId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 저장된 값이 깨져 있어도 앱이 죽지 않도록 항상 형태를 맞춰 돌려준다. */
function normalize(raw) {
  const data = {
    ...DEFAULT_DATA,
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  data.version = SCHEMA_VERSION;
  data.settings = { ...DEFAULT_DATA.settings, ...(data.settings || {}) };
  data.employees = Array.isArray(data.employees) ? data.employees.map(normalizeEmployee) : [];
  return data;
}

function normalizeEmployee(emp) {
  return {
    id: emp?.id || newId('emp'),
    name: String(emp?.name ?? '').trim(),
    employeeNo: String(emp?.employeeNo ?? '').trim(),
    department: String(emp?.department ?? '').trim(),
    position: String(emp?.position ?? '').trim(),
    hireDate: String(emp?.hireDate ?? '').trim(),
    active: emp?.active !== false,
    memo: String(emp?.memo ?? ''),
    leaves: Array.isArray(emp?.leaves) ? emp.leaves.map(normalizeRecord) : [],
    adjustments: Array.isArray(emp?.adjustments) ? emp.adjustments.map(normalizeRecord) : [],
  };
}

function normalizeRecord(rec) {
  return {
    id: rec?.id || newId('rec'),
    date: String(rec?.date ?? '').trim(),
    days: Number(rec?.days) || 0,
    type: String(rec?.type ?? '연차'),
    reason: String(rec?.reason ?? ''),
    createdAt: rec?.createdAt || new Date().toISOString(),
  };
}

let cache = null;

export function load() {
  if (cache) return cache;
  let raw = null;
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (text) raw = JSON.parse(text);
  } catch (err) {
    console.warn('저장된 데이터를 읽지 못했습니다. 초기값으로 시작합니다.', err);
  }
  cache = normalize(raw);
  return cache;
}

export function save(data = cache) {
  cache = normalize(data);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch (err) {
    console.error('저장에 실패했습니다.', err);
    alert('데이터 저장에 실패했습니다. 브라우저 저장공간이 가득 찼거나 시크릿 모드일 수 있습니다.');
  }
  return cache;
}

/** load → 수정 → save 를 한 번에. */
export function update(mutator) {
  const data = load();
  mutator(data);
  return save(data);
}

/* ------------------------------ 직원 ------------------------------ */

export function listEmployees() {
  return load().employees;
}

export function getEmployee(id) {
  return load().employees.find((e) => e.id === id) || null;
}

export function upsertEmployee(employee) {
  let saved;
  update((data) => {
    const next = normalizeEmployee(employee);
    const i = data.employees.findIndex((e) => e.id === next.id);
    if (i >= 0) {
      // 기존 사용/조정 기록은 폼에서 넘어오지 않으므로 유지한다.
      next.leaves = data.employees[i].leaves;
      next.adjustments = data.employees[i].adjustments;
      data.employees[i] = next;
    } else {
      data.employees.push(next);
    }
    saved = next;
  });
  return saved;
}

export function removeEmployee(id) {
  update((data) => {
    data.employees = data.employees.filter((e) => e.id !== id);
  });
}

/* --------------------------- 연차 기록 --------------------------- */

export function addLeave(employeeId, record) {
  update((data) => {
    const emp = data.employees.find((e) => e.id === employeeId);
    if (emp) emp.leaves.push(normalizeRecord({ ...record, id: newId('lv') }));
  });
}

export function removeLeave(employeeId, recordId) {
  update((data) => {
    const emp = data.employees.find((e) => e.id === employeeId);
    if (emp) emp.leaves = emp.leaves.filter((r) => r.id !== recordId);
  });
}

export function addAdjustment(employeeId, record) {
  update((data) => {
    const emp = data.employees.find((e) => e.id === employeeId);
    if (emp) emp.adjustments.push(normalizeRecord({ ...record, id: newId('adj') }));
  });
}

export function removeAdjustment(employeeId, recordId) {
  update((data) => {
    const emp = data.employees.find((e) => e.id === employeeId);
    if (emp) emp.adjustments = emp.adjustments.filter((r) => r.id !== recordId);
  });
}

/* ---------------------------- 설정 ---------------------------- */

export function getSettings() {
  return load().settings;
}

export function saveSettings(patch) {
  update((data) => {
    data.settings = { ...data.settings, ...patch };
  });
}

/* -------------------------- 백업 / 복원 -------------------------- */

export function exportJSON() {
  return JSON.stringify(load(), null, 2);
}

/** 가져오기. mode 'replace' 는 전체 교체, 'merge' 는 사번/이름 기준 합치기. */
export function importJSON(text, mode = 'replace') {
  const parsed = JSON.parse(text);
  if (!parsed || !Array.isArray(parsed.employees)) {
    throw new Error('직원 목록이 없는 파일입니다.');
  }
  const incoming = normalize(parsed);

  if (mode === 'replace') {
    cache = incoming;
    return save(incoming);
  }

  return update((data) => {
    for (const emp of incoming.employees) {
      const key = (e) => `${e.employeeNo}|${e.name}|${e.hireDate}`;
      const i = data.employees.findIndex((e) => key(e) === key(emp));
      if (i >= 0) data.employees[i] = { ...emp, id: data.employees[i].id };
      else data.employees.push(emp);
    }
  });
}

/** 테스트/초기화용. */
export function resetAll() {
  cache = normalize(null);
  return save(cache);
}
