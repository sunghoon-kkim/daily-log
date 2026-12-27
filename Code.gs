// ============================================
// 일일 활동 기록 캘린더 - Google Sheets 연동 + AI 백엔드 (Gemini 버전, 팀 공유/사번별 로그인)
// ============================================

const USERS_SHEET_NAME = "Users";           // 사번별 계정과 프로필(이름/소속/설정 등)을 저장하는 시트 (한 행 = 한 사람)
const RECORDS_SHEET_NAME = "Records";       // 일일 기록(records)만 사번+연월 단위로 저장하는 시트 (한 행 = 한 사람의 한 달)
const LARGE_FIELDS_SHEET_NAME = "ProfileLargeFields"; // 흐름도/메모장/절감과제/정비계획처럼 계속 커질 수 있는 필드를 Users 시트 프로필 셀 밖으로 따로 저장하는 시트 (한 행 = 한 사람의 한 필드)
// Users 시트 프로필 JSON 셀에는 5만자 제한이 있음(records가 예전에 이 문제로 Records 시트로
// 분리됐던 것과 같은 이유). 이 필드들은 흐름도를 여러 개 만들거나 메모장을 여러 개 쓰는 등
// 내용이 계속 쌓일 수 있어서 같은 문제가 재발하지 않도록 여기 나열된 것만 LARGE_FIELDS_SHEET_NAME으로 분리 저장함
// recordRevisions: 활동기록 날짜·카테고리별 수정 이력(되돌리기용). 프론트가 전체 크기를 2만자 이내로 제한해서 보냄
// events/todo/dateCategoryBoxHeights/hiddenCategoriesByDate/dateCategoryOrder: 날짜가 지날수록 계속 쌓이는 값이라
// 프로필 셀에 두면 1~2년 뒤 5만자를 넘겨 저장이 통째로 막힐 수 있어서 함께 분리함
// inventoryItems: 재고 품목마다 입출고 기록이 계속 쌓이므로 처음부터 분리 저장함
// evalDraft: 종합평가 초안(카드 내용·인수인계서 입력)이라 분량이 커질 수 있어서 처음부터 분리 저장함
const LARGE_FIELD_KEYS = ['waterFlowDiagrams', 'freeNotesPages', 'savingsProjects', 'maintenanceSchedule', 'inventoryItems', 'categoryImages', 'monthlyFeedbacks', 'recordRevisions',
  'evalDraft', 'events', 'todo', 'dateCategoryBoxHeights', 'hiddenCategoriesByDate', 'dateCategoryOrder'];
// 구글 시트는 셀 하나에 5만자까지만 들어감. 넘기면 setValues가 예외를 던져 저장 전체가 실패하므로,
// 한 달치 기록/대용량 필드는 CELL_SAFE_MAX_CHARS 단위로 여러 행에 나눠 저장하고(여유분 확보),
// 나눌 수 없는 프로필 셀은 쓰기 전에 CELL_MAX_CHARS를 넘는지 먼저 검사함
const CELL_MAX_CHARS = 50000;
const CELL_SAFE_MAX_CHARS = 45000;
// records를 Users 시트 셀 하나에 전부 담으면 몇 년 쌓였을 때 셀당 5만자 제한에 걸릴 수 있어서
// 이 시트로 따로 분리했음. 한 행이 "한 사람의 한 달"이라 아무리 오래 써도 셀 크기가 안 커짐.
const TEAM_REPORTS_SHEET_NAME = "TeamReports"; // (레거시) 예전 하루 단위 자유 텍스트 팀 보고 시트. 주간 보고로 개편된 뒤로는 더 이상 새로 쓰지 않고, 과거 기록 조회/계정 삭제 시 정리 용도로만 남겨둠
const TEAM_WEEKLY_REPORTS_SHEET_NAME = "TeamWeeklyReports"; // 팀 보고(주간, 제출 대상 지정) 저장 시트 - 한 행 = 한 사람의 한 주치 제출본
const LEGACY_DATA_SHEET_NAME = "AppData";   // 예전 1인용 버전에서 쓰던 시트 (이전용으로만 참조)
const READABLE_SHEET_PREFIX = "일일기록_";  // 사람이 보기 편한 날짜별 표 (사번별로 시트가 따로 생김)
const BACKUP_SHEET_NAME = "AppData_백업";   // 저장 직전 상태를 자동 백업해두는 시트 (사번별 최근 BACKUP_MAX_PER_USER개 유지)
// 자동저장은 입력할 때마다 일어나서, 매번 백업하면 전체 공용 30줄이 몇 분 만에 밀려나 되돌릴 시점이 남지 않았음.
// 그래서 사번별로 BACKUP_WINDOW_SECONDS 동안은 같은 달을 한 번만 백업하고(그 구간의 "직전 상태"), 사번별로 따로 보관함
const BACKUP_WINDOW_SECONDS = 3600;
const BACKUP_MAX_PER_USER = 30;
const BACKUP_MAX_TOTAL_ROWS = 3000;
const LAST_LOGIN_REFRESH_MS = 12 * 60 * 60 * 1000; // 마지막 로그인 시각은 이 간격이 지났을 때만 다시 씀
const GEMINI_MODEL = "gemini-3.6-flash";    // 안정적인 기본 Flash 모델 (gemini-2.5-flash는 신규 사용자에게 더 이상 제공되지 않아 변경함)
// 월별 피드백(생성·수정 요청)만 무료 등급 중 가장 최신·고성능인 Gemini 4 Hydrogen을 씀(기본 추론 high).
// 무료 한도 초과 등으로 실패하면 GEMINI_MODEL로 자동 대체함
const GEMINI_FEEDBACK_MODEL = "gemini-4-hydrogen";

// 사번은 현재 회사 기준 숫자 7자리. 프론트엔드(index.html)의 EMPLOYEE_ID_PATTERN과 동일하게 유지할 것
const EMPLOYEE_ID_PATTERN = /^\d{7}$/;
const EMPLOYEE_ID_INVALID_MESSAGE = "사번은 숫자 7자리입니다. 7자리보다 짧거나 길면 올바른 사번이 아닙니다.";

// 이 사번으로 로그인한 사람만 관리자 API(계정 목록/삭제/비밀번호 초기화)를 쓸 수 있음.
// 저장소가 공개돼 있어서 프론트엔드(script.js)에는 이 값을 더 이상 상수로 두지 않음 - 프론트는
// 로그인/불러오기 응답의 isAdmin 플래그로 화면 표시만 하고, 실제 권한 검증은 항상 여기 서버에서만 함.
// 기본값 9999999는 공개 저장소에 이미 노출돼 있으므로, 관리자 사번을 바꾸고 싶으면 Users 시트의 관리자
// 행 사번을 고친 뒤 스크립트 속성 ADMIN_EMPLOYEE_ID에 새 사번을 넣으면 됨(코드 수정 없이 적용)
const ADMIN_EMPLOYEE_ID = PropertiesService.getScriptProperties().getProperty('ADMIN_EMPLOYEE_ID') || "9999999";

// 휴지통에 있는 계정을 이 기간(일) 넘게 두면 다음 관리자 목록 조회 때 완전히 삭제됨
const TRASH_RETENTION_DAYS = 7;

// 로그인 실패가 이 횟수에 도달하면 계정을 잠금. 사번이 숫자 7자리 규칙이라 동료 사번을 알아내기
// 쉬운 편이라, 영구 잠금이 아니라 일정 시간이 지나면 자동으로 풀리게 해서 장난 삼아 남의 계정을
// 잠가버리는 것과 그로 인한 관리자 문의 폭증을 막음
const LOGIN_FAIL_LIMIT = 5;
const LOGIN_LOCK_MINUTES = 15;

// 로그인 외 경로(불러오기/저장/비밀번호 변경/관리자·팀 보고 등)의 비밀번호 확인 실패 제한.
// checkPasswordHash 참고 - 이 시간 안에 이 횟수만큼 틀리면 로그인 외 경로를 잠시 막음
const AUTH_FAIL_LIMIT = 10;
const AUTH_FAIL_WINDOW_SECONDS = 15 * 60;
const AUTH_FAIL_CACHE_PREFIX = "authFail:";

const AI_ACTIONS = [
  "summarize", "revise", "dailySummary", "weeklySummary", "goalDraftAll", "goalRevise",
  "trendAnalysis", "trendRevise", "askLogPlan", "askLog", "gaugeRead",
  "evalDraft", "evalRevise", "evalScript"
];

// 프로필 JSON 중 서버(관리자 기능·로그인 처리)만 바꿀 수 있는 필드. handleSaveState는 클라이언트가
// 보낸 값을 무시하고 항상 기존 서버 값을 유지함 - 새 서버 관리 필드를 만들면 반드시 여기 추가할 것
const SERVER_MANAGED_PROFILE_KEYS = [
  "deletedAt", "disabled", "disabledReason", "isTeamLead", "teamReportRole",
  "pending", "requestedAt", "disabledFeatures", "lastLoginAt",
  "failedLoginCount", "lockedAt", "passwordResetRequestedAt", "mustChangePassword"
];
// 로그인/불러오기 응답에만 실어 보내는 표시용 필드. 클라이언트가 되돌려 보내도 저장하지 않음
const RESPONSE_ONLY_PROFILE_KEYS = ["isAdmin", "largeFieldKeys", "supportsPartialSave", "supportsPostAuth", "supportsVersionCheck", "supportsEvalDraft"];

// 이 기간(일) 넘게 로그인하지 않은 계정은 autoDisableInactiveAccounts()가 자동으로 비활성화함.
// (관리자 계정, 이미 비활성화/휴지통/승인대기 상태인 계정은 대상에서 제외)
const AUTO_DISABLE_INACTIVE_DAYS = 5;

// ===== 비밀번호 저장 방식 =====
// 프론트는 sha256(비밀번호:사번)을 보내고, 예전엔 그 값을 Users 시트 2열에 그대로 저장·비교했음.
// 그러면 시트를 열람할 수 있는 사람은 그 값만으로 바로 로그인할 수 있고(해시가 곧 비밀번호),
// 솔트가 사번뿐인 SHA-256 한 번이라 쉬운 비밀번호는 오프라인으로 금방 풀림.
// 이제 시트에는 "v2$솔트$HMAC(서버비밀키, 솔트+프론트해시)"를 저장함. 서버 비밀키(PASSWORD_PEPPER)는
// 스크립트 속성에만 있으므로 시트 값만으로는 로그인도, 비밀번호 추측 검증도 할 수 없음.
// 예전 형식으로 저장된 계정은 다음 로그인 성공 때 자동으로 새 형식으로 바뀜(handleLogin).
// ⚠️ 스크립트 속성 PASSWORD_PEPPER를 지우거나 바꾸면 새 형식 계정 전원이 로그인할 수 없게 됨
const PASSWORD_HASH_V2_PREFIX = "v2$";

function getPasswordPepper() {
  const props = PropertiesService.getScriptProperties();
  let pepper = props.getProperty("PASSWORD_PEPPER");
  if (pepper) return pepper;
  // 처음 한 번만 만듦. 동시에 두 요청이 서로 다른 키를 만들면 먼저 저장된 계정이 로그인 불가가 되므로 잠금 안에서 다시 확인함
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    pepper = props.getProperty("PASSWORD_PEPPER");
    if (!pepper) {
      pepper = Utilities.getUuid() + Utilities.getUuid();
      props.setProperty("PASSWORD_PEPPER", pepper);
    }
  } finally {
    lock.releaseLock();
  }
  return pepper;
}

function computePasswordHmac(salt, clientHash) {
  const raw = Utilities.computeHmacSha256Signature(salt + clientHash, getPasswordPepper(), Utilities.Charset.UTF_8);
  return raw.map(function(b) { return ('0' + ((b < 0) ? b + 256 : b).toString(16)).slice(-2); }).join('');
}

// 프론트가 보낸 해시(clientHash)를 시트에 저장할 형식으로 바꿈. 새로 저장하는 모든 비밀번호는 이걸 거침
function wrapPasswordHash(clientHash) {
  const salt = Utilities.getUuid().replace(/-/g, "");
  return PASSWORD_HASH_V2_PREFIX + salt + "$" + computePasswordHmac(salt, clientHash);
}

function passwordHashMatches(storedHash, clientHash) {
  if (!clientHash) return false;
  const stored = String(storedHash || "");
  if (stored.indexOf(PASSWORD_HASH_V2_PREFIX) === 0) {
    const parts = stored.split("$");
    return parts.length === 3 && computePasswordHmac(parts[1], clientHash) === parts[2];
  }
  return stored === clientHash; // 아직 새 형식으로 바뀌기 전의 예전 계정
}

function isLegacyPasswordHash(storedHash) {
  return String(storedHash || "").indexOf(PASSWORD_HASH_V2_PREFIX) !== 0;
}

// ===== SHA-256 해시 생성 함수 (웹 프론트엔드의 sha256Hex와 100% 호환) =====
function computeSha256(text) {
  const rawHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return rawHash.map(function(b) {
    const byteVal = (b < 0) ? b + 256 : b;
    return ('0' + byteVal.toString(16)).slice(-2);
  }).join('');
}

// ===== 사번별 계정/데이터 시트 =====
function getUsersSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(USERS_SHEET_NAME);
    sheet.getRange(1, 1, 1, 5).setValues([["사번", "비밀번호해시", "데이터(JSON)", "마지막 저장", "계정 생성일"]]);
    sheet.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#667eea').setFontColor('white');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 100);
    sheet.setColumnWidth(2, 220);
    sheet.setColumnWidth(3, 120);
    sheet.setColumnWidth(4, 160);
    sheet.setColumnWidth(5, 160);
  }
  return sheet;
}

function findUserRow(sheet, employeeId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === employeeId) return i + 2;
  }
  return -1;
}

function normalizeEmployeeId(id) {
  return (id || "").toString().trim();
}

// 사번을 시트 셀에 쓰기 전에 항상 먼저 호출: 셀 서식이 Automatic이면 "0123456"처럼 0으로
// 시작하는 사번이 Sheets에 의해 숫자로 자동 변환되면서 앞자리 0이 사라지고(-> 123456), 그 뒤
// findUserRow 등의 문자열 비교가 전부 어긋나 해당 계정이 영구히 로그인/조회 불가능해짐
function lockEmployeeIdCellAsText(sheet, row, col) {
  sheet.getRange(row, col).setNumberFormat('@');
}

// ===== 사번+연월별 기록(records) 저장 시트 =====
function getRecordsSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(RECORDS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(RECORDS_SHEET_NAME);
    sheet.getRange(1, 1, 1, 4).setValues([["사번", "연월", "데이터(JSON)", "마지막 저장"]]);
    sheet.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#667eea').setFontColor('white');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 100);
    sheet.setColumnWidth(2, 90);
    sheet.setColumnWidth(3, 150);
    sheet.setColumnWidth(4, 160);
  }
  return sheet;
}

// Records 시트 전체([사번, 연월, 데이터JSON])를 한 번에 읽어서 배열로 돌려줌.
// 저장(handleSaveState)처럼 한 요청 안에서 기존 기록 조회 + 인덱스 구성을 둘 다 해야 할 때,
// 이 결과를 양쪽에 재사용하면 같은 요청에서 시트 전체를 두 번 읽는 걸 피할 수 있음
// (락으로 보호되는 구간 안에서는 그 사이에 다른 요청이 끼어들 수 없으므로 재사용해도 안전함)
function readRecordsRows(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 1, lastRow - 1, 3).getValues();
}

// 사번별 데이터 시트(Records/ProfileLargeFields)에서 이 사번 것만 읽음. 예전에는 시트 전체(모든 사람의
// 모든 달 JSON)를 읽은 뒤 골라내서, 사람과 기록이 늘수록 로그인·저장이 모두 함께 느려졌음.
// 1) A:B(사번, 키)만 전체를 읽어 이 사번 행들의 위치를 찾고 2) 그 첫 행~마지막 행 구간만 C까지 읽음.
// 돌려주는 배열은 시트 전체 행 수와 같은 길이라(다른 사람 행은 C가 null) 기존 "i + 2 = 행 번호" 계산을
// 쓰는 코드(색인/저장 계획)가 그대로 동작함. 두 번 읽는 사이 행이 밀렸으면(정렬·삭제) 구간의 A:B가
// 처음 읽은 것과 달라지므로, 그때는 예전처럼 전체를 다시 읽어 남의 행을 내 것으로 잘못 읽지 않게 함.
// ownerScattered: 이 사번 행이 다른 사람 행 사이에 흩어져 있음(저장 때 시트를 정렬해 모아두는 기준)
function readOwnerRowsSparse(sheet, employeeId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    const empty = [];
    empty.ownerScattered = false;
    return empty;
  }
  const keys = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  let first = -1, last = -1, count = 0;
  for (let i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() !== employeeId) continue;
    if (first === -1) first = i;
    last = i;
    count++;
  }
  const rows = keys.map(function(k) { return [k[0], k[1], null]; });
  rows.ownerScattered = count > 0 && (last - first + 1) > count;
  if (count === 0) return rows;

  const block = sheet.getRange(first + 2, 1, last - first + 1, 3).getValues();
  for (let j = 0; j < block.length; j++) {
    const k = keys[first + j];
    if (String(block[j][0]) !== String(k[0]) || String(block[j][1]) !== String(k[1])) {
      const fullLastRow = sheet.getLastRow();
      const full = fullLastRow < 2 ? [] : sheet.getRange(2, 1, fullLastRow - 1, 3).getValues();
      full.ownerScattered = true;
      return full;
    }
    if (String(k[0]).trim() === employeeId) rows[first + j][2] = block[j][2];
  }
  return rows;
}

// 같은 사번의 행이 한데 모이도록 시트를 (사번, 키) 순으로 정렬함. 그래야 readOwnerRowsSparse가 읽는
// 구간이 그 사람 행만큼으로 줄어듦. 행 번호를 기억해 두었다가 쓰는 요청(저장/되돌리기/관리자 기능)은
// 모두 스크립트 잠금 안에서 읽고 쓰므로, 이 함수도 반드시 잠금 안에서만 부를 것
function sortOwnerDataSheet(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) return;
  sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).sort([{ column: 1, ascending: true }, { column: 2, ascending: true }]);
}

// 이미 읽어둔 rows에서 "사번|연월" -> 행번호 색인을 만듦 (매번 시트를 다시 훑지 않기 위함)
function buildRecordsIndexFromRows(rows) {
  const index = {};
  for (let i = 0; i < rows.length; i++) {
    const key = String(rows[i][0]).trim() + "|" + String(rows[i][1]).trim();
    index[key] = i + 2;
  }
  return index;
}

function buildRecordsIndex(sheet) {
  return buildRecordsIndexFromRows(readRecordsRows(sheet));
}

function getYearMonth(dateStr) {
  return (dateStr || "").toString().slice(0, 7); // "YYYY-MM-DD" -> "YYYY-MM"
}

// 이미 읽어둔 rows에서 이 사번의 모든 월별 기록만 합쳐서 하나의 records 객체로 돌려줌
function mergeRecordsFromRows(rows, employeeId) {
  const merged = {};
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() !== employeeId) continue;
    try {
      Object.assign(merged, JSON.parse(rows[i][2] || "{}"));
    } catch (parseErr) {}
  }
  return merged;
}

// 이 사번의 모든 월별 기록을 합쳐서 하나의 records 객체로 돌려줌
function loadAllRecordsForUser(employeeId) {
  const sheet = getRecordsSheet();
  return mergeRecordsFromRows(readOwnerRowsSparse(sheet, employeeId), employeeId);
}

// 아직 마이그레이션 전이라 Users 시트 프로필 JSON 안에 records가 남아있는 계정을 위한 보정.
// 레거시 records + Records 시트에 이미 옮겨진 records를 합쳐서 돌려줌.
// (이 사번이 다음에 저장하면 saveRecordsForUser가 호출되면서 자동으로 Records 시트로 옮겨짐)
// precomputedRows를 넘기면(같은 요청 안에서 Records 시트를 이미 읽어둔 경우) 다시 읽지 않고 재사용함
function loadMergedRecords(employeeId, profileData, precomputedRows) {
  const legacyRecords = (profileData && profileData.records) ? profileData.records : {};
  const monthlyRecords = precomputedRows
    ? mergeRecordsFromRows(precomputedRows, employeeId)
    : loadAllRecordsForUser(employeeId);
  return Object.assign({}, legacyRecords, monthlyRecords);
}

// 한 달치 기록이 셀 한도를 넘으면 날짜 단위로 여러 조각으로 나눔. 각 조각은 그 자체로 완전한
// JSON 객체라서 mergeRecordsFromRows가 그냥 Object.assign으로 합치면 됨(읽는 쪽은 바꿀 필요 없음).
// 조각 키: 첫 조각은 "YYYY-MM", 그다음부터 "YYYY-MM#2", "YYYY-MM#3" ...
function splitRecordsMonthIntoChunks(monthObj, ym) {
  const chunks = [];
  let current = {};
  let currentLen = 2; // "{}"
  const dates = Object.keys(monthObj).sort();
  for (let i = 0; i < dates.length; i++) {
    const dateStr = dates[i];
    const entryLen = JSON.stringify(dateStr).length + 1 + JSON.stringify(monthObj[dateStr]).length + 1;
    if (entryLen + 2 > CELL_SAFE_MAX_CHARS) {
      throw new Error(dateStr + " 하루 기록이 너무 길어(" + entryLen + "자) 저장할 수 없습니다. 내용을 나눠서 다른 날짜/카테고리에 적어주세요.");
    }
    if (currentLen + entryLen > CELL_SAFE_MAX_CHARS && Object.keys(current).length > 0) {
      chunks.push(current);
      current = {};
      currentLen = 2;
    }
    current[dateStr] = monthObj[dateStr];
    currentLen += entryLen;
  }
  chunks.push(current);
  return chunks;
}

function getRecordsChunkKey(ym, chunkIndex) {
  return chunkIndex === 0 ? ym : ym + "#" + (chunkIndex + 1);
}

// records 객체(날짜별)를 연월 단위로 쪼개서 Records 시트에 저장할 준비를 함(아직 시트에는 안 씀).
// - onlyMonths가 없으면(전체 저장) 예전과 동일하게, 이번 저장에 안 들어온 달은 빈 값으로 정리함.
// - onlyMonths(["2026-09", ...])가 있으면(변경분만 보내는 저장) 그 달들만 손대고 나머지 달은 그대로 둠.
// 조각 나누기/크기 검사를 전부 끝낸 뒤 apply()로 한꺼번에 쓰므로, 너무 긴 하루 기록 때문에
// 예외가 나도 시트에는 아무것도 쓰이지 않은 상태로 끝남.
// 내용이 그대로인 행은 다시 쓰지 않고, 비교는 이미 읽어둔 rows 값으로 해서 행마다 getValue를 부르지 않음
function prepareRecordsSave(employeeId, recordsObj, precomputedRows, onlyMonths) {
  const sheet = getRecordsSheet();
  const rows = precomputedRows || readRecordsRows(sheet);
  const index = buildRecordsIndexFromRows(rows);
  const monthFilter = onlyMonths ? {} : null;
  if (onlyMonths) onlyMonths.forEach(function(ym) { monthFilter[ym] = true; });

  const byMonth = {};
  for (const dateStr in recordsObj) {
    const ym = getYearMonth(dateStr);
    if (!ym) continue;
    if (monthFilter && !monthFilter[ym]) continue;
    if (!byMonth[ym]) byMonth[ym] = {};
    byMonth[ym][dateStr] = recordsObj[dateStr];
  }
  if (monthFilter) {
    for (const ym in monthFilter) if (!byMonth[ym]) byMonth[ym] = {};
  }

  const prefix = employeeId + "|";
  const existingSubKeys = [];
  for (const key in index) {
    if (key.indexOf(prefix) !== 0) continue;
    const subKey = key.slice(prefix.length);
    const ym = subKey.split("#")[0];
    if (monthFilter && !monthFilter[ym]) continue;
    existingSubKeys.push(subKey);
    if (!(ym in byMonth)) byMonth[ym] = {};
  }

  const targets = {};
  for (const ym in byMonth) {
    splitRecordsMonthIntoChunks(byMonth[ym], ym).forEach(function(chunk, i) {
      targets[getRecordsChunkKey(ym, i)] = JSON.stringify(chunk);
    });
  }
  // 예전에 더 많은 조각으로 나뉘어 있던 달이 줄어든 경우 남는 조각 행은 빈 값으로 정리
  existingSubKeys.forEach(function(subKey) {
    if (!(subKey in targets)) targets[subKey] = "{}";
  });

  const updates = [];
  const appends = [];
  for (const subKey in targets) {
    const json = targets[subKey];
    const row = index[prefix + subKey];
    if (!row) {
      if (json === "{}") continue; // 원래 없던 달을 빈 값으로 새로 만들 필요는 없음
      appends.push([employeeId, subKey, json]);
      continue;
    }
    if (String(rows[row - 2][2]) === json) continue; // 내용 그대로면 재저장 생략
    updates.push({ row: row, json: json });
  }

  return {
    appendCount: appends.length,
    apply: function() {
      const now = new Date().toLocaleString('ko-KR');
      updates.forEach(function(u) { sheet.getRange(u.row, 3, 1, 2).setValues([[u.json, now]]); });
      if (appends.length) {
        const startRow = sheet.getLastRow() + 1;
        sheet.getRange(startRow, 1, appends.length, 2).setNumberFormat('@'); // 사번 앞자리 0 / 연월이 날짜로 바뀌지 않게
        sheet.getRange(startRow, 1, appends.length, 4).setValues(appends.map(function(a) { return [a[0], a[1], a[2], now]; }));
      }
    }
  };
}

function saveRecordsForUser(employeeId, recordsObj, precomputedRows, onlyMonths) {
  prepareRecordsSave(employeeId, recordsObj, precomputedRows, onlyMonths).apply();
}

// 관리자 화면용: Records 시트를 한 번 읽어서 사번별 기록 개수 맵을 만듦
function buildRecordCountsByUser() {
  const sheet = getRecordsSheet();
  const lastRow = sheet.getLastRow();
  const counts = {};
  if (lastRow < 2) return counts;
  const values = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  for (let i = 0; i < values.length; i++) {
    const employeeId = String(values[i][0]).trim();
    let n = 0;
    try { n = Object.keys(JSON.parse(values[i][2] || "{}")).length; } catch (parseErr) {}
    counts[employeeId] = (counts[employeeId] || 0) + n;
  }
  return counts;
}

function deleteRecordsForUser(employeeId) {
  const sheet = getRecordsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === employeeId) {
      sheet.deleteRow(i + 2);
    }
  }
}

// ===== 계속 커질 수 있는 필드(흐름도/메모장/절감과제/정비계획) 저장 시트 =====
// Records와 같은 방식(사번별로 행을 나눠 저장, 한 요청 안에서는 한 번만 읽어서 재사용)이지만
// 날짜가 아니라 필드 이름으로 행을 나눔: (사번, 필드명) 조합 하나가 한 행
function getLargeFieldsSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(LARGE_FIELDS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(LARGE_FIELDS_SHEET_NAME);
    sheet.getRange(1, 1, 1, 4).setValues([["사번", "필드명", "데이터(JSON)", "마지막 저장"]]);
    sheet.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#667eea').setFontColor('white');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 100);
    sheet.setColumnWidth(2, 140);
    sheet.setColumnWidth(3, 150);
    sheet.setColumnWidth(4, 160);
  }
  return sheet;
}

// ProfileLargeFields 시트 전체([사번, 필드명, 데이터JSON])를 한 번에 읽어서 배열로 돌려줌.
// handleSaveState처럼 같은 요청 안에서 조회+저장을 둘 다 해야 할 때 재사용하면 시트를 두 번
// 읽는 걸 피할 수 있음(락으로 보호되는 구간이라 재사용해도 안전함)
function readLargeFieldsRows(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 1, lastRow - 1, 3).getValues();
}

function buildLargeFieldsIndexFromRows(rows) {
  const index = {};
  for (let i = 0; i < rows.length; i++) {
    const key = String(rows[i][0]).trim() + "|" + String(rows[i][1]).trim();
    index[key] = i + 2;
  }
  return index;
}

// 이 사번의 LARGE_FIELD_KEYS 중 시트에 이미 옮겨진 것만 담아서 돌려줌(옮겨지지 않은 필드는
// 아예 키가 없음 - "아직 마이그레이션 전이라 값이 없는 것"과 "값이 실제로 비어있는 것"을
// 구분하기 위함). 호출부(handleLogin/handleLoad)는 여기 없는 키에 한해서만 프로필 JSON에
// 남아있던 예전 값을 그대로 씀
function loadLargeFieldsForUser(employeeId, precomputedRows) {
  const rows = precomputedRows || readOwnerRowsSparse(getLargeFieldsSheet(), employeeId);
  const result = {};
  const chunkParts = {}; // { fieldName: { 1: "...", 2: "..." } } - 셀 한도 때문에 나눠 저장된 조각
  const mainValues = {};
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() !== employeeId) continue;
    const fieldName = String(rows[i][1]).trim();
    const hashIdx = fieldName.indexOf("#");
    if (hashIdx > 0) {
      const baseName = fieldName.slice(0, hashIdx);
      if (!chunkParts[baseName]) chunkParts[baseName] = {};
      chunkParts[baseName][fieldName.slice(hashIdx + 1)] = String(rows[i][2] || "");
      continue;
    }
    if (LARGE_FIELD_KEYS.indexOf(fieldName) === -1) continue;
    mainValues[fieldName] = rows[i][2];
  }
  for (const fieldName in mainValues) {
    let parsed;
    try { parsed = JSON.parse(mainValues[fieldName] || "null"); } catch (parseErr) { continue; }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.__chunked) {
      const parts = chunkParts[fieldName] || {};
      let json = "";
      let complete = true;
      for (let n = 1; n <= parsed.__chunked; n++) {
        const piece = parts[String(n)];
        if (typeof piece !== "string" || piece.charAt(0) !== "~") { complete = false; break; }
        json += piece.slice(1);
      }
      if (!complete) { Logger.log("대용량 필드 조각 누락: " + employeeId + " " + fieldName); continue; }
      try { parsed = JSON.parse(json); } catch (parseErr2) { Logger.log("대용량 필드 조각 파싱 실패: " + employeeId + " " + fieldName); continue; }
    }
    result[fieldName] = parsed;
  }
  return result;
}

// 긴 문자열을 셀 한도 이하 조각으로 나눔. 이모지 같은 서로게이트 쌍이 두 조각에 걸쳐 잘리면
// 시트에 저장할 때 깨질 수 있으므로 그 경우 한 글자 앞에서 자름
function splitStringForCells(text, maxLen) {
  const pieces = [];
  let pos = 0;
  while (pos < text.length) {
    let end = Math.min(pos + maxLen, text.length);
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end -= 1;
    }
    pieces.push(text.slice(pos, end));
    pos = end;
  }
  return pieces;
}

// data에 LARGE_FIELD_KEYS 중 실려있는 필드만 시트에 저장할 준비를 함(아직 시트에는 안 씀).
// 값이 셀 한도보다 길면 본 행에는 {"__chunked": 조각수}만 두고, "필드명#1", "필드명#2" ... 행에
// "~"를 붙인 문자열 조각으로 나눠 저장함("~"는 시트가 조각을 숫자/날짜/수식으로 바꾸지 않게 하는 표시).
// Records와 마찬가지로 내용이 그대로면 재저장을 생략하고, 비교는 이미 읽어둔 rows 값으로 함
function prepareLargeFieldsSave(employeeId, data, precomputedRows) {
  const sheet = getLargeFieldsSheet();
  const rows = precomputedRows || readLargeFieldsRows(sheet);
  const index = buildLargeFieldsIndexFromRows(rows);
  const prefix = employeeId + "|";
  const targets = {};

  LARGE_FIELD_KEYS.forEach(function(fieldName) {
    if (!Object.prototype.hasOwnProperty.call(data, fieldName)) return; // 이번 요청에 안 실렸으면 손대지 않음
    let json = JSON.stringify(data[fieldName]);
    if (json === undefined) json = "null";
    if (json.length <= CELL_SAFE_MAX_CHARS) {
      targets[fieldName] = json;
    } else {
      const pieces = splitStringForCells(json, CELL_SAFE_MAX_CHARS - 1);
      pieces.forEach(function(piece, i) { targets[fieldName + "#" + (i + 1)] = "~" + piece; });
      targets[fieldName] = JSON.stringify({ __chunked: pieces.length });
    }
    // 예전에 더 많은 조각으로 나뉘어 있었다면 남는 조각 행은 비워둠
    for (const key in index) {
      if (key.indexOf(prefix + fieldName + "#") !== 0) continue;
      const subKey = key.slice(prefix.length);
      if (!(subKey in targets)) targets[subKey] = "";
    }
  });

  // 조각 행을 본 행보다 먼저 쓰도록 정렬(중간에 실패해도 본 행이 없는 조각을 가리키지 않게)
  const subKeys = Object.keys(targets).sort(function(a, b) {
    return (b.indexOf("#") !== -1) - (a.indexOf("#") !== -1);
  });
  const updates = [];
  const appends = [];
  subKeys.forEach(function(subKey) {
    const value = targets[subKey];
    const row = index[prefix + subKey];
    if (!row) {
      if (value === "") return;
      appends.push([employeeId, subKey, value]);
      return;
    }
    if (String(rows[row - 2][2]) === value) return; // 내용 그대로면 재저장 생략
    updates.push({ row: row, value: value });
  });

  return {
    appendCount: appends.length,
    apply: function() {
      const now = new Date().toLocaleString('ko-KR');
      updates.forEach(function(u) { sheet.getRange(u.row, 3, 1, 2).setValues([[u.value, now]]); });
      if (appends.length) {
        const startRow = sheet.getLastRow() + 1;
        sheet.getRange(startRow, 1, appends.length, 1).setNumberFormat('@');
        sheet.getRange(startRow, 1, appends.length, 4).setValues(appends.map(function(a) { return [a[0], a[1], a[2], now]; }));
      }
    }
  };
}

function saveLargeFieldsForUser(employeeId, data, precomputedRows) {
  prepareLargeFieldsSave(employeeId, data, precomputedRows).apply();
}

function deleteLargeFieldsForUser(employeeId) {
  const sheet = getLargeFieldsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === employeeId) {
      sheet.deleteRow(i + 2);
    }
  }
}

function renameLargeFieldsOwner(oldEmployeeId, newEmployeeId) {
  if (oldEmployeeId === newEmployeeId) return;
  const sheet = getLargeFieldsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === oldEmployeeId) {
      lockEmployeeIdCellAsText(sheet, i + 2, 1);
      sheet.getRange(i + 2, 1).setValue(newEmployeeId);
    }
  }
}

// handleLogin/handleLoad에서 프로필을 응답으로 내려주기 직전에 호출함. ProfileLargeFields
// 시트에 이미 옮겨진 필드는 그 값으로 덮어쓰고, 아직 옮겨지지 않은 필드(이 기능 도입 전부터
// 있던 계정)는 프로필 JSON에 남아있는 예전 값을 그대로 둠 - 이 계정이 다음에 저장하면
// saveLargeFieldsForUser가 호출되면서 자동으로 시트로 옮겨지고, 그 뒤로는 프로필 JSON에서 빠짐
function applyLargeFieldsToProfile(employeeId, parsedData, precomputedRows) {
  const migratedFields = loadLargeFieldsForUser(employeeId, precomputedRows);
  LARGE_FIELD_KEYS.forEach(function(key) {
    if (Object.prototype.hasOwnProperty.call(migratedFields, key)) {
      parsedData[key] = migratedFields[key];
    }
  });
  return parsedData;
}

function renameRecordsOwner(oldEmployeeId, newEmployeeId) {
  if (oldEmployeeId === newEmployeeId) return;
  const sheet = getRecordsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === oldEmployeeId) {
      lockEmployeeIdCellAsText(sheet, i + 2, 1);
      sheet.getRange(i + 2, 1).setValue(newEmployeeId);
    }
  }
}

// ===== 메모장/활동기록 카테고리 박스에 붙여넣은 이미지 저장 (Google Drive) =====
// Users/Records/ProfileLargeFields 시트 모두 셀당 5만자 제한이 있어서, 이미지를 base64로
// 그 안에 직접 저장할 수 없음. 그래서 이미지 파일 자체는 앱 전용 Drive 폴더에 올리고,
// 메모/활동기록에는 그 이미지를 가리키는 짧은 URL만 남김
const IMAGE_UPLOAD_ROOT_FOLDER_NAME = "CAL_첨부이미지";
const IMAGE_UPLOAD_MAX_BYTES = 8 * 1024 * 1024; // 클라이언트가 미리 리사이즈/압축해서 보내므로 이 정도면 충분히 넉넉함

function getImageUploadRootFolder() {
  const folders = DriveApp.getFoldersByName(IMAGE_UPLOAD_ROOT_FOLDER_NAME);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(IMAGE_UPLOAD_ROOT_FOLDER_NAME);
}

// 사번별로 하위 폴더를 나눠서, 계정을 완전 삭제할 때 그 사람 이미지만 한 번에 정리할 수 있게 함
function getImageUploadFolderForUser(employeeId) {
  const root = getImageUploadRootFolder();
  const folders = root.getFoldersByName(employeeId);
  if (folders.hasNext()) return folders.next();
  return root.createFolder(employeeId);
}

// 메모장/활동기록 카테고리 박스에 붙여넣은 이미지 한 장을 업로드함. 로그인된 계정만 쓸 수 있도록
// handleSaveState와 동일한 방식(사번+비밀번호 해시 대조)으로 인증함
function handleUploadImage(data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  const passwordHash = data.passwordHash || "";
  if (!employeeId || !passwordHash) {
    return jsonResponse({ status: "error", message: "로그인 정보가 없어 업로드할 수 없습니다. 다시 로그인해주세요." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다." });
  }
  const rowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
  const passwordError = checkPasswordHash(employeeId, rowValues[0], passwordHash);
  if (passwordError) {
    return jsonResponse({ status: "error", message: passwordError });
  }
  const denialMessage = getAccountAccessDenialMessage(parseUserJson(rowValues[1]));
  if (denialMessage) {
    return jsonResponse({ status: "error", message: denialMessage });
  }

  const imageDataUrl = (data.imageData || "").toString();
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    return jsonResponse({ status: "error", message: "이미지 형식이 올바르지 않습니다." });
  }
  const mimeType = match[1];
  // SVG는 안에 스크립트를 넣을 수 있어서, 링크로 공유되는 파일로 올리지 않음. 일반 사진 형식만 받음
  if (["image/png", "image/jpeg", "image/gif", "image/webp"].indexOf(mimeType) === -1) {
    return jsonResponse({ status: "error", message: "PNG, JPG, GIF, WEBP 이미지만 올릴 수 있습니다." });
  }

  // 같은 사람이 이미지 여러 장을 거의 동시에 붙여넣는 경우, 사번별 폴더가 없을 때
  // "확인 후 생성" 사이에 두 요청이 겹쳐서 폴더가 중복 생성되는 것을 막기 위한 락
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }

  try {
    const bytes = Utilities.base64Decode(match[2]);
    if (bytes.length > IMAGE_UPLOAD_MAX_BYTES) {
      return jsonResponse({ status: "error", message: "이미지 용량이 너무 큽니다." });
    }
    const extension = mimeType.split('/')[1].split('+')[0];
    const blob = Utilities.newBlob(bytes, mimeType, employeeId + '_' + Date.now() + '.' + extension);
    const folder = getImageUploadFolderForUser(employeeId);
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    const fileId = file.getId();
    // 일반 Drive 공유 링크는 <img> 태그로 바로 못 띄우므로, Drive가 지원하는 썸네일 임베드 형식을 씀
    const url = "https://drive.google.com/thumbnail?id=" + fileId + "&sz=w2000";
    return jsonResponse({ status: "success", url: url, fileId: fileId });
  } catch (uploadErr) {
    return jsonResponse({ status: "error", message: "이미지 업로드에 실패했습니다: " + uploadErr.toString() });
  } finally {
    lock.releaseLock();
  }
}

// 계정을 완전히 삭제(휴지통 보관기한 만료/관리자 즉시삭제)하거나 데이터를 초기화할 때,
// 그 사람이 올린 이미지 폴더도 함께 휴지통으로 보냄(다른 삭제들과 마찬가지로 완전 영구삭제는 아님)
function deleteImageFolderForUser(employeeId) {
  try {
    const root = getImageUploadRootFolder();
    const folders = root.getFoldersByName(employeeId);
    while (folders.hasNext()) {
      folders.next().setTrashed(true);
    }
  } catch (err) {}
}

// ===== 팀 보고(개인 카테고리 기록과 별개로 제출하는 보고) 저장 시트 =====
function getTeamReportsSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(TEAM_REPORTS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(TEAM_REPORTS_SHEET_NAME);
    sheet.getRange(1, 1, 1, 4).setValues([["사번", "날짜", "내용", "제출시각"]]);
    sheet.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#667eea').setFontColor('white');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 100);
    sheet.setColumnWidth(2, 100);
    sheet.setColumnWidth(3, 320);
    sheet.setColumnWidth(4, 160);
  }
  return sheet;
}

// "날짜" 열은 "2026-08-30" 같은 문자열을 쓰지만, Sheets가 이를 자동으로 실제 Date 값으로
// 바꿔버리는 경우가 있어서(특히 열 서식이 아직 텍스트로 고정되기 전에 써진 예전 행들) 셀 값이
// 문자열일 수도, Date 객체일 수도 있음. 어느 쪽이든 "yyyy-MM-dd" 문자열로 통일해서 비교/출력함
function normalizeReportDateStr(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  return String(value).trim();
}

function findTeamReportRow(sheet, employeeId, dateStr) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]).trim() === employeeId && normalizeReportDateStr(values[i][1]) === dateStr) return i + 2;
  }
  return -1;
}

function deleteTeamReportsForUser(employeeId) {
  const sheet = getTeamReportsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === employeeId) {
      sheet.deleteRow(i + 2);
    }
  }
}

function renameTeamReportsOwner(oldEmployeeId, newEmployeeId) {
  if (oldEmployeeId === newEmployeeId) return;
  const sheet = getTeamReportsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === oldEmployeeId) {
      lockEmployeeIdCellAsText(sheet, i + 2, 1);
      sheet.getRange(i + 2, 1).setValue(newEmployeeId);
    }
  }
}

// ===== 팀 보고(주간, 제출 대상 지정) 저장 시트 =====
function getTeamWeeklyReportsSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(TEAM_WEEKLY_REPORTS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(TEAM_WEEKLY_REPORTS_SHEET_NAME);
    sheet.getRange(1, 1, 1, 5).setValues([["사번", "주시작일(월)", "제출대상사번(JSON배열)", "내용(JSON)", "제출시각"]]);
    sheet.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#667eea').setFontColor('white');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 100);
    sheet.setColumnWidth(2, 110);
    sheet.setColumnWidth(3, 160);
    sheet.setColumnWidth(4, 420);
    sheet.setColumnWidth(5, 160);
  }
  return sheet;
}

function findTeamWeeklyReportRow(sheet, employeeId, weekStart) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]).trim() === employeeId && normalizeReportDateStr(values[i][1]) === weekStart) return i + 2;
  }
  return -1;
}

// 계정을 완전히 삭제(휴지통 보관기한 만료/관리자 즉시삭제)할 때 이 사람이 제출자이거나
// 제출 대상으로 지정돼 있던 행을 모두 정리함
function deleteTeamWeeklyReportsForUser(employeeId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(TEAM_WEEKLY_REPORTS_SHEET_NAME);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const values = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  for (let i = values.length - 1; i >= 0; i--) {
    const submitterId = String(values[i][0]).trim();
    const targetIds = parseJsonSafe(values[i][2], []);
    const isTarget = Array.isArray(targetIds) && targetIds.indexOf(employeeId) !== -1;
    if (submitterId === employeeId || isTarget) {
      sheet.deleteRow(i + 2);
    }
  }
}

// 관리자가 사번을 바꿀 때, 그 사람이 제출자였던 행과 제출 대상 배열에 들어있던 행을 모두 새 사번으로 맞춰줌
function renameTeamWeeklyReportsOwner(oldEmployeeId, newEmployeeId) {
  if (oldEmployeeId === newEmployeeId) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(TEAM_WEEKLY_REPORTS_SHEET_NAME);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const values = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]).trim() === oldEmployeeId) {
      lockEmployeeIdCellAsText(sheet, i + 2, 1);
      sheet.getRange(i + 2, 1).setValue(newEmployeeId);
    }
    const targetIds = parseJsonSafe(values[i][2], []);
    if (Array.isArray(targetIds) && targetIds.indexOf(oldEmployeeId) !== -1) {
      const updatedIds = targetIds.map(function(id) { return id === oldEmployeeId ? newEmployeeId : id; });
      sheet.getRange(i + 2, 3).setValue(JSON.stringify(updatedIds));
    }
  }
}

// GET 요청: 로그인(action=login) 또는 데이터 불러오기(action=load)
function doGet(e) {
  try {
    const action = (e.parameter && e.parameter.action) || "load";
    const employeeId = normalizeEmployeeId(e.parameter && e.parameter.employeeId);
    const passwordHash = (e.parameter && e.parameter.passwordHash) || "";

    if (action === "login") return handleLogin(employeeId, passwordHash);
    if (action === "load") return handleLoad(employeeId, passwordHash);

    return jsonResponse({ status: "error", message: "알 수 없는 요청입니다." });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.toString() });
  }
}

// 로그인 실패 누적으로 잠긴 계정이면 안내 문구를, 잠금 기간(LOGIN_LOCK_MINUTES)이 이미 지나
// 자동 해제된 상태면 null을 돌려줌. lockedAt만 보고 판단하며 실제로 필드를 지우지는 않음 -
// 지우는 건 다음 로그인 성공 시(handleLogin) 또는 관리자의 비밀번호 초기화 때만 함
function getLockDenialMessage(parsedData) {
  if (!parsedData || !parsedData.lockedAt) return null;
  const elapsedMinutes = (Date.now() - new Date(parsedData.lockedAt).getTime()) / (60 * 1000);
  if (elapsedMinutes >= LOGIN_LOCK_MINUTES) return null;
  const remainingMinutes = Math.max(1, Math.ceil(LOGIN_LOCK_MINUTES - elapsedMinutes));
  return "로그인 실패 횟수를 초과해 계정이 잠겼습니다. 약 " + remainingMinutes + "분 후 다시 시도해주세요.";
}

// 로그인 외 모든 경로의 비밀번호 확인을 한곳으로 모음. 맞으면 null, 틀리거나 차단 중이면 안내 문구.
// 예전엔 실패를 handleLogin에서만 세서, action=load 등으로 로그인 5회 잠금을 우회해 비밀번호를
// 무제한 대입할 수 있었음. 그렇다고 여기 실패를 프로필의 로그인 잠금(failedLoginCount)에 합치면
// 관리자 초기화 직후 옛 해시로 계속 오는 자동저장 때문에 계정이 다시 잠기므로(handleLogin 주석 참고),
// 로그인 잠금과 별개로 캐시에 짧게 세고 이 경로들만 막음. 로그인에 성공하면 이 카운트를 지움.
// 차단 중에는 맞는 비밀번호도 거부해야 대입 시도로 정답 여부를 알아낼 수 없음
// 실패 횟수는 "읽고 → 1 더하고 → 쓰기"라서, 잠금 없이 동시에 여러 요청을 보내면 모두 같은 값을 읽어
// 횟수가 거의 오르지 않았음(동시 대입으로 차단 우회 - 보안 감사 지적). 그래서 짧은 잠금 안에서
// 횟수를 다시 읽고, 비밀번호를 확인하기 "전에" 이번 시도를 먼저 1회로 기록해 둠(맞으면 되돌림).
// 이 함수는 이미 스크립트 잠금을 잡은 handleSaveState/백업 복원 안에서도 불리므로, 같은 스크립트 잠금을
// 다시 잡지 않고 별도의 문서 잠금(스프레드시트 단위)을 씀
function getAuthCounterLock() {
  return LockService.getDocumentLock() || LockService.getUserLock();
}

function checkPasswordHash(employeeId, storedHash, passwordHash) {
  const cache = CacheService.getScriptCache();
  const key = AUTH_FAIL_CACHE_PREFIX + employeeId;
  const lock = getAuthCounterLock();
  try {
    lock.waitLock(10000);
  } catch (lockErr) {
    return "요청이 몰려 비밀번호를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.";
  }
  try {
    const failCount = Number(cache.get(key) || 0);
    if (failCount >= AUTH_FAIL_LIMIT) {
      return "비밀번호 확인 실패가 너무 많아 잠시 차단되었습니다. 다시 로그인해주세요.";
    }
    cache.put(key, String(failCount + 1), AUTH_FAIL_WINDOW_SECONDS); // 확인 전에 이번 시도를 먼저 기록
  } finally {
    lock.releaseLock();
  }
  if (passwordHashMatches(storedHash, passwordHash)) {
    // 맞았으면 방금 기록한 이번 시도만 되돌림(그 사이 다른 실패가 더해졌다면 그 몫은 남겨둠)
    try {
      lock.waitLock(10000);
      try {
        const now = Number(cache.get(key) || 0);
        if (now > 0) cache.put(key, String(now - 1), AUTH_FAIL_WINDOW_SECONDS);
      } finally {
        lock.releaseLock();
      }
    } catch (lockErr) { /* 되돌리지 못해도 정답 통과에는 지장 없음(창이 지나면 자동 만료) */ }
    return null;
  }
  return "비밀번호가 일치하지 않습니다.";
}

// Users 시트 프로필(3열)을 읽고-고치고-쓰는 요청들을 서로 겹치지 않게 줄 세움.
// handleSaveState·사번 변경·완전 삭제는 이미 스크립트 잠금을 쓰는데, 관리자 정지/역할 변경 등은
// 잠금 없이 써서 동시에 들어온 저장이 관리자 변경을 옛 값으로 덮어쓰는 문제가 있었음(보안 감사 지적).
// 이 함수 안에서 실행되는 처리는 잠금을 잡은 뒤에 시트를 읽으므로 항상 최신 값을 기준으로 씀.
// 주의: 이미 스크립트 잠금을 잡은 함수(handleSaveState 등) 안에서 다시 부르면 안 됨
function withScriptLock(fn) {
  // 비밀번호 암호화 키(pepper)가 아직 없으면 getPasswordPepper가 처음 만들면서 스크립트 잠금을 잡으므로,
  // 잠금 안에서 처음 만들어 잠금이 겹치지 않도록 잠금을 잡기 전에 미리 준비해 둠(이미 있으면 바로 끝남)
  getPasswordPepper();
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청과 겹쳐서 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function clearPasswordCheckFailures(employeeId) {
  CacheService.getScriptCache().remove(AUTH_FAIL_CACHE_PREFIX + employeeId);
}

// 휴지통(소프트 삭제)에 있거나 관리자가 비활성화해둔 계정, 승인 대기 중인 계정, 관리자 초기화 후
// 임시 비밀번호를 아직 안 바꾼 계정이면 로그인/데이터 접근을 막고 그 이유를 문자열로 돌려줌. 정상 계정이면 null.
// 로그인 실패 잠금(getLockDenialMessage)은 여기서 보지 않음: 예전엔 여기서도 막아서, 남이 내 사번으로 로그인을
// 5번 틀리면 이미 로그인해 쓰고 있던 내 저장까지 15분간 거부됐음. 이 함수는 비밀번호가 맞은 뒤에만 부르고 그 확인은
// checkPasswordHash가 따로 횟수를 제한함. 잠금은 로그인·비밀번호 변경·관리자 인증(verifyAdmin)에서만 직접 확인함
// allowMustChangePassword: 비밀번호 변경(과 그 안내를 위한 로그인) 경로만 true로 호출함
function getAccountAccessDenialMessage(parsedData, allowMustChangePassword) {
  // 관리자 승인을 아직 못 받은 신규 가입 계정은 그 어떤 동작(로그인/불러오기/저장/팀보고 제출)도
  // 할 수 없어야 하므로 나머지 검사보다 먼저 확인함
  if (parsedData && parsedData.pending) {
    return "가입 신청이 접수되었습니다.\n관리자 승인 후 이용하실 수 있습니다.";
  }
  if (parsedData && parsedData.mustChangePassword && !allowMustChangePassword) {
    return "임시 비밀번호를 새 비밀번호로 바꾼 뒤 이용하실 수 있습니다. 다시 로그인해주세요.";
  }
  if (parsedData && parsedData.deletedAt) {
    const purgeDate = new Date(new Date(parsedData.deletedAt).getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const formatted = Utilities.formatDate(purgeDate, "Asia/Seoul", "MM월 dd일 HH시 mm분");
    return formatted + "에 계정이 삭제될 예정입니다.\n관리자에게 문의해주세요.";
  }
  if (parsedData && parsedData.disabled) {
    return "현재 계정이 비활성화 상태입니다. 관리자에게 문의 바랍니다.";
  }
  return null;
}

function parseUserJson(json) {
  try {
    return JSON.parse(json || "{}");
  } catch (parseErr) {
    return {};
  }
}

// ===== 팀 보고 계층(팀원 → 파트장 → 팀장) =====
const TEAM_REPORT_ROLES = ['member', 'partLead', 'teamLead'];
// 소속(department) 값 중 "향남공무팀-설비파트"처럼 파트가 붙은 형태를 알아볼 때 쓰는 접두사.
// 파트 목록 자체는 고정이 아니라 관리자가 추가/삭제/수정할 수 있음 (getTeamReportParts 참고)
const TEAM_REPORT_PART_DEPT_PREFIX = "향남공무팀-";

// 관리자가 추가/삭제/수정한 파트 목록. 한 번도 설정한 적이 없으면 처음 도입 당시의 기본값을 씀.
// 로그인 전(회원가입 화면)에서도 보여줘야 해서 별도 인증 없이 부를 수 있는 공개 정보로 다룸
function getTeamReportParts() {
  const stored = PropertiesService.getScriptProperties().getProperty('TEAM_REPORT_PARTS');
  if (!stored) return ['설비파트', '장비파트', 'GMP파트'];
  try {
    const parsed = JSON.parse(stored);
    return (Array.isArray(parsed) && parsed.length > 0) ? parsed : ['설비파트', '장비파트', 'GMP파트'];
  } catch (parseErr) {
    return ['설비파트', '장비파트', 'GMP파트'];
  }
}

// 회원가입/계정정보 수정 화면의 소속(파트) 드롭다운을 채우기 위한 조회. 가입 전 화면에서도
// 써야 하므로 로그인 여부와 무관하게 누구나 부를 수 있음(파트 이름 자체는 민감정보가 아님)
function handleGetTeamReportParts() {
  return jsonResponse({ status: "success", parts: getTeamReportParts() });
}

// 관리자 화면: 파트 목록 추가/삭제/이름변경. renameMap({"옛이름":"새이름"})이 있으면 그 이름을
// 소속으로 쓰고 있던 모든 계정의 소속도 함께 새 이름으로 바꿔줌. 목록에서 아예 빠진(삭제된)
// 파트를 쓰던 계정은 소속을 건드리지 않고 그대로 두되, 조직도에서는 "미배정"으로 보이게 되고
// 관리자가 나중에 다시 배정하면 됨
function handleAdminSetTeamReportParts(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const seen = {};
  const parts = [];
  (Array.isArray(data.parts) ? data.parts : []).forEach(function(p) {
    const name = String(p || "").trim().slice(0, 30);
    if (!name || seen[name]) return;
    seen[name] = true;
    parts.push(name);
  });
  if (parts.length === 0) {
    return jsonResponse({ status: "error", message: "파트를 한 개 이상 입력해주세요." });
  }

  const renameMap = (data.renameMap && typeof data.renameMap === 'object') ? data.renameMap : {};
  const renameFromKeys = Object.keys(renameMap).filter(function(oldName) {
    return renameMap[oldName] && renameMap[oldName] !== oldName;
  });

  if (renameFromKeys.length > 0) {
    const usersSheet = getUsersSheet();
    const lastRow = usersSheet.getLastRow();
    if (lastRow >= 2) {
      const rows = usersSheet.getRange(2, 1, lastRow - 1, 3).getValues();
      rows.forEach(function(r, i) {
        const profile = parseUserJson(r[2]);
        const dept = profile.department || "";
        if (!dept.startsWith(TEAM_REPORT_PART_DEPT_PREFIX)) return;
        const oldPart = dept.slice(TEAM_REPORT_PART_DEPT_PREFIX.length);
        if (renameMap[oldPart] && renameMap[oldPart] !== oldPart) {
          profile.department = TEAM_REPORT_PART_DEPT_PREFIX + renameMap[oldPart];
          usersSheet.getRange(i + 2, 3).setValue(JSON.stringify(profile));
        }
      });
    }
  }

  PropertiesService.getScriptProperties().setProperty('TEAM_REPORT_PARTS', JSON.stringify(parts));
  return jsonResponse({ status: "success", parts: parts });
}

// 이 계정의 팀 보고 계층상 역할을 돌려줌. 관리자가 새 역할 선택 UI로 지정한 profile.teamReportRole을
// 우선 쓰고, 아직 지정 안 된 계정은 예전 팀장 지정(isTeamLead) 값을 팀장으로 간주해 호환성을 유지함.
// 그마저도 없으면 빈 문자열(미지정)을 돌려주며, 미지정 계정은 제출 대상을 고를 때 계층 제한 없이
// 전체 인원 중에서 고를 수 있음(관리자가 역할을 다 지정하기 전까지 기능이 막히지 않도록 하기 위함)
function getEffectiveTeamReportRole(profile) {
  if (profile && TEAM_REPORT_ROLES.indexOf(profile.teamReportRole) !== -1) return profile.teamReportRole;
  if (profile && profile.isTeamLead) return 'teamLead';
  return '';
}

// Users 시트에서 이 사람을 제외한, 정상 상태(승인완료·미삭제·비활성화아님)인 계정들을
// {employeeId, name, role} 형태로 모아 돌려줌. 제출 대상 후보 목록/제출 시 서버 검증에서 공용으로 씀
function buildTeamReportCandidateList(usersSheet, excludeEmployeeId) {
  const lastRow = usersSheet.getLastRow();
  const list = [];
  if (lastRow >= 2) {
    const rows = usersSheet.getRange(2, 1, lastRow - 1, 3).getValues();
    rows.forEach(function(r) {
      const id = String(r[0]).trim();
      if (id === excludeEmployeeId) return;
      const profile = parseUserJson(r[2]);
      if (profile.pending || profile.deletedAt || profile.disabled) return;
      list.push({ employeeId: id, name: profile.name || "", role: getEffectiveTeamReportRole(profile) });
    });
  }
  return list;
}

// "제출하는 사람의 역할"에서 제출 대상으로 고를 수 있는 역할 목록을 돌려줌. 팀원은 파트장과
// 팀장 둘 다, 파트장은 팀장만 고를 수 있음. 팀장이거나 역할이 아직 지정되지 않은 계정은 null을
// 돌려줘서 제한 없음을 나타냄
function getAllowedTeamReportTargetRoles(myRole) {
  if (myRole === 'member') return ['partLead', 'teamLead'];
  if (myRole === 'partLead') return ['teamLead'];
  return null;
}

// 후보 목록을 "제출하는 사람의 역할"에 맞게 좁혀줌 (getAllowedTeamReportTargetRoles 참고).
// 제한이 없으면(팀장/미지정) 전체 후보를 그대로 씀. 제한이 있는데 해당하는 후보가 한 명도
// 없으면(관리자가 아직 다 지정하기 전) 기능이 완전히 막히지 않도록 전체 후보로 다시 풀어줌
function filterTeamReportTargetsByRole(candidates, myRole) {
  const allowedRoles = getAllowedTeamReportTargetRoles(myRole);
  if (!allowedRoles) return candidates;
  const matched = candidates.filter(function(m) { return allowedRoles.indexOf(m.role) !== -1; });
  return matched.length > 0 ? matched : candidates;
}

// 로그인 전용 경로 (action=login). 실패가 쌓이면 LOGIN_FAIL_LIMIT회에서 계정을 잠그므로,
// 로그인 실패 카운트는 반드시 여기서만 다룸 - action=load(자동 새로고침)나 저장/팀보고 요청은
// 로그인 후 매 요청마다 같은 passwordHash를 반복해서 실어 보내는데, 그 경로에도 카운트를 붙이면
// 예를 들어 관리자가 비밀번호를 초기화한 직후 그 사람 브라우저의 자동저장(queueSync)이 옛
// 해시로 계속 요청을 보내면서 몇 초 만에 계정이 다시 잠기는 사고가 날 수 있음.
// 성공 시에는 handleLoad와 동일하게 프로필+records를 함께 반환해서, 로그인 확인과 데이터
// 조회를 위해 GAS를 두 번 왕복하지 않고 한 번만 왕복하도록 함(느린 GAS 응답 특성상 중요함)
// handleLogin의 비밀번호 대조·실패 횟수·잠금·마지막 로그인 시각 기록 부분. 반드시 withScriptLock 안에서 호출함
// (잠금을 잡은 뒤에 행을 읽어야 최신 값 기준으로 씀). 오류면 { response }, 통과면 { parsedData }
function handleLoginAuthLocked(sheet, employeeId, passwordHash) {
  // 잠금 전에 찾은 행 번호는 그 사이 위쪽 행 삭제로 어긋날 수 있으므로 잠금 안에서 다시 찾음
  const row = findUserRow(sheet, employeeId);
  if (row === -1) {
    return { response: jsonResponse({ status: "error", message: "등록되지 않은 사번입니다. 회원가입을 먼저 진행해주세요." }) };
  }
  // 비밀번호 해시(2열)와 프로필 JSON(3열)을 각각 따로 읽지 않고 한 번에 묶어서 읽음
  const rowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
  const storedHash = rowValues[0];
  const parsedData = parseUserJson(rowValues[1]);

  const isAdminAccount = (employeeId === ADMIN_EMPLOYEE_ID);

  // 비밀번호를 대조하기도 전에 먼저 잠김 여부부터 확인함. 이미 잠긴 상태라면 마침 맞는
  // 비밀번호를 입력했더라도 잠금 기간이 끝나기 전까지는 통과시키지 않음.
  // 관리자 계정도 잠금 대상임 - 관리자 사번이 공개 저장소에 노출돼 있어서 예외로 두면 관리자
  // 비밀번호를 무제한 대입할 수 있음. 잠금은 LOGIN_LOCK_MINUTES 뒤 자동으로 풀리므로 풀어줄 사람이 없어도 됨
  const lockMessage = getLockDenialMessage(parsedData);
  if (lockMessage) {
    return { response: jsonResponse({ status: "error", message: lockMessage }) };
  }

  if (!passwordHashMatches(storedHash, passwordHash)) {
    // 이전 잠금이 있었지만 이미 자동 해제 기간이 지난 상태(위에서 lockMessage가 null이었던 경우)
    // 라면 지난 잠금 흔적을 지우고 이번 실패부터 새로 셈 - 그렇지 않으면 실패 횟수가 5 이상으로
    // 계속 남아있어서 해제 직후 단 한 번만 틀려도 곧바로 다시 잠기게 됨(15분 자동 해제를 무력화함)
    if (parsedData.lockedAt) {
      delete parsedData.lockedAt;
      parsedData.failedLoginCount = 0;
    }

    const failedCount = (parsedData.failedLoginCount || 0) + 1;
    parsedData.failedLoginCount = failedCount;

    let message = "비밀번호가 일치하지 않습니다. (" + failedCount + "/" + LOGIN_FAIL_LIMIT + ")";
    if (failedCount >= LOGIN_FAIL_LIMIT) {
      parsedData.lockedAt = new Date().toISOString();
      message += "\n로그인 실패 횟수를 초과해 " + LOGIN_LOCK_MINUTES + "분간 계정이 잠깁니다.";
    }

    sheet.getRange(row, 3).setValue(JSON.stringify(parsedData));
    return { response: jsonResponse({ status: "error", message: message }) };
  }

  // 비밀번호가 맞았으니 실패 기록(있었다면)을 지움
  if (parsedData.failedLoginCount || parsedData.lockedAt) {
    delete parsedData.failedLoginCount;
    delete parsedData.lockedAt;
    sheet.getRange(row, 3).setValue(JSON.stringify(parsedData));
  }
  clearPasswordCheckFailures(employeeId);
  if (isLegacyPasswordHash(storedHash)) {
    sheet.getRange(row, 2).setValue(wrapPasswordHash(passwordHash));
  }

  const denialMessage = getAccountAccessDenialMessage(parsedData, true);
  if (denialMessage) {
    return { response: jsonResponse({ status: "error", message: denialMessage }) };
  }

  // 관리자 초기화로 받은 임시 비밀번호로 들어온 경우: 데이터는 내려주지 않고, 프론트가 새 비밀번호
  // 설정 화면을 띄우도록 표시만 함. 바꾸기 전까지는 getAccountAccessDenialMessage가 다른 모든 요청을 막음
  if (parsedData.mustChangePassword) {
    return { response: jsonResponse({ status: "error", mustChangePassword: true, message: "임시 비밀번호로 로그인했습니다. 새 비밀번호를 설정해주세요." }) };
  }

  // 자동 로그인 없이 매번 직접 로그인해야 하므로(resetToLoggedOutState 참고), 이 시각이 곧
  // "이 계정을 마지막으로 실제 사용한 시각"과 거의 같음 - autoDisableInactiveAccounts()가 이 값으로
  // 장기 미접속 계정을 판단함
  // 매번 쓰면 로그인마다 프로필 셀 전체를 다시 저장하게 되므로, 12시간 넘게 지났을 때만 갱신함
  // (자동 비활성화 기준이 며칠 단위라 이 정도 오차는 영향 없음)
  const lastLoginMs = parsedData.lastLoginAt ? new Date(parsedData.lastLoginAt).getTime() : 0;
  if (!lastLoginMs || isNaN(lastLoginMs) || Date.now() - lastLoginMs > LAST_LOGIN_REFRESH_MS) {
    parsedData.lastLoginAt = new Date().toISOString();
    sheet.getRange(row, 3).setValue(JSON.stringify(parsedData));
  }
  return { parsedData: parsedData };
}

function handleLogin(employeeId, passwordHash) {
  const timing = startTiming();
  if (!employeeId) {
    return jsonResponse({ status: "error", message: "사번을 입력해주세요." });
  }
  if (!passwordHash) {
    return jsonResponse({ status: "error", message: "비밀번호를 입력해주세요." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);

  if (row === -1) {
    return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다. 회원가입을 먼저 진행해주세요." });
  }

  // 실패 횟수(failedLoginCount/lockedAt)를 잠금 없이 읽고-더하고-쓰면 동시에 보낸 오답들이 같은 값을
  // 읽어 5회 잠금을 우회할 수 있었고, 프로필 칸 전체를 옛 값으로 다시 써서 그 사이 관리자가 바꾼
  // 정지/역할 등을 되돌릴 수도 있었음(보안 감사 지적). 그래서 읽기부터 실패/성공 기록까지를
  // 스크립트 잠금 안에서 처리하고, 무거운 기록 불러오기는 잠금 밖에서 함
  const authResult = withScriptLock(function() {
    return handleLoginAuthLocked(sheet, employeeId, passwordHash);
  });
  if (!authResult || typeof authResult.getContent === "function") return authResult; // 잠금 대기 실패 안내
  if (authResult.response) return authResult.response;
  const parsedData = authResult.parsedData;
  const isAdminAccount = (employeeId === ADMIN_EMPLOYEE_ID);
  markTiming(timing, "auth");

  parsedData.records = loadMergedRecords(employeeId, parsedData);
  markTiming(timing, "records");
  applyLargeFieldsToProfile(employeeId, parsedData);
  markTiming(timing, "largeFields");
  logTiming("login", timing);
  // 프론트는 이 목록에 recordRevisions가 있을 때만 수정 이력을 서버로 보냄(구버전 서버의 프로필 셀 5만자 한도 보호)
  parsedData.largeFieldKeys = LARGE_FIELD_KEYS;
  // 이 서버가 변경분만 받는 저장(partial)을 처리할 수 있다는 표시. 프론트는 이 값이 있을 때만 변경분 저장을 씀
  parsedData.supportsPartialSave = true;
  // 프론트엔드는 더 이상 관리자 사번을 직접 알지 못하므로(공개 저장소 노출 방지), 이 계정이
  // 관리자인지를 서버가 판단해서 내려줌 - 화면 표시(관리자 화면 진입 등)에만 쓰고, 실제 권한
  // 검증은 여전히 서버의 verifyAdmin(ADMIN_EMPLOYEE_ID 대조)이 함
  parsedData.isAdmin = isAdminAccount;
  // 이 서버는 로그인/불러오기를 POST로도 받음. 프론트는 이 값을 본 뒤부터 비밀번호 해시가 주소(URL)에
  // 실리지 않도록 POST를 씀(예전 서버에 POST 로그인을 보내면 저장 요청으로 처리되므로 이 표시가 있어야만 씀)
  parsedData.supportsPostAuth = true;
  parsedData.supportsVersionCheck = true; // 프론트는 이 값을 본 뒤부터 탭 복귀 때 저장 버전만 먼저 확인함(handleGetVersion)
  // 종합평가 AI 요청(evalDraft/evalRevise/evalScript)을 처리할 수 있다는 표시. 예전 서버는 모르는 action을
  // 저장 요청으로 처리하므로, 프론트는 이 값을 받은 뒤에만 종합평가 AI 요청을 보냄
  parsedData.supportsEvalDraft = true;

  return ContentService
    .createTextOutput(JSON.stringify(parsedData))
    .setMimeType(ContentService.MimeType.JSON);
}

// 다른 탭/앱에서 돌아왔을 때 "그 사이 다른 기기가 저장했는지"만 확인하는 가벼운 요청. 예전에는 이걸 위해
// 전체 데이터(load)를 매번 받았음. 저장 버전이 다를 때만 프론트가 load로 전체를 받아감
function handleGetVersion(employeeId, passwordHash) {
  if (!employeeId || !passwordHash) {
    return jsonResponse({ status: "error", message: "로그인 정보가 없습니다." });
  }
  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다." });
  }
  const rowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
  const passwordError = checkPasswordHash(employeeId, rowValues[0], passwordHash);
  if (passwordError) {
    return jsonResponse({ status: "error", message: passwordError });
  }
  const profile = parseUserJson(rowValues[1]);
  const denialMessage = getAccountAccessDenialMessage(profile);
  if (denialMessage) {
    return jsonResponse({ status: "error", message: denialMessage });
  }
  return jsonResponse({ status: "success", serverUpdatedAt: profile.serverUpdatedAt || null });
}

function handleLoad(employeeId, passwordHash) {
  if (!employeeId || !passwordHash) {
    return jsonResponse({ status: "error", message: "로그인 정보가 없습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);

  if (row === -1) {
    return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다." });
  }

  // 비밀번호 해시(2열)와 프로필 JSON(3열)을 각각 따로 읽지 않고 한 번에 묶어서 읽음
  const rowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
  const passwordError = checkPasswordHash(employeeId, rowValues[0], passwordHash);
  if (passwordError) {
    return jsonResponse({ status: "error", message: passwordError });
  }

  const json = rowValues[1] || "{}";
  const parsedData = parseUserJson(json);
  const denialMessage = getAccountAccessDenialMessage(parsedData);
  if (denialMessage) {
    return jsonResponse({ status: "error", message: denialMessage });
  }

  parsedData.records = loadMergedRecords(employeeId, parsedData);
  applyLargeFieldsToProfile(employeeId, parsedData);
  // 프론트는 이 목록에 recordRevisions가 있을 때만 수정 이력을 서버로 보냄(구버전 서버의 프로필 셀 5만자 한도 보호)
  parsedData.largeFieldKeys = LARGE_FIELD_KEYS;
  // 이 서버가 변경분만 받는 저장(partial)을 처리할 수 있다는 표시. 프론트는 이 값이 있을 때만 변경분 저장을 씀
  parsedData.supportsPartialSave = true;
  // handleLogin과 동일한 이유로, 프론트가 화면 표시에만 쓸 수 있도록 관리자 여부를 함께 내려줌
  parsedData.isAdmin = (employeeId === ADMIN_EMPLOYEE_ID);
  parsedData.supportsPostAuth = true; // handleLogin 참고
  parsedData.supportsVersionCheck = true; // handleLogin 참고
  parsedData.supportsEvalDraft = true; // handleLogin 참고

  return ContentService
    .createTextOutput(JSON.stringify(parsedData))
    .setMimeType(ContentService.MimeType.JSON);
}

// POST 요청: 회원가입/계정 변경/상태 저장/AI 요청들을 action으로 구분해서 처리
function doPost(e) {
  try {
    const body = e.postData && e.postData.contents ? e.postData.contents : "{}";
    const data = JSON.parse(body);

    // GET으로 받으면 비밀번호 해시가 주소에 실려 기록에 남을 수 있어서 POST로도 받음(doGet도 예전 화면용으로 유지)
    if (data.action === "login") return handleLogin(normalizeEmployeeId(data.employeeId), data.passwordHash || "");
    if (data.action === "load") return handleLoad(normalizeEmployeeId(data.employeeId), data.passwordHash || "");
    if (data.action === "getVersion") return handleGetVersion(normalizeEmployeeId(data.employeeId), data.passwordHash || "");

    // AI 요청은 호출자 본인의 API 키를 쓰지만, 로그인 확인이 없으면 누구나 이 웹앱을 Gemini 중계용으로
    // 써서 스크립트의 외부 호출(UrlFetch) 하루 할당량을 바닥낼 수 있으므로 로그인한 계정만 허용함
    if (AI_ACTIONS.indexOf(data.action) !== -1) {
      const auth = verifyLoggedInUserRow(getUsersSheet(), data);
      if (auth.error) return auth.error;
    }

    // 아래에서 withScriptLock으로 감싼 처리들은 Users 프로필(3열)을 읽고-고치고-쓰므로, 저장(handleSaveState)·
    // 로그인 등과 겹치지 않게 잠금 안에서 실행함(관리자 변경이 동시 저장에 덮어써지던 문제 - 보안 감사 지적).
    // adminChangeEmployeeId/adminPurgeUser는 함수 안에서 이미 같은 잠금을 잡으므로 여기서 감싸지 않음
    if (data.action === "uploadImage") return handleUploadImage(data);
    if (data.action === "summarize") return handleSummarize(data);
    if (data.action === "revise") return handleRevise(data);
    if (data.action === "dailySummary") return handleDailySummary(data);
    if (data.action === "weeklySummary") return handleWeeklySummary(data);
    if (data.action === "goalDraftAll") return handleGoalDraftAll(data);
    if (data.action === "goalRevise") return handleGoalRevise(data);
    if (data.action === "trendAnalysis") return handleTrendAnalysis(data);
    if (data.action === "trendRevise") return handleTrendRevise(data);
    if (data.action === "askLogPlan") return handleAskLogPlan(data);
    if (data.action === "askLog") return handleAskLog(data);
    if (data.action === "gaugeRead") return handleGaugeRead(data);
    if (data.action === "evalDraft") return handleEvalDraft(data);
    if (data.action === "evalRevise") return handleEvalRevise(data);
    if (data.action === "evalScript") return handleEvalScript(data);
    if (data.action === "signup") return handleSignup(data);
    if (data.action === "changePassword") return withScriptLock(function() { return handleChangePassword(data); });
    if (data.action === "requestPasswordReset") return handleRequestPasswordReset(data);
    if (data.action === "getMyBackups") return handleGetMyBackups(data);
    if (data.action === "restoreFromBackup") return handleRestoreFromBackup(data);
    if (data.action === "adminListUsers") return handleAdminListUsers(data);
    if (data.action === "adminDeleteUser") return withScriptLock(function() { return handleAdminDeleteUser(data); });
    if (data.action === "adminResetPassword") return withScriptLock(function() { return handleAdminResetPassword(data); });
    if (data.action === "adminUpdateUserInfo") return withScriptLock(function() { return handleAdminUpdateUserInfo(data); });
    if (data.action === "adminChangeEmployeeId") return handleAdminChangeEmployeeId(data);
    if (data.action === "adminUpdateUserFeatures") return withScriptLock(function() { return handleAdminUpdateUserFeatures(data); });
    if (data.action === "adminSetDefaultFeatures") return handleAdminSetDefaultFeatures(data);
    if (data.action === "adminRestoreUser") return withScriptLock(function() { return handleAdminRestoreUser(data); });
    if (data.action === "adminApproveUser") return withScriptLock(function() { return handleAdminApproveUser(data); });
    if (data.action === "adminPurgeUser") return handleAdminPurgeUser(data);
    if (data.action === "adminSetUserDisabled") return withScriptLock(function() { return handleAdminSetUserDisabled(data); });
    if (data.action === "adminSetTeamReportRole") return withScriptLock(function() { return handleAdminSetTeamReportRole(data); });
    if (data.action === "submitTeamWeeklyReport") return handleSubmitTeamWeeklyReport(data);
    if (data.action === "getMyTeamWeeklyReport") return handleGetMyTeamWeeklyReport(data);
    if (data.action === "getMyTeamWeeklyReportHistory") return handleGetMyTeamWeeklyReportHistory(data);
    if (data.action === "deleteTeamWeeklyReport") return handleDeleteTeamWeeklyReport(data);
    if (data.action === "getTeamReportInbox") return handleGetTeamReportInbox(data);
    if (data.action === "getTeamReportMemberList") return handleGetTeamReportMemberList(data);
    if (data.action === "getTeamReportPendingStatus") return handleGetTeamReportPendingStatus(data);
    if (data.action === "getTeamReportParts") return handleGetTeamReportParts();
    if (data.action === "adminSetTeamReportParts") return withScriptLock(function() { return handleAdminSetTeamReportParts(data); });

    return handleSaveState(data, body);
  } catch (error) {
    return jsonResponse({ status: "error", message: error.toString() });
  }
}

// 회원가입: 사번(숫자 7자리)/이름/소속/비밀번호를 받아 새 계정을 만듦.
// 이미 존재하는 사번이면 거부(중복 방지)
function handleSignup(data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  const passwordHash = data.passwordHash || "";
  const name = (data.name || "").toString().trim();
  const department = (data.department || "").toString().trim();

  if (!EMPLOYEE_ID_PATTERN.test(employeeId)) {
    return jsonResponse({ status: "error", message: EMPLOYEE_ID_INVALID_MESSAGE });
  }
  if (!passwordHash) {
    return jsonResponse({ status: "error", message: "비밀번호를 입력해주세요." });
  }
  if (!name) {
    return jsonResponse({ status: "error", message: "이름을 입력해주세요." });
  }
  if (!department) {
    return jsonResponse({ status: "error", message: "소속을 선택해주세요." });
  }

  const sheet = getUsersSheet();

  // 중복 사번 확인과 appendRow 사이에 잠금이 없으면, 같은 사번으로 거의 동시에 가입 요청이
  // 오는 경우 둘 다 중복 확인을 통과해버려 같은 사번의 계정이 두 줄 생길 수 있음
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }

  try {
    const row = findUserRow(sheet, employeeId);
    if (row !== -1) {
      return jsonResponse({ status: "error", message: "이미 존재하는 사번입니다. 다른 사번을 사용해주세요." });
    }

    // 신규 계정은 곧바로 쓸 수 있게 하지 않고 관리자 승인 대기 상태로 만듦.
    // pending이 있는 동안은 getAccountAccessDenialMessage가 로그인/저장 등 모든 접근을 막음
    const initialData = {
      name: name,
      department: department,
      disabledFeatures: getDefaultDisabledFeatures(),
      pending: true,
      requestedAt: new Date().toISOString()
    };
    const newRow = sheet.getLastRow() + 1;
    lockEmployeeIdCellAsText(sheet, newRow, 1);
    sheet.getRange(newRow, 1, 1, 5).setValues([[employeeId, wrapPasswordHash(passwordHash), JSON.stringify(initialData), "", new Date().toLocaleString('ko-KR')]]);
  } finally {
    lock.releaseLock();
  }

  return jsonResponse({ status: "success" });
}

// 관리자가 정해둔, 신규 가입 계정에 기본으로 적용할 "꺼진 기능" 목록.
// 관리자 화면에서 설정 안 했으면(스크립트 속성이 비어있으면) 전부 켜진 상태(빈 배열)로 시작함
function getDefaultDisabledFeatures() {
  const stored = PropertiesService.getScriptProperties().getProperty('DEFAULT_DISABLED_FEATURES');
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed : [];
  } catch (parseErr) {
    return [];
  }
}

// 비밀번호 변경: 현재 비밀번호(oldPasswordHash)를 확인한 뒤에만 새 비밀번호로 교체
function handleChangePassword(data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  const oldPasswordHash = data.oldPasswordHash || "";
  const newPasswordHash = data.newPasswordHash || "";

  if (!employeeId || !oldPasswordHash || !newPasswordHash) {
    return jsonResponse({ status: "error", message: "요청 정보가 올바르지 않습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다." });
  }

  const rowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
  const passwordError = checkPasswordHash(employeeId, rowValues[0], oldPasswordHash);
  if (passwordError) {
    return jsonResponse({ status: "error", message: passwordError === "비밀번호가 일치하지 않습니다." ? "현재 비밀번호가 일치하지 않습니다." : passwordError });
  }

  const profile = parseUserJson(rowValues[1]);
  const denialMessage = getLockDenialMessage(profile) || getAccountAccessDenialMessage(profile, true);
  if (denialMessage) {
    return jsonResponse({ status: "error", message: denialMessage });
  }
  if (profile.mustChangePassword && newPasswordHash === oldPasswordHash) {
    return jsonResponse({ status: "error", message: "임시 비밀번호와 다른 새 비밀번호를 입력해주세요." });
  }

  sheet.getRange(row, 2).setValue(wrapPasswordHash(newPasswordHash));
  if (profile.mustChangePassword) {
    delete profile.mustChangePassword;
    sheet.getRange(row, 3).setValue(JSON.stringify(profile));
  }
  return jsonResponse({ status: "success" });
}

// 자가 비밀번호 재설정 요청: 로그인 정보 없이 사번만으로 "관리자에게 초기화를 요청"하는 표시만 남김.
// 실제 초기화는 여전히 관리자만 handleAdminResetPassword로 할 수 있음 - 이건 그 요청을 admin에게
// 보이게 해주는 용도일 뿐, 비밀번호를 직접 바꾸지는 않음
function handleRequestPasswordReset(data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  if (!EMPLOYEE_ID_PATTERN.test(employeeId)) {
    return jsonResponse({ status: "error", message: EMPLOYEE_ID_INVALID_MESSAGE });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다." });
  }

  // 로그인 없이 부를 수 있는 요청이라 반복 호출에 대비함: 이미 요청이 걸려 있으면 다시 쓰지 않고,
  // 쓸 때는 저장(handleSaveState)과 같은 잠금 안에서 읽고-쓰기 해서 그 사이 저장된 프로필을 옛 값으로 덮지 않게 함
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }
  try {
    const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
    if (!existingData.passwordResetRequestedAt) {
      existingData.passwordResetRequestedAt = new Date().toISOString();
      sheet.getRange(row, 3).setValue(JSON.stringify(existingData));
    }
  } finally {
    lock.releaseLock();
  }

  return jsonResponse({ status: "success" });
}

// 사번 변경: 비밀번호로 본인 확인 후, 새 사번이 이미 존재하면(중복) 거부하고
// 그렇지 않으면 계정 행의 사번만 바꿔치기함 (데이터는 그대로 유지)
// 사번 변경은 더 이상 본인이 스스로 할 수 없고, 관리자 화면에서만 가능함(verifyAdmin으로 인증).
// targetEmployeeId(바꾸려는 대상의 현재 사번)와 newEmployeeId(새 사번)를 받음
function handleAdminChangeEmployeeId(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const oldEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  const newEmployeeId = normalizeEmployeeId(data.newEmployeeId);

  if (!oldEmployeeId || !newEmployeeId) {
    return jsonResponse({ status: "error", message: "요청 정보가 올바르지 않습니다." });
  }
  if (!EMPLOYEE_ID_PATTERN.test(newEmployeeId)) {
    return jsonResponse({ status: "error", message: EMPLOYEE_ID_INVALID_MESSAGE });
  }
  if (oldEmployeeId === ADMIN_EMPLOYEE_ID) {
    return jsonResponse({ status: "error", message: "관리자 계정 자신의 사번은 변경할 수 없습니다." });
  }

  let tempPassword = null;
  // 기록/대용량 필드 시트는 저장할 때 사번 순으로 정렬될 수 있어서(sortOwnerDataSheet), 행 위치를 읽고
  // 쓰는 이 작업도 저장과 같은 잠금 안에서 해야 정렬과 겹쳐 엉뚱한 행의 사번을 바꾸지 않음
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 저장 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }
  try {
    const sheet = getUsersSheet();
    const row = findUserRow(sheet, oldEmployeeId);
    if (row === -1) {
      return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
    }

    if (newEmployeeId !== oldEmployeeId) {
      const dupRow = findUserRow(sheet, newEmployeeId);
      if (dupRow !== -1) {
        return jsonResponse({ status: "error", message: "이미 존재하는 사번이라 변경할 수 없습니다." });
      }
    }

    lockEmployeeIdCellAsText(sheet, row, 1);
    sheet.getRange(row, 1).setValue(newEmployeeId);
    renameRecordsOwner(oldEmployeeId, newEmployeeId);
    renameLargeFieldsOwner(oldEmployeeId, newEmployeeId);
    renameTeamReportsOwner(oldEmployeeId, newEmployeeId);
    renameTeamWeeklyReportsOwner(oldEmployeeId, newEmployeeId);
    renameBackupsOwner(oldEmployeeId, newEmployeeId); // 옛 사번에 백업이 남으면 그 사번을 새로 받은 사람이 복원할 수 있었음

    // 비밀번호 해시는 "비밀번호:사번"으로 만들어지므로(프론트 sha256Hex), 사번만 바꾸면 그 직원은 원래
    // 비밀번호로 다시는 로그인할 수 없었음. 그래서 사번을 바꿀 때 임시 비밀번호를 새 사번 기준으로 발급하고,
    // 다음 로그인 때 새 비밀번호를 정하게 함(관리자 비밀번호 초기화와 같은 방식)
    if (newEmployeeId !== oldEmployeeId) {
      tempPassword = generateTempPassword();
      sheet.getRange(row, 2).setValue(wrapPasswordHash(computeSha256(tempPassword + ':' + newEmployeeId)));
      const profile = parseUserJson(sheet.getRange(row, 3).getValue());
      delete profile.failedLoginCount;
      delete profile.lockedAt;
      profile.mustChangePassword = true;
      sheet.getRange(row, 3).setValue(JSON.stringify(profile));
      clearPasswordCheckFailures(oldEmployeeId);
      clearPasswordCheckFailures(newEmployeeId);
    }
  } finally {
    lock.releaseLock();
  }

  // 사람이 보기 편한 읽기용 시트도 새 사번 이름으로 맞춰줌 (있을 때만)
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const oldReadable = ss.getSheetByName(READABLE_SHEET_PREFIX + oldEmployeeId);
    if (oldReadable && oldEmployeeId !== newEmployeeId) {
      oldReadable.setName(READABLE_SHEET_PREFIX + newEmployeeId);
    }
  } catch (renameErr) {}

  return jsonResponse(tempPassword ? { status: "success", tempPassword: tempPassword } : { status: "success" });
}

// 요청에 실려온 employeeId/passwordHash가 실제 관리자(ADMIN_EMPLOYEE_ID) 계정과 정확히
// 일치할 때만 true. 관리자 API 3개(목록/삭제/비밀번호초기화) 모두 이 검증을 통과해야만 동작함
function verifyAdmin(data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  const passwordHash = data.passwordHash || "";
  if (employeeId !== ADMIN_EMPLOYEE_ID || !passwordHash) return false;

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);
  if (row === -1) return false;

  const rowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
  if (checkPasswordHash(employeeId, rowValues[0], passwordHash)) return false;
  const adminProfile = parseUserJson(rowValues[1]);
  return !getLockDenialMessage(adminProfile) && !getAccountAccessDenialMessage(adminProfile);
}

function adminAuthFailedResponse() {
  return jsonResponse({ status: "error", message: "관리자 인증에 실패했습니다." });
}

// 관리자 화면: 가입된 모든 계정의 사번/이름/소속/기록개수/가입일/마지막저장일 목록
// (비밀번호 해시는 관리자 화면이라도 클라이언트로 절대 내려보내지 않음)
function handleAdminListUsers(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const sheet = getUsersSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return jsonResponse({ status: "success", users: [], trash: [], pendingApproval: [], defaultDisabledFeatures: getDefaultDisabledFeatures() });

  const rows = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  const now = new Date();
  const users = [];
  const trash = [];
  const pendingApproval = [];
  const purgeTargets = []; // 보관기한이 지나 이번에 완전히 삭제할 대상 { row, employeeId }
  const recordCounts = buildRecordCountsByUser(); // Records 시트로 이미 옮겨진 기록 개수 (사번별)

  rows.forEach(function(row, i) {
    const employeeId = String(row[0]).trim();
    const parsed = parseUserJson(row[2]);
    // 아직 마이그레이션 전이라 프로필 셀에 남아있는 레거시 records도 합쳐서 셈
    const legacyCount = parsed.records ? Object.keys(parsed.records).length : 0;
    const recordCount = legacyCount + (recordCounts[employeeId] || 0);

    // deletedAt이 있으면(가입 승인 거절도 이 필드를 씀) pending 여부와 무관하게 휴지통으로 분류함 -
    // 거절된 계정도 7일 보관기한 동안은 실수로 거절했을 때 복구할 수 있어야 하기 때문
    if (parsed.deletedAt) {
      const ageDays = (now.getTime() - new Date(parsed.deletedAt).getTime()) / (24 * 60 * 60 * 1000);

      if (ageDays >= TRASH_RETENTION_DAYS) {
        purgeTargets.push({ row: i + 2, employeeId: employeeId }); // 헤더가 1행이라 데이터는 2행부터 시작
        return;
      }

      trash.push({
        employeeId: employeeId,
        name: parsed.name || "",
        department: parsed.department || "",
        recordCount: recordCount,
        deletedAt: parsed.deletedAt,
        daysRemaining: Math.max(0, Math.ceil(TRASH_RETENTION_DAYS - ageDays)),
        disabledFeatures: Array.isArray(parsed.disabledFeatures) ? parsed.disabledFeatures : []
      });
      return;
    }

    // 아직 관리자 승인을 받지 못한 신규 가입 계정. 일반 계정 목록(users)이 아니라 별도 목록으로
    // 분리해서 관리자가 "승인 대기 중인 신규 가입자"를 바로 알아볼 수 있게 함
    if (parsed.pending) {
      pendingApproval.push({
        employeeId: employeeId,
        name: parsed.name || "",
        department: parsed.department || "",
        requestedAt: parsed.requestedAt || ""
      });
      return;
    }

    users.push({
      employeeId: employeeId,
      name: parsed.name || "",
      department: parsed.department || "",
      recordCount: recordCount,
      lastSaved: row[3] ? row[3].toString() : "",
      createdAt: row[4] ? row[4].toString() : "",
      disabledFeatures: Array.isArray(parsed.disabledFeatures) ? parsed.disabledFeatures : [],
      disabled: !!parsed.disabled,
      // 'manual'(관리자가 직접 비활성화) / 'inactive'(AUTO_DISABLE_INACTIVE_DAYS일 이상 미접속으로
      // autoDisableInactiveAccounts가 자동 비활성화) 구분. 이 기능 도입 전에 비활성화된 계정은 빈 문자열
      disabledReason: parsed.disabledReason || "",
      lastLoginAt: parsed.lastLoginAt || "",
      teamReportRole: getEffectiveTeamReportRole(parsed),
      // 관리자 목록 표에서 관리자 자신의 행을 구분해야 하는데, 프론트는 더 이상 ADMIN_EMPLOYEE_ID를
      // 모르므로(공개 저장소 노출 방지) 서버가 판별한 결과를 실어서 내려줌
      isAdmin: employeeId === ADMIN_EMPLOYEE_ID,
      // 로그인 실패 누적으로 지금 실제로 잠겨 있는지(15분이 지나 자동 해제됐으면 false)
      locked: !!getLockDenialMessage(parsed),
      aiApiKey: (typeof parsed.aiApiKey === "string") ? parsed.aiApiKey : "",
      passwordResetRequestedAt: parsed.passwordResetRequestedAt || ""
    });
  });

  // 개인 API 키가 다른 계정과 겹치는지 확인(빈 값은 제외) - 계정마다 자기 것만 쓰라고 만든
  // 기능인데 실수로 같은 키를 여러 계정에 넣어둔 경우를 관리자가 알아챌 수 있게 표시해줌
  const apiKeyCounts = {};
  users.forEach(function(u) {
    if (u.aiApiKey) apiKeyCounts[u.aiApiKey] = (apiKeyCounts[u.aiApiKey] || 0) + 1;
  });
  users.forEach(function(u) {
    u.duplicateApiKey = !!(u.aiApiKey && apiKeyCounts[u.aiApiKey] > 1);
    // 중복 확인이 끝났으니 화면으로는 앞 4자리·뒤 4자리만 보냄(관리자 로그인이 탈취돼도 전원 키가 새지 않게)
    if (u.aiApiKey) u.aiApiKey = maskApiKey(u.aiApiKey);
  });

  // 보관기한이 지난 휴지통 계정을 이 참에 완전 삭제. 행 번호가 밀리지 않도록 뒤에서부터 지움.
  // handleSaveState 등 다른 요청과 동시에 실행되면 행 삭제로 행 번호가 밀리면서 그 요청이
  // 엉뚱한(밀린) 행에 쓸 수 있으므로, handleSaveState와 같은 스크립트 잠금으로 순서를 보장함.
  // 행 번호는 잠금을 얻기 전(위 rows 스냅샷)에 계산한 것이라, 동시에 실행된 다른 요청이 먼저
  // 행을 지워 이미 밀려버렸을 수 있음 - 지우기 직전에 그 행의 사번이 여전히 기대한 사번인지
  // 다시 확인해서, 어긋나면(이미 처리됐거나 밀린 것) 건너뛰고 다음 조회 때 다시 시도함
  if (purgeTargets.length > 0) {
    purgeTargets.sort(function(a, b) { return b.row - a.row; });
    const purgeLock = LockService.getScriptLock();
    try {
      purgeLock.waitLock(30000);
      try {
        purgeTargets.forEach(function(target) {
          try {
            const currentId = String(sheet.getRange(target.row, 1).getValue()).trim();
            if (currentId !== target.employeeId) {
              Logger.log('purgeUserRow 건너뜀 (row ' + target.row + '): 사번 불일치(행이 이미 밀렸거나 처리됨) - 다음 조회 때 재시도');
              return;
            }
            purgeUserRow(sheet, target.row);
          } catch (purgeErr) {
            Logger.log('purgeUserRow 실패 (row ' + target.row + '): ' + purgeErr);
          }
        });
      } finally {
        purgeLock.releaseLock();
      }
    } catch (lockErr) {
      Logger.log('휴지통 자동삭제 잠금 획득 실패, 이번 요청에서는 건너뜀: ' + lockErr);
    }
  }

  return jsonResponse({ status: "success", users: users, trash: trash, pendingApproval: pendingApproval, defaultDisabledFeatures: getDefaultDisabledFeatures() });
}

// 자동 백업 시트(BACKUP_SHEET_NAME)는 사번 문자열로만 주인을 구분하므로, 계정 완전 삭제/사번 변경 때
// 다른 부속 데이터와 똑같이 지우거나 새 사번으로 옮겨야 함(보안 감사 지적). 둘 다 스크립트 잠금 안에서 호출됨
function deleteBackupsForUser(employeeId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BACKUP_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return;
  const ids = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === employeeId) sheet.deleteRow(i + 2);
  }
}

function renameBackupsOwner(oldEmployeeId, newEmployeeId) {
  if (oldEmployeeId === newEmployeeId) return;
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BACKUP_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return;
  const ids = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === oldEmployeeId) {
      lockEmployeeIdCellAsText(sheet, i + 2, 2);
      sheet.getRange(i + 2, 2).setValue(newEmployeeId);
    }
  }
}

// Users 시트의 특정 행(계정)과 그 계정의 부속 데이터(읽기용 시트, Records 시트 기록)를 전부 완전히 삭제함.
// 보관기한 만료 자동삭제와 관리자의 "즉시 삭제" 둘 다 이 함수를 씀
function purgeUserRow(sheet, rowNumber) {
  const purgedEmployeeId = String(sheet.getRange(rowNumber, 1).getValue()).trim();
  sheet.deleteRow(rowNumber);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const readable = ss.getSheetByName(READABLE_SHEET_PREFIX + purgedEmployeeId);
  if (readable) ss.deleteSheet(readable);
  deleteRecordsForUser(purgedEmployeeId);
  deleteLargeFieldsForUser(purgedEmployeeId);
  deleteTeamReportsForUser(purgedEmployeeId);
  deleteTeamWeeklyReportsForUser(purgedEmployeeId);
  deleteImageFolderForUser(purgedEmployeeId);
  deleteBackupsForUser(purgedEmployeeId); // 백업이 남으면 같은 사번으로 새로 가입한 사람이 이전 주인 기록을 복원할 수 있었음
  // 삭제가 시트에 확실히 반영된 뒤에 응답을 돌려주기 위함. 이게 없으면 이 요청 직후에 프론트가
  // 곧바로 보내는 adminListUsers 조회가 아직 안 지워진 상태를 읽어올 수 있어서(새로고침해야만
  // 사라지는 것처럼 보이는 원인), 관리자 화면에서 "즉시 삭제"를 눌러도 목록에 그대로 남아 보였음
  SpreadsheetApp.flush();
}

// 관리자 화면: 이 계정에서 조회/메모장/AI요약 탭의 어떤 세부 기능을 쓸 수 있는지 설정.
// disabledFeatures에 들어있는 키는 그 계정에서 안 보이게 됨
function handleAdminUpdateUserFeatures(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  const disabledFeatures = Array.isArray(data.disabledFeatures) ? data.disabledFeatures : [];

  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "대상 사번이 없습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const existingJson = sheet.getRange(row, 3).getValue() || "{}";
  let existingData = {};
  try { existingData = JSON.parse(existingJson); } catch (parseErr) { existingData = {}; }

  existingData.disabledFeatures = disabledFeatures;

  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

// 관리자 화면: 앞으로 새로 가입하는 계정에 기본으로 적용할 "꺼진 기능" 목록을 설정
// (이미 가입된 계정에는 영향 없음 - 그 계정들은 adminUpdateUserFeatures로 개별 조정)
function handleAdminSetDefaultFeatures(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const disabledFeatures = Array.isArray(data.disabledFeatures) ? data.disabledFeatures : [];
  PropertiesService.getScriptProperties().setProperty('DEFAULT_DISABLED_FEATURES', JSON.stringify(disabledFeatures));

  return jsonResponse({ status: "success" });
}

// 관리자 화면: 계정 삭제. 관리자 자신의 계정(ADMIN_EMPLOYEE_ID)은 잠금 방지를 위해 삭제 불가
// 관리자 화면: 계정 삭제 = 휴지통으로 이동(소프트 삭제). 실제로 행을 지우지 않고
// deletedAt만 표시해두며, TRASH_RETENTION_DAYS(7일)가 지나면 다음 목록 조회 때 완전히 삭제됨
function handleAdminDeleteUser(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "삭제할 사번이 없습니다." });
  }
  if (targetEmployeeId === ADMIN_EMPLOYEE_ID) {
    return jsonResponse({ status: "error", message: "관리자 계정 자신은 삭제할 수 없습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
  existingData.deletedAt = new Date().toISOString();
  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

// 관리자 화면: 휴지통에 있는 계정을 원래대로 복구 (보관기한 안에만 가능)
function handleAdminRestoreUser(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "복구할 사번이 없습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다. 보관기한이 지나 이미 완전히 삭제되었을 수 있습니다." });
  }

  const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
  delete existingData.deletedAt;
  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

// 관리자 화면: 승인 대기 중인 신규 가입 계정을 승인. pending/requestedAt 표시만 지우면
// 그 순간부터 getAccountAccessDenialMessage가 더 이상 막지 않아 일반 계정과 동일하게 동작함.
// 거절은 별도 액션 없이 handleAdminDeleteUser(휴지통 이동)를 그대로 재사용함
function handleAdminApproveUser(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "승인할 사번이 없습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
  delete existingData.pending;
  delete existingData.requestedAt;
  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

// 관리자 화면: 휴지통에 있는 계정을 보관기한(7일)까지 기다리지 않고 즉시 완전히 삭제.
// 휴지통에 있는 계정(deletedAt이 있는 계정)만 대상으로 하고, 되돌릴 수 없음
function handleAdminPurgeUser(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "삭제할 사번이 없습니다." });
  }
  if (targetEmployeeId === ADMIN_EMPLOYEE_ID) {
    return jsonResponse({ status: "error", message: "관리자 계정 자신은 삭제할 수 없습니다." });
  }

  const sheet = getUsersSheet();

  // handleAdminListUsers의 보관기한 자동삭제, handleSaveState 등과 같은 스크립트 잠금을 써서
  // 행 조회부터 삭제까지 한 번에 처리함 - 그렇지 않으면 동시에 실행된 다른 요청이 행을 밀거나
  // 쓰는 사이에 엉뚱한 행을 지우거나 덮어쓰는 경쟁 상태가 생길 수 있음
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청과 겹쳐서 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }
  try {
    const row = findUserRow(sheet, targetEmployeeId);
    if (row === -1) {
      return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
    }

    const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
    if (!existingData.deletedAt) {
      return jsonResponse({ status: "error", message: "휴지통에 있는 계정만 즉시 삭제할 수 있습니다." });
    }

    purgeUserRow(sheet, row);
  } finally {
    lock.releaseLock();
  }

  return jsonResponse({ status: "success" });
}

// 관리자 화면: 계정 활성화/비활성화. 비활성화된 계정은 데이터는 그대로 두고 로그인만 거부됨
function handleAdminSetUserDisabled(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  const disabled = !!data.disabled;

  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "대상 사번이 없습니다." });
  }
  if (targetEmployeeId === ADMIN_EMPLOYEE_ID) {
    return jsonResponse({ status: "error", message: "관리자 계정 자신은 비활성화할 수 없습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
  if (disabled) {
    existingData.disabled = true;
    existingData.disabledReason = 'manual'; // 관리자 목록 화면에서 자동 비활성화(inactive)와 구분해서 보여주기 위함
  } else {
    delete existingData.disabled;
    delete existingData.disabledReason;
  }
  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

// Users 시트의 "마지막 저장"(4열)/"계정 생성일"(5열)은 new Date().toLocaleString('ko-KR') 형식
// ("2024. 1. 15. 오후 3:45:30")으로 저장돼 있어서 new Date(문자열)로는 못 알아듣고 Invalid Date가
// 됨(V8 런타임 기준). autoDisableInactiveAccounts()가 lastLoginAt이 아직 없는 예전 계정도 판단할
// 수 있도록, 이 형식만 직접 정규식으로 분해해서 Date로 되돌려줌. 형식이 안 맞으면 null을 돌려줌
function parseKoreanLocaleDate(str) {
  if (!str) return null;
  const m = String(str).match(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.?\s*(오전|오후)?\s*(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (!m) return null;
  let hour = parseInt(m[5], 10);
  if (m[4] === '오후' && hour < 12) hour += 12;
  if (m[4] === '오전' && hour === 12) hour = 0;
  const date = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), hour, parseInt(m[6], 10), m[7] ? parseInt(m[7], 10) : 0);
  return isNaN(date.getTime()) ? null : date;
}

// 이 계정을 마지막으로 실제 사용한 시각을 추정함. profile.lastLoginAt(이 기능 도입 이후의 로그인,
// ISO 문자열)을 최우선으로 쓰고, 아직 한 번도 새로 로그인한 적 없는 예전 계정은 시트의
// "마지막 저장" → "계정 생성일" 순으로 대신 씀. 셋 다 없거나 못 알아보는 형식이면 null(판단 보류)
function getLastActiveDate(profile, userRow) {
  if (profile.lastLoginAt) {
    const d = new Date(profile.lastLoginAt);
    if (!isNaN(d.getTime())) return d;
  }
  return parseKoreanLocaleDate(userRow[3]) || parseKoreanLocaleDate(userRow[4]) || null;
}

// AUTO_DISABLE_INACTIVE_DAYS일 넘게 로그인하지 않은 계정을 자동으로 비활성화함. 관리자 계정,
// 이미 비활성화됐거나 휴지통에 있거나 승인 대기 중인 계정은 건드리지 않음(이미 접근이 막혀있거나
// 별도 절차로 다뤄야 하는 상태라서). 시간 기반 트리거로 매일 실행되도록
// setupAutoDisableInactiveAccountsTrigger()를 Apps Script 편집기에서 한 번 실행해둬야 함
function autoDisableInactiveAccounts() {
  const sheet = getUsersSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const thresholdMs = AUTO_DISABLE_INACTIVE_DAYS * 24 * 60 * 60 * 1000;
  // 예전엔 처음에 한 번 읽은 행 번호로 나중에 썼는데, 그 사이 위쪽 행이 완전 삭제되면 다음 사람 행에
  // 엉뚱한 프로필(API 키 포함)을 덮어쓸 수 있었고, 잠금도 없어 동시에 바뀐 값을 되돌렸음(보안 감사 지적).
  // 그래서 처음 읽은 값으로는 "대상 사번"만 고르고, 실제 쓰기는 잠금 안에서 사번으로 행을 다시 찾아
  // 최신 값을 다시 읽은 뒤 disabled/disabledReason만 바꿈
  function isInactiveTarget(employeeId, profile, userRow) {
    if (!employeeId || employeeId === ADMIN_EMPLOYEE_ID) return false;
    if (profile.disabled || profile.deletedAt || profile.pending) return false;
    const lastActive = getLastActiveDate(profile, userRow);
    if (!lastActive) return false; // 마지막 활동 시각을 전혀 알 수 없으면 건드리지 않음(안전 우선)
    return Date.now() - lastActive.getTime() >= thresholdMs;
  }

  const targets = [];
  sheet.getRange(2, 1, lastRow - 1, 5).getValues().forEach(function(row) {
    const employeeId = String(row[0]).trim();
    if (isInactiveTarget(employeeId, parseUserJson(row[2]), row)) targets.push(employeeId);
  });
  if (targets.length === 0) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    targets.forEach(function(employeeId) {
      const r = findUserRow(sheet, employeeId);
      if (r === -1) return;
      const current = sheet.getRange(r, 1, 1, 5).getValues()[0];
      const profile = parseUserJson(current[2]);
      if (!isInactiveTarget(employeeId, profile, current)) return;
      profile.disabled = true;
      profile.disabledReason = 'inactive'; // 관리자 목록 화면에서 관리자가 직접 끈 것(manual)과 구분해서 보여줌
      sheet.getRange(r, 3).setValue(JSON.stringify(profile));
    });
  } finally {
    lock.releaseLock();
  }
}

// Apps Script 편집기에서 이 함수를 딱 한 번 직접 실행(▶ 실행)해두면, 매일 새벽 3시경 자동으로
// autoDisableInactiveAccounts()가 돌면서 5일 이상 미접속 계정을 비활성화함. 이미 등록돼 있으면
// 중복 등록을 막기 위해 기존 트리거를 지우고 새로 만듦(설정을 바꿔 다시 실행해도 안전함)
function setupAutoDisableInactiveAccountsTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'autoDisableInactiveAccounts') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('autoDisableInactiveAccounts')
    .timeBased()
    .everyDays(1)
    .atHour(3)
    .create();
}

// 관리자 화면: 팀 보고 계층에서의 역할(팀원/파트장/팀장) 지정. 팀원이 제출할 때는 파트장·팀장 중에서,
// 파트장이 제출할 때는 팀장 중에서만 제출 대상을 고를 수 있게 되는 기준이 되는 값 (role이 빈 문자열이면 미지정으로 되돌림)
function handleAdminSetTeamReportRole(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  const role = (data.role || "").toString().trim();

  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "대상 사번이 없습니다." });
  }
  if (role && TEAM_REPORT_ROLES.indexOf(role) === -1) {
    return jsonResponse({ status: "error", message: "올바르지 않은 역할입니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
  if (role) {
    existingData.teamReportRole = role;
  } else {
    delete existingData.teamReportRole;
  }
  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

// 관리자 초기화용 임시 비밀번호(10자리). 헷갈리기 쉬운 문자(0/o, 1/l/i)는 뺌
// ===== 관리자 계정 일회용 복구 (Apps Script 편집기에서 직접 ▶실행) =====
// 관리자 사번을 Users 시트 A열과 스크립트 속성(ADMIN_EMPLOYEE_ID)에서 직접 바꾸면, 비밀번호 해시가
// "비밀번호:사번"으로 만들어지는 구조라 새 사번으로는 원래 비밀번호가 맞지 않게 됨. 이 함수를 편집기에서
// 한 번 실행하면 현재 ADMIN_EMPLOYEE_ID 계정의 비밀번호를 임시 비밀번호(ADMIN_RECOVERY_TEMP_PASSWORD,
// 새 사번 기준)로 바꾸고, 로그인 잠금 기록을 지우고, 다음 로그인 때 새 비밀번호를 정하게 함.
// doGet/doPost에 연결돼 있지 않아 웹에서는 호출할 수 없음. 실행 직후 바로 로그인해서 비밀번호를 바꾸고,
// 복구가 끝나면 이 함수는 지워도 됨
const ADMIN_RECOVERY_TEMP_PASSWORD = "1234";

function resetAdminAccount() {
  const configuredId = normalizeEmployeeId(PropertiesService.getScriptProperties().getProperty('ADMIN_EMPLOYEE_ID'));
  if (!configuredId) {
    Logger.log("중단: 스크립트 속성 ADMIN_EMPLOYEE_ID가 비어 있습니다. 먼저 새 관리자 사번을 속성에 등록하세요.");
    return;
  }
  if (!EMPLOYEE_ID_PATTERN.test(configuredId)) {
    Logger.log("중단: ADMIN_EMPLOYEE_ID(" + configuredId + ")가 숫자 7자리가 아닙니다.");
    return;
  }
  getPasswordPepper(); // 잠금 안에서 처음 만들며 잠금이 겹치지 않도록 미리 준비
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getUsersSheet();
    const row = findUserRow(sheet, configuredId);
    if (row === -1) {
      Logger.log("중단: Users 시트 A열에서 사번 " + configuredId + " 행을 찾지 못했습니다. A열 값(앞자리 0, 공백)을 확인하세요.");
      return;
    }
    sheet.getRange(row, 2).setValue(wrapPasswordHash(computeSha256(ADMIN_RECOVERY_TEMP_PASSWORD + ':' + configuredId)));
    const profile = parseUserJson(sheet.getRange(row, 3).getValue());
    delete profile.failedLoginCount;
    delete profile.lockedAt;
    profile.mustChangePassword = true;
    sheet.getRange(row, 3).setValue(JSON.stringify(profile));
    clearPasswordCheckFailures(configuredId);
    Logger.log("완료: 관리자 " + configuredId + " 계정을 임시 비밀번호로 초기화했습니다. 지금 바로 이 사번과 임시 비밀번호로 로그인해 새 비밀번호를 정하세요.");
  } finally {
    lock.releaseLock();
  }
}

function generateTempPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const hex = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  let password = "";
  for (let i = 0; i < 10; i++) {
    password += alphabet.charAt(parseInt(hex.substr(i * 3, 2), 16) % alphabet.length);
  }
  return password;
}

// 관리자 화면: 비밀번호 초기화. 예전엔 새 비밀번호가 사번 자체라서, 누군가 남의 사번으로 재설정
// 요청을 넣고 관리자가 초기화하면 요청자가 "사번/사번"으로 먼저 로그인해 계정을 가로챌 수 있었음.
// 이제 서버가 임시 비밀번호를 만들어 관리자에게만 돌려주고(관리자가 본인에게 직접 전달),
// 다음 로그인 때 새 비밀번호로 바꾸기 전까지는 다른 모든 요청을 막음(mustChangePassword).
// 예전 프론트가 보내던 newPasswordHash는 무시함
function handleAdminResetPassword(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "요청 정보가 올바르지 않습니다." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const tempPassword = generateTempPassword();
  sheet.getRange(row, 2).setValue(wrapPasswordHash(computeSha256(tempPassword + ':' + targetEmployeeId)));

  // 이 초기화가 자가 재설정 요청에 대한 응답이었다면, 처리됐으니 요청 표시를 지움.
  // 비밀번호 초기화는 곧 잠금 해제이기도 해야 하므로(그렇지 않으면 관리자가 방금 알려준
  // 새 비밀번호로도 잠금이 풀릴 때까지 기다려야 하는 모순이 생김) 실패 기록도 함께 지움
  const existingData = parseUserJson(sheet.getRange(row, 3).getValue());
  delete existingData.passwordResetRequestedAt;
  delete existingData.failedLoginCount;
  delete existingData.lockedAt;
  existingData.mustChangePassword = true;
  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));
  clearPasswordCheckFailures(targetEmployeeId);

  return jsonResponse({ status: "success", tempPassword: tempPassword });
}

// 관리자 화면: 다른 계정의 이름/소속을 수정. 그 계정의 데이터(JSON) 안 name/department
// 필드만 바꿔치기하고 나머지(활동기록 등)는 그대로 둠
function handleAdminUpdateUserInfo(data) {
  if (!verifyAdmin(data)) return adminAuthFailedResponse();

  const targetEmployeeId = normalizeEmployeeId(data.targetEmployeeId);
  const newName = (data.name || "").toString().trim();
  const newDepartment = (data.department || "").toString().trim();

  if (!targetEmployeeId) {
    return jsonResponse({ status: "error", message: "대상 사번이 없습니다." });
  }
  if (!newName) {
    return jsonResponse({ status: "error", message: "이름을 입력해주세요." });
  }
  if (!newDepartment) {
    return jsonResponse({ status: "error", message: "소속을 입력해주세요." });
  }

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, targetEmployeeId);
  if (row === -1) {
    return jsonResponse({ status: "error", message: "존재하지 않는 사번입니다." });
  }

  const existingJson = sheet.getRange(row, 3).getValue() || "{}";
  let existingData = {};
  try { existingData = JSON.parse(existingJson); } catch (parseErr) { existingData = {}; }

  existingData.name = newName;
  existingData.department = newDepartment;

  sheet.getRange(row, 3).setValue(JSON.stringify(existingData));

  return jsonResponse({ status: "success" });
}

function handleSaveState(data, rawBody) {
  const timing = startTiming();
  const employeeId = normalizeEmployeeId(data.employeeId);
  const passwordHash = data.passwordHash || "";

  if (!employeeId || !passwordHash) {
    return jsonResponse({ status: "error", message: "로그인 정보가 없어 저장할 수 없습니다. 다시 로그인해주세요." });
  }

  // 여러 사람이 거의 동시에 저장을 눌러도 한 번에 하나씩만 처리되도록 잠금을 걺.
  // 잠금이 없으면 Records 시트를 읽고-고치고-쓰는 중간에 다른 저장 요청이 끼어들어
  // 서로 덮어쓰면서 방금 저장한 내용이 유실될 수 있음
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 저장 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }
  markTiming(timing, "lockWait");

  // 저장이 성공하면(락 안에서) 이 값을 채워서, 락을 놓은 뒤에 사람이 보기 편한 시트를 갱신함.
  // updateReadableSheet는 이 계정 전용 시트만 건드리는 파생 데이터라 다른 사람의 저장과
  // 충돌할 일이 없는데, 락(스크립트 전체가 공유하는 잠금) 안에서 매번 전체를 다시 그리면
  // 그동안 다른 모든 사람의 저장 요청이 불필요하게 대기하게 됨
  let readableUpdatePayload = null;
  let newServerUpdatedAt = null;
  let recordsSafetyBlocked = false;
  let existingRecordCount = 0;
  try {
    const sheet = getUsersSheet();
    const row = findUserRow(sheet, employeeId);

    if (row === -1) {
      return jsonResponse({ status: "error", message: "등록되지 않은 사번입니다. 다시 로그인해주세요." });
    }

    // 비밀번호 해시(2열)와 프로필 JSON(3열)을 각각 따로 읽지 않고 한 번에 묶어서 읽음
    const userRowValues = sheet.getRange(row, 2, 1, 2).getValues()[0];
    const passwordError = checkPasswordHash(employeeId, userRowValues[0], passwordHash);
    if (passwordError) {
      return jsonResponse({ status: "error", message: passwordError });
    }

    const existingJson = userRowValues[1] || "{}";

    // 안전장치 1: 기존에 기록이 있었는데 빈 데이터로 덮어쓰려는 경우 거부
    let existingProfile = {};
    try { existingProfile = JSON.parse(existingJson); } catch (e2) { existingProfile = {}; }

    const denialMessage = getAccountAccessDenialMessage(existingProfile);
    if (denialMessage) {
      return jsonResponse({ status: "error", message: denialMessage });
    }

    // 여러 기기 동시 사용 보호: 클라이언트가 마지막으로 받은 서버 저장 버전(baseUpdatedAt)이 지금 서버
    // 버전과 다르면, 그 사이 다른 기기가 저장한 것이므로 덮어쓰지 않고 충돌로 돌려보냄. 클라이언트가
    // 서버 최신 내용을 받아 자기 변경분과 합친 뒤 다시 저장함. baseUpdatedAt을 안 보내는 예전 버전
    // 화면(캐시)이나 서버에 아직 버전이 없는 계정은 예전처럼 그대로 저장함
    const clientBase = data.baseUpdatedAt;
    if (!data.forceOverwrite && clientBase !== undefined && clientBase !== null &&
        existingProfile.serverUpdatedAt && Number(clientBase) !== Number(existingProfile.serverUpdatedAt)) {
      return jsonResponse({
        status: "error",
        conflict: true,
        serverUpdatedAt: existingProfile.serverUpdatedAt,
        message: "다른 기기에서 더 최근에 저장된 내용이 있습니다."
      });
    }

    // Records 시트를 이 요청 안에서 딱 한 번만 읽어서, 기존 기록 조회와 아래 저장 시
    // 인덱스 구성 양쪽에 재사용함 (락 구간 안이라 그 사이 다른 요청이 끼어들 수 없어 안전함)
    const recordsSheet = getRecordsSheet();
    const recordsRows = readOwnerRowsSparse(recordsSheet, employeeId);

    // ProfileLargeFields 시트도 마찬가지로 딱 한 번만 읽어서 백업 스냅샷 조회와 아래 저장 시
    // 인덱스 구성 양쪽에 재사용함
    const largeFieldsSheet = getLargeFieldsSheet();
    const largeFieldsRows = readOwnerRowsSparse(largeFieldsSheet, employeeId);
    markTiming(timing, "read");

    // partial=true: 클라이언트가 마지막으로 서버와 맞춘 뒤 바뀐 항목만 보낸 저장(매번 몇 년치 전체를
    // 올리지 않기 위함). 이때 records에는 recordsMonths에 적힌 달의 전체 내용만 들어있고, 안 보낸
    // 항목/달은 서버에 있는 값을 그대로 둠. partial이 아니면 예전처럼 전체 상태로 보고 통째로 저장함
    const isPartial = data.partial === true;
    const recordsMonths = isPartial
      ? (Array.isArray(data.recordsMonths) ? data.recordsMonths.filter(function(ym) { return /^\d{4}-\d{2}$/.test(String(ym)); }) : [])
      : null;

    const existingRecords = loadMergedRecords(employeeId, existingProfile, recordsRows);
    existingRecordCount = Object.keys(existingRecords).length;

    // 이번 저장이 끝난 뒤의 전체 기록
    let finalRecords;
    if (isPartial) {
      finalRecords = {};
      const sentMonth = {};
      recordsMonths.forEach(function(ym) { sentMonth[ym] = true; });
      for (const dateStr in existingRecords) {
        if (!sentMonth[getYearMonth(dateStr)]) finalRecords[dateStr] = existingRecords[dateStr];
      }
      for (const dateStr in (data.records || {})) {
        if (sentMonth[getYearMonth(dateStr)]) finalRecords[dateStr] = data.records[dateStr];
      }
    } else {
      finalRecords = data.records || {};
    }
    const touchesRecords = !isPartial || recordsMonths.length > 0;

    // 기존에 활동기록이 있었는데 이번 저장 결과가 빈 데이터라면, 진짜로 다 지운 게 아니라 뭔가 꼬인
    // 것일 가능성이 높으므로 활동기록만 이번 저장에서 건너뜀(기존 기록은 그대로 보존). 예전에는
    // 이 경우 요청 전체를 거부해서 할 일/메모/카테고리 순서 같은 무관한 변경사항까지 매번 함께
    // 저장 실패했는데(한 번 이 상태에 빠지면 새로고침 전까지 그 어떤 저장도 안 되는 문제가 있었음),
    // 이제는 활동기록만 보류하고 나머지는 평소처럼 저장함
    recordsSafetyBlocked = touchesRecords && existingRecordCount >= 1 && Object.keys(finalRecords).length === 0;

    const dataToSave = {};
    if (isPartial) {
      // 안 보낸 항목은 지금 서버 값을 그대로 유지
      for (const key in existingProfile) {
        if (key === 'records') continue;
        dataToSave[key] = existingProfile[key];
      }
    }
    for (const key in data) {
      if (key === 'employeeId' || key === 'passwordHash' || key === 'records') continue;
      if (key === 'baseUpdatedAt' || key === 'forceOverwrite' || key === 'serverUpdatedAt') continue; // 저장 버전은 서버만 관리
      if (key === 'partial' || key === 'recordsMonths' || key === 'action') continue;
      dataToSave[key] = data[key];
    }

    // 대용량 필드는 ProfileLargeFields 시트로 따로 저장함. 이번에 보낸 값이 있으면 그 값을, 안 보냈더라도
    // 아직 프로필 셀에 남아있는(이 기능 도입 전부터 있던) 값이면 이번 기회에 시트로 옮겨서 프로필 셀을 가볍게 함
    const migratedLargeFields = {};
    const largePrefix = employeeId + "|";
    for (let i = 0; i < largeFieldsRows.length; i++) {
      if (String(largeFieldsRows[i][0]).trim() + "|" === largePrefix) migratedLargeFields[String(largeFieldsRows[i][1]).trim()] = true;
    }
    const largeData = {};
    LARGE_FIELD_KEYS.forEach(function(key) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        largeData[key] = data[key];
      } else if (Object.prototype.hasOwnProperty.call(existingProfile, key) && !migratedLargeFields[key]) {
        largeData[key] = existingProfile[key];
      }
      delete dataToSave[key];
    });

    // deletedAt(휴지통)/disabled(비활성화)/disabledReason(수동/자동 비활성화 구분)/isTeamLead(예전
    // 팀장 지정)/teamReportRole(팀 보고 역할)/lastLoginAt(마지막 로그인, 자동 비활성화 판단용)/
    // failedLoginCount·lockedAt(로그인 실패 잠금)은 서버(관리자 기능 또는 로그인 처리)만 관리하는
    // 필드라 클라이언트가 보내는 getFullState()에는 포함되지 않음 - 그대로 두면 다음 자동저장 때
    // 사라지므로 여기서 되살려줌. failedLoginCount/lockedAt을 안 살리면, 같은 계정으로 이미
    // 로그인돼 있는 다른 기기의 평범한 자동저장 한 번만으로 브루트포스 잠금 카운트가 조용히
    // 리셋되는 보안 허점이 생기므로 특히 중요함.
    // 클라이언트가 이 필드들을 보내와도 절대 그 값을 쓰지 않고 항상 서버 값으로 덮어씀 - 예전엔 "서버에
    // 값이 있을 때만" 되살려서, 역할이 없는 계정이 저장 요청에 teamReportRole:"teamLead"를 끼워 넣으면
    // 스스로 팀장이 될 수 있었음. 응답에만 싣는 표시용 필드(RESPONSE_ONLY_PROFILE_KEYS)는 저장하지 않음
    SERVER_MANAGED_PROFILE_KEYS.forEach(function(key) {
      delete dataToSave[key];
      if (existingProfile[key] !== undefined) dataToSave[key] = existingProfile[key];
    });
    RESPONSE_ONLY_PROFILE_KEYS.forEach(function(key) { delete dataToSave[key]; });
    // 이번 저장의 새 버전. 응답으로 돌려줘서 클라이언트가 다음 저장 때 기준 버전으로 씀
    newServerUpdatedAt = Math.max(Date.now(), Number(existingProfile.serverUpdatedAt || 0) + 1);
    dataToSave.serverUpdatedAt = newServerUpdatedAt;
    // records는 더 이상 프로필 셀에 저장하지 않음 - Records 시트로 따로 저장함
    const jsonToSave = JSON.stringify(dataToSave);

    // 시트에 쓰기 전에 크기 검사와 조각 나누기를 전부 끝냄. 여기서 걸리면 아무것도 쓰지 않은 채
    // 이유를 알려주므로, 일부만 저장되고 버전만 올라가 충돌이 반복되는 상태가 생기지 않음
    if (jsonToSave.length > CELL_MAX_CHARS) {
      const sizes = Object.keys(dataToSave).map(function(k) { return { k: k, n: JSON.stringify(dataToSave[k] === undefined ? null : dataToSave[k]).length }; })
        .sort(function(a, b) { return b.n - a.n; }).slice(0, 3)
        .map(function(x) { return x.k + " " + x.n + "자"; }).join(", ");
      return jsonResponse({ status: "error", tooLarge: true, message: "설정 데이터가 너무 커서(" + jsonToSave.length + "자) 저장할 수 없습니다. 큰 항목: " + sizes });
    }
    let recordsPlan = null;
    let largeFieldsPlan = null;
    try {
      if (!recordsSafetyBlocked && touchesRecords) {
        recordsPlan = prepareRecordsSave(employeeId, isPartial ? (data.records || {}) : finalRecords, recordsRows, recordsMonths);
      }
      largeFieldsPlan = prepareLargeFieldsSave(employeeId, largeData, largeFieldsRows);
    } catch (prepareErr) {
      return jsonResponse({ status: "error", tooLarge: true, message: prepareErr.message || prepareErr.toString() });
    }

    // 안전장치 2: 직전 상태 자동 백업(사번별, 한 시간 구간마다 달별로 한 번). 백업 실패는 저장을 막지 않음
    try {
      const affectedMonths = {};
      if (touchesRecords) {
        if (isPartial) recordsMonths.forEach(function(ym) { affectedMonths[ym] = true; });
        else for (const dateStr in finalRecords) affectedMonths[getYearMonth(dateStr)] = true;
      }
      backupBeforeSaveIfDue(employeeId, existingProfile, existingRecords, largeFieldsRows, affectedMonths);
    } catch (backupErr) {
      Logger.log("자동 백업 실패: " + backupErr);
    }

    // 기록/대용량 필드를 먼저 쓰고, 저장 버전(serverUpdatedAt)이 담긴 프로필은 맨 마지막에 씀.
    // 중간에 실패하면 버전이 안 올라가므로 클라이언트가 같은 기준 버전으로 그대로 다시 시도할 수 있음
    markTiming(timing, "prepareAndBackup");
    if (recordsPlan) recordsPlan.apply();
    largeFieldsPlan.apply();
    sheet.getRange(row, 3, 1, 2).setValues([[jsonToSave, new Date().toLocaleString('ko-KR')]]);
    // 새 행이 끝에 붙었거나 이 사람 행이 흩어져 있으면 사번별로 모아둠(다음 로그인·저장에서 읽는 양이 줄어듦).
    // 정렬은 성능용이라 실패해도 저장 결과에는 영향이 없음
    try {
      if ((recordsPlan && recordsPlan.appendCount) || recordsRows.ownerScattered) sortOwnerDataSheet(recordsSheet);
      if (largeFieldsPlan.appendCount || largeFieldsRows.ownerScattered) sortOwnerDataSheet(largeFieldsSheet);
    } catch (sortErr) {
      Logger.log("데이터 시트 정렬 실패(저장은 완료됨): " + sortErr);
    }
    markTiming(timing, "write");

    // 사람이 보기 편한 시트는 기록/카테고리/일정이 바뀐 경우에만 다시 그림(할일·메모만 바뀐 저장까지
    // 매번 시트 전체를 지우고 다시 그리면 저장이 느려짐)
    const touchesReadable = !isPartial || touchesRecords ||
      ['categories', 'archivedCategories', 'events'].some(function(k) { return Object.prototype.hasOwnProperty.call(data, k); });
    // 다만 입력 중 자동저장마다 몇 년치를 다시 그리면 저장이 그만큼 느려지므로, 사번당 READABLE_REFRESH_MIN_MS에
    // 한 번만 바로 그리고 그 사이 저장은 "다시 그릴 것" 표시만 남김(시간 트리거가 몇 분 뒤 최신 내용으로 그림)
    if (touchesReadable) {
      if (isReadableRefreshDue(employeeId)) {
        const existingFullProfile = applyLargeFieldsToProfile(employeeId, Object.assign({}, existingProfile), largeFieldsRows);
        // 활동기록을 이번에 건너뛰었다면(recordsSafetyBlocked) 사람이 보기 편한 시트도 빈 기록이 아니라 기존 기록 그대로 유지
        readableUpdatePayload = Object.assign({}, existingFullProfile, dataToSave, largeData, { records: recordsSafetyBlocked ? existingRecords : finalRecords });
        setReadablePending(employeeId, false);
      } else {
        setReadablePending(employeeId, true);
        ensureReadableFlushTrigger();
      }
    }
  } finally {
    lock.releaseLock();
  }

  if (readableUpdatePayload) {
    markReadableRefreshed(employeeId);
    markTiming(timing, "beforeReadable");
    updateReadableSheetWithRetry(employeeId, readableUpdatePayload);
  }
  logTiming("save", timing);

  if (recordsSafetyBlocked) {
    return jsonResponse({
      status: "success",
      serverUpdatedAt: newServerUpdatedAt,
      recordsSkipped: true,
      message: "활동기록 " + existingRecordCount + "일치가 저장되어 있는데 이번 요청은 빈 데이터라 활동기록만 저장하지 않았습니다(다른 변경사항은 정상 저장됨). 정말로 기록을 전부 지운 것이 맞다면 페이지를 새로고침한 뒤 다시 저장해주세요."
    });
  }

  return jsonResponse({ status: "success", serverUpdatedAt: newServerUpdatedAt });
}

// ===== 자동 백업 =====
// 백업 시트는 [백업 시각, 사번, 데이터(JSON)] 한 줄 = 한 번의 백업. 최신이 위(2행)에 옴.
// 사번별로 BACKUP_WINDOW_SECONDS 구간 안에서는 같은 달(또는 프로필)을 한 번만 백업함 - 그 구간이 시작되기
// "직전 상태"가 남으므로, 입력할 때마다 자동저장이 일어나도 되돌릴 시점이 금방 밀려나지 않음
function backupBeforeSaveIfDue(employeeId, existingProfile, existingRecords, largeFieldsRows, affectedMonths) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "backupWindow:" + employeeId;
  const now = Date.now();
  let windowState = null;
  try { windowState = JSON.parse(cache.get(cacheKey) || "null"); } catch (parseErr) { windowState = null; }
  if (!windowState || !windowState.start || now - windowState.start > BACKUP_WINDOW_SECONDS * 1000) {
    windowState = { start: now, keys: [] };
  }

  const dueMonths = Object.keys(affectedMonths).filter(function(ym) { return windowState.keys.indexOf(ym) === -1; });
  const profileDue = windowState.keys.indexOf("_profile") === -1;
  if (dueMonths.length === 0 && !profileDue) return;

  const backupRecords = {};
  const dueSet = {};
  dueMonths.forEach(function(ym) { dueSet[ym] = true; });
  for (const dateStr in existingRecords) {
    if (dueSet[getYearMonth(dateStr)]) backupRecords[dateStr] = existingRecords[dateStr];
  }
  const profileForBackup = applyLargeFieldsToProfile(employeeId, Object.assign({}, existingProfile), largeFieldsRows);
  delete profileForBackup.records;
  writeBackupRow(employeeId, profileForBackup, backupRecords);

  windowState.keys = windowState.keys.concat(dueMonths);
  if (profileDue) windowState.keys.push("_profile");
  const remainingSeconds = Math.max(60, Math.ceil((windowState.start + BACKUP_WINDOW_SECONDS * 1000 - now) / 1000));
  cache.put(cacheKey, JSON.stringify(windowState), remainingSeconds);
}

// 백업 한 줄을 맨 위에 추가하고, 이 사번의 오래된 백업/전체 한도를 넘는 줄을 정리함.
// 셀 한도를 넘으면 대용량 필드부터 빼고, 그래도 넘으면 기록만 남기고, 그래도 넘으면 이번 백업은 건너뜀
// (예전에는 행을 먼저 끼워넣고 값을 나중에 써서, 쓰기가 실패하면 내용 없는 백업 줄이 남았음)
function writeBackupRow(employeeId, profile, records) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let backupSheet = ss.getSheetByName(BACKUP_SHEET_NAME);
  if (!backupSheet) {
    backupSheet = ss.insertSheet(BACKUP_SHEET_NAME);
    backupSheet.getRange(1, 1, 1, 3).setValues([["백업 시각", "사번", "데이터(JSON)"]]);
  }

  let payloadJson = JSON.stringify(Object.assign({}, profile, { records: records }));
  if (payloadJson.length > CELL_MAX_CHARS) {
    const slimProfile = Object.assign({}, profile);
    LARGE_FIELD_KEYS.forEach(function(k) { delete slimProfile[k]; });
    payloadJson = JSON.stringify(Object.assign({}, slimProfile, { records: records }));
  }
  if (payloadJson.length > CELL_MAX_CHARS) {
    payloadJson = JSON.stringify({ records: records });
  }

  // 예전에는 맨 위(2행)에 행을 끼워 넣어서 백업이 생길 때마다 시트 전체가 한 칸씩 밀렸음(행이 많을수록 느림).
  // 이제 맨 아래에 붙이고, D열에 정렬용 시각(ms)을 남겨 목록·정리 때 최신순을 이 값으로 판단함
  if (!backupSheet.getRange(1, 4).getValue()) backupSheet.getRange(1, 4).setValues([["정렬키"]]);
  const savedAt = new Date().toLocaleString('ko-KR');
  const sortKey = Date.now();
  let rows;
  if (payloadJson.length <= CELL_MAX_CHARS) {
    rows = [[savedAt, employeeId, payloadJson, sortKey, ""]];
  } else {
    // 기록만 남겨도 셀 한도를 넘으면(기록이 아주 많은 달) 예전에는 백업을 건너뛰었음. 이제 활동기록 저장과 같은
    // 방식으로 날짜 단위로 잘라 여러 행에 나눠 쓰고, E열에 같은 묶음 ID를 넣어 목록·되돌리기·정리 때 한 건으로 다룸.
    // 각 행에는 몇 번째 조각인지(backupPart/backupParts)를 넣어 되돌릴 때 빠진 조각이 없는지 확인함
    let chunks;
    try {
      chunks = splitRecordsMonthIntoChunks(records, "backup");
    } catch (chunkErr) {
      Logger.log("백업 데이터를 나눌 수 없어 건너뜀: " + employeeId + " " + chunkErr);
      return;
    }
    const groupId = "b" + sortKey + "_" + Utilities.getUuid().replace(/-/g, "").slice(0, 8);
    rows = chunks.map(function(chunk, i) {
      return [savedAt, employeeId, JSON.stringify({ records: chunk, backupPart: i + 1, backupParts: chunks.length }), sortKey, groupId];
    });
    if (!backupSheet.getRange(1, 5).getValue()) backupSheet.getRange(1, 5).setValues([["묶음"]]);
  }
  const newRow = backupSheet.getLastRow() + 1;
  backupSheet.getRange(newRow, 2, rows.length, 1).setNumberFormat('@'); // 사번 앞자리 0이 사라지지 않게
  backupSheet.getRange(newRow, 1, rows.length, 5).setValues(rows);
  pruneBackupRows(backupSheet, employeeId);
}

// 백업 시트를 "백업 한 건" 단위로 묶음. 조각으로 나뉜 백업(E열 묶음 ID가 같은 행들)은 한 건으로 봄.
// 큰 데이터(C열)는 읽지 않고 사번(B)·정렬키(D)·묶음(E)만 씀. 돌려주는 각 건: { id, rows: [행번호...], key }
function groupBackupRows(backupSheet) {
  const lastRow = backupSheet.getLastRow();
  if (lastRow < 2) return [];
  const ids = backupSheet.getRange(2, 2, lastRow - 1, 1).getValues();
  const meta = backupSheet.getRange(2, 4, lastRow - 1, 2).getValues(); // D(정렬키), E(묶음)
  const groups = [];
  const byGroupId = {};
  ids.forEach(function(r, i) {
    const row = i + 2;
    const id = String(r[0]).trim();
    const groupId = String(meta[i][1] || "").trim();
    if (groupId && byGroupId[id + "|" + groupId]) {
      byGroupId[id + "|" + groupId].rows.push(row);
      return;
    }
    const g = { id: id, rows: [row], key: backupRecencyKey(meta[i][0], row), groupId: groupId };
    groups.push(g);
    if (groupId) byGroupId[id + "|" + groupId] = g;
  });
  return groups;
}

// 백업 행이 최신일수록 큰 값. D열(정렬키)이 있는 행(맨 아래에 붙이기 시작한 뒤의 백업)은 그 시각을,
// 없는 예전 행(맨 위에 끼워 넣던 시절, 위쪽일수록 최신)은 행 번호를 거꾸로 써서 항상 새 방식 행보다 오래된 것으로 봄
function backupRecencyKey(sortKeyCell, rowNumber) {
  const ms = Number(sortKeyCell);
  return (ms > 0) ? [1, ms] : [0, -rowNumber];
}

function compareBackupRecency(a, b) {
  return (a[0] - b[0]) || (a[1] - b[1]);
}

function pruneBackupRows(backupSheet, employeeId) {
  const all = groupBackupRows(backupSheet);
  if (all.length === 0) return;
  const toDelete = {};
  const markGroup = function(g) { g.rows.forEach(function(row) { toDelete[row] = true; }); };

  // 사번별 최신 BACKUP_MAX_PER_USER건만 남김(조각으로 나뉜 백업도 한 건으로 셈)
  all.filter(function(g) { return g.id === employeeId; })
    .sort(function(a, b) { return compareBackupRecency(b.key, a.key); })
    .slice(BACKUP_MAX_PER_USER)
    .forEach(markGroup);

  // 전체 행 한도를 넘으면 가장 오래된 백업부터(조각은 함께) 지움
  const remaining = all.filter(function(g) { return !toDelete[g.rows[0]]; })
    .sort(function(a, b) { return compareBackupRecency(a.key, b.key); });
  let rowCount = remaining.reduce(function(n, g) { return n + g.rows.length; }, 0);
  for (let i = 0; i < remaining.length && rowCount > BACKUP_MAX_TOTAL_ROWS; i++) {
    markGroup(remaining[i]);
    rowCount -= remaining[i].rows.length;
  }

  // 아래 행부터 지워야 위쪽 행 번호가 밀리지 않음
  Object.keys(toDelete).map(Number).sort(function(a, b) { return b - a; })
    .forEach(function(row) { backupSheet.deleteRow(row); });
}

// 이 사번의 자동 백업 목록 조회 (설정 탭 "자동 백업"에서 씀).
// 사번별로 최근 BACKUP_MAX_PER_USER건까지 보관됨(한 시간 구간마다 달별로 한 번씩 쌓임)
function handleGetMyBackups(data) {
  const auth = verifyLoggedInUserRow(getUsersSheet(), data);
  if (auth.error) return auth.error;
  const employeeId = auth.employeeId;

  const backupSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BACKUP_SHEET_NAME);
  const lastRow = backupSheet ? backupSheet.getLastRow() : 0;
  if (!backupSheet || lastRow < 2) return jsonResponse({ status: "success", backups: [] });

  const values = backupSheet.getRange(2, 1, lastRow - 1, 5).getValues();
  const backups = [];
  const byGroupId = {};
  values.forEach(function (r, i) {
    if (String(r[1]).trim() !== employeeId) return;
    let dateCount = 0;
    try { dateCount = Object.keys(JSON.parse(r[2] || "{}").records || {}).length; } catch (parseErr) {}
    // 조각으로 나뉜 백업은 첫 조각 행 하나로 보여주고 날짜 수는 조각들을 합침
    const groupId = String(r[4] || "").trim();
    if (groupId && byGroupId[groupId]) {
      byGroupId[groupId].dateCount += dateCount;
      return;
    }
    const item = { rowIndex: i + 2, savedAt: r[0] ? r[0].toString() : "", dateCount: dateCount, _key: backupRecencyKey(r[3], i + 2) };
    backups.push(item);
    if (groupId) byGroupId[groupId] = item;
  });
  // 최신 백업이 위로 오게 (예전 행은 위쪽일수록, 새 행은 정렬키가 클수록 최신)
  backups.sort(function(a, b) { return compareBackupRecency(b._key, a._key); });
  backups.forEach(function(b) { delete b._key; });

  return jsonResponse({ status: "success", backups: backups });
}

// 특정 백업 시점(rowIndex로 지정)의 내용을 지금 데이터에 되돌려 씀.
// 백업 한 줄에는 그 저장에서 실제로 바뀐 날짜들만 들어있으므로(handleSaveState의 "안전장치 2" 참고),
// saveRecordsForUser에 그대로 넘기면 백업에 없는 달이 전부 빈 값으로 지워짐 - 그래서 반드시 지금
// 전체 기록 위에 백업 날짜들만 덮어쓰는 식으로 병합한 뒤 저장해야 함
function handleRestoreFromBackup(data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  const passwordHash = data.passwordHash || "";
  const rowIndex = Number(data.rowIndex);
  if (!employeeId || !passwordHash || !rowIndex) {
    return jsonResponse({ status: "error", message: "요청 정보가 올바르지 않습니다." });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 저장 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }

  let readableUpdatePayload = null;
  let restoredDateCount = 0;
  try {
    const usersSheet = getUsersSheet();
    const auth = verifyLoggedInUserRow(usersSheet, data);
    if (auth.error) return auth.error;
    const row = auth.row;

    const backupSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BACKUP_SHEET_NAME);
    if (!backupSheet || rowIndex < 2 || rowIndex > backupSheet.getLastRow()) {
      return jsonResponse({ status: "error", message: "이미 사라진 백업입니다. 목록을 새로고침해주세요." });
    }

    const backupRow = backupSheet.getRange(rowIndex, 1, 1, 5).getValues()[0];
    if (String(backupRow[1]).trim() !== employeeId) {
      return jsonResponse({ status: "error", message: "본인 백업만 되돌릴 수 있습니다." });
    }
    // 목록을 받은 뒤 오래된 백업이 정리되면 행 번호가 밀려 같은 사람의 다른 백업을 가리킬 수 있으므로,
    // 화면에서 본 백업 시각과 지금 그 행의 시각이 같은지도 확인함(예전 화면은 savedAt을 안 보내서 건너뜀)
    if (data.savedAt && String(backupRow[0] ? backupRow[0].toString() : "") !== String(data.savedAt)) {
      return jsonResponse({ status: "error", message: "백업 목록이 바뀌었습니다. 목록을 새로고침한 뒤 다시 시도해주세요." });
    }

    let backupPayload;
    try { backupPayload = JSON.parse(backupRow[2] || "{}"); } catch (parseErr) { backupPayload = null; }
    if (!backupPayload) {
      return jsonResponse({ status: "error", message: "백업 데이터를 읽지 못했습니다." });
    }

    let backupRecords = backupPayload.records || {};
    // 조각으로 나뉜 백업이면 같은 묶음의 조각을 전부 모아 합침. 하나라도 빠졌으면 일부만 되돌리지 않고 멈춤
    const groupId = String(backupRow[4] || "").trim();
    if (groupId) {
      const group = groupBackupRows(backupSheet).filter(function(g) { return g.id === employeeId && g.groupId === groupId; })[0];
      const parts = {};
      (group ? group.rows : []).forEach(function(r) {
        let piece = null;
        try { piece = JSON.parse(backupSheet.getRange(r, 3).getValue() || "null"); } catch (pieceErr) { piece = null; }
        if (piece && piece.backupPart) parts[piece.backupPart] = piece;
      });
      const total = Number(backupPayload.backupParts) || 0;
      if (total < 1) {
        return jsonResponse({ status: "error", message: "백업 데이터를 읽지 못했습니다." });
      }
      const merged = {};
      for (let partNo = 1; partNo <= total; partNo++) {
        if (!parts[partNo]) {
          return jsonResponse({ status: "error", message: "이 백업의 일부 조각이 없어 되돌릴 수 없습니다. 다른 백업을 선택해주세요." });
        }
        Object.assign(merged, parts[partNo].records || {});
      }
      backupRecords = merged;
    }
    let existingProfile = {};
    try { existingProfile = JSON.parse(usersSheet.getRange(row, 3).getValue() || "{}"); } catch (parseErr2) {}

    const recordsRows = readRecordsRows(getRecordsSheet());
    const currentRecords = loadMergedRecords(employeeId, existingProfile, recordsRows);

    // 되돌리기 직전 상태도 하나의 백업으로 남겨서, 되돌리기 자체를 잘못 눌렀을 때도 또 되돌릴 수 있게 함
    const beforeRestoreSnapshot = {};
    for (const dateStr in backupRecords) {
      if (currentRecords[dateStr]) beforeRestoreSnapshot[dateStr] = currentRecords[dateStr];
    }
    writeBackupRow(employeeId, existingProfile, beforeRestoreSnapshot);

    // 백업에 들어있던 날짜만 그 시점 값으로 덮어쓰고, 백업에 없는 날짜(다른 달 등)는 지금 값을 그대로 둠
    const mergedRecords = Object.assign({}, currentRecords, backupRecords);
    saveRecordsForUser(employeeId, mergedRecords, recordsRows);

    // 기록이 바뀌었으므로 저장 버전도 올려서, 열려 있는 다른 기기가 예전 화면으로 덮어쓰지 않고
    // 충돌로 감지해 최신 내용을 다시 받아가게 함
    try {
      const restoredProfile = Object.assign({}, existingProfile, { serverUpdatedAt: Math.max(Date.now(), Number(existingProfile.serverUpdatedAt || 0) + 1) });
      usersSheet.getRange(row, 3).setValue(JSON.stringify(restoredProfile));
    } catch (versionErr) {}

    readableUpdatePayload = Object.assign(applyLargeFieldsToProfile(employeeId, Object.assign({}, existingProfile)), { records: mergedRecords });
    restoredDateCount = Object.keys(backupRecords).length;
  } finally {
    lock.releaseLock();
  }

  if (readableUpdatePayload) updateReadableSheetWithRetry(employeeId, readableUpdatePayload);

  return jsonResponse({ status: "success", restoredDateCount: restoredDateCount });
}

const TEAM_REPORT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// 로그인 상태(사번+비밀번호)와 계정 상태(승인 대기/비활성/휴지통/잠금 등)를 확인하는 공통 검증.
// 통과하면 Users 시트에서의 행 번호를, 실패하면 에러 메시지를 담은 jsonResponse를 error로 돌려준다
function verifyLoggedInUserRow(usersSheet, data) {
  const employeeId = normalizeEmployeeId(data.employeeId);
  const passwordHash = data.passwordHash || "";
  if (!employeeId || !passwordHash) {
    return { error: jsonResponse({ status: "error", message: "로그인 정보가 없습니다." }) };
  }
  const row = findUserRow(usersSheet, employeeId);
  if (row === -1) {
    return { error: jsonResponse({ status: "error", message: "등록되지 않은 사번입니다." }) };
  }
  const rowValues = usersSheet.getRange(row, 2, 1, 2).getValues()[0];
  const passwordError = checkPasswordHash(employeeId, rowValues[0], passwordHash);
  if (passwordError) {
    return { error: jsonResponse({ status: "error", message: passwordError }) };
  }
  const denialMessage = getAccountAccessDenialMessage(parseUserJson(rowValues[1]));
  if (denialMessage) {
    return { error: jsonResponse({ status: "error", message: denialMessage }) };
  }
  return { employeeId: employeeId, row: row };
}

// team-report의 "데이터(JSON)" 셀처럼, 실패해도 예외를 던지지 않고 fallback을 돌려주는 안전한 JSON.parse
function parseJsonSafe(json, fallback) {
  try {
    return JSON.parse(json || "{}");
  } catch (parseErr) {
    return fallback;
  }
}

// 이번주 한 일 / 다음주 할 일 각 줄({category, date, content})을 정제하고, 내용이 빈 줄은 제외함
function sanitizeTeamReportItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const MAX_ITEMS = 50;
  return rawItems.slice(0, MAX_ITEMS).map(function(item) {
    return {
      category: String((item && item.category) || "").trim().slice(0, 100),
      date: String((item && item.date) || "").trim().slice(0, 20),
      content: String((item && item.content) || "").trim().slice(0, 2000)
    };
  }).filter(function(item) { return item.content; });
}

// Users 시트를 한 번에 읽어 사번 -> {name, department} 맵으로 만듦
// (제출 대상 이름 표시, 받은 보고함의 제출자 이름/소속 표시 등에서 공용으로 씀)
function buildUserInfoMap(usersSheet) {
  const userInfoById = {};
  const usersLastRow = usersSheet.getLastRow();
  if (usersLastRow >= 2) {
    const userRows = usersSheet.getRange(2, 1, usersLastRow - 1, 3).getValues();
    userRows.forEach(function(r) {
      const id = String(r[0]).trim();
      const profile = parseUserJson(r[2]);
      userInfoById[id] = { name: profile.name || "", department: profile.department || "" };
    });
  }
  return userInfoById;
}

// 팀 보고 제출(주간): 개인 카테고리 기록(records)과는 완전히 별개인 필드라 여기서만 다룸.
// 같은 주(주시작일=월요일)에 재제출하면 그 주 보고 내용을 덮어씀(갱신). 제출 대상은 여러 명을
// 고를 수 있고, 팀원은 파트장·팀장 중에서·파트장은 팀장 중에서만 고를 수 있는지 서버에서도 다시 검증함
// (프론트가 대상 목록을 필터링해 보여주더라도, 요청을 직접 조작해 보내는 것까지 막기 위함)
function handleSubmitTeamWeeklyReport(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const weekStart = (data.weekStart || "").toString().trim();
  const targetEmployeeIds = Array.isArray(data.targetEmployeeIds)
    ? Array.from(new Set(data.targetEmployeeIds.map(normalizeEmployeeId).filter(Boolean)))
    : [];

  if (!TEAM_REPORT_DATE_PATTERN.test(weekStart)) {
    return jsonResponse({ status: "error", message: "주 시작일이 올바르지 않습니다." });
  }
  if (targetEmployeeIds.length === 0) {
    return jsonResponse({ status: "error", message: "제출 대상을 한 명 이상 선택해주세요." });
  }

  const myProfile = parseUserJson(usersSheet.getRange(auth.row, 3).getValue());
  const denialMessage = getAccountAccessDenialMessage(myProfile);
  if (denialMessage) {
    return jsonResponse({ status: "error", message: denialMessage });
  }

  const myRole = getEffectiveTeamReportRole(myProfile);
  const allowedTargets = filterTeamReportTargetsByRole(buildTeamReportCandidateList(usersSheet, auth.employeeId), myRole);
  const allowedIds = allowedTargets.map(function(m) { return m.employeeId; });
  const hasInvalidTarget = targetEmployeeIds.some(function(id) { return allowedIds.indexOf(id) === -1; });
  if (hasInvalidTarget) {
    return jsonResponse({ status: "error", message: "제출 대상으로 선택할 수 없는 계정이 포함되어 있습니다." });
  }

  const thisWeek = sanitizeTeamReportItems(data.thisWeek);
  const nextWeek = sanitizeTeamReportItems(data.nextWeek);

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }

  try {
    const sheet = getTeamWeeklyReportsSheet();
    const submittedAt = new Date().toISOString();
    const payload = JSON.stringify({ thisWeek: thisWeek, nextWeek: nextWeek });
    const targetPayload = JSON.stringify(targetEmployeeIds);
    const existingRow = findTeamWeeklyReportRow(sheet, auth.employeeId, weekStart);
    if (existingRow === -1) {
      const newRow = sheet.getLastRow() + 1;
      // "주시작일" 열 서식을 텍스트로 먼저 고정한 뒤 값을 써야 "2026-08-30" 같은 값이 Sheets에
      // 의해 실제 Date로 자동 변환되지 않음 (자동 변환되면 재제출 시 findTeamWeeklyReportRow가
      // 기존 행을 못 찾아 갱신 대신 매번 새 행이 쌓이는 문제가 생김)
      lockEmployeeIdCellAsText(sheet, newRow, 1);
      sheet.getRange(newRow, 2).setNumberFormat('@');
      sheet.getRange(newRow, 1, 1, 5).setValues([[auth.employeeId, weekStart, targetPayload, payload, submittedAt]]);
    } else {
      sheet.getRange(existingRow, 3, 1, 3).setValues([[targetPayload, payload, submittedAt]]);
    }
    return jsonResponse({ status: "success", submittedAt: submittedAt });
  } finally {
    lock.releaseLock();
  }
}

// [팀 보고] 탭을 열거나 보고 있는 주를 바꿀 때, 본인이 그 주에 이미 제출해둔 내용을 불러와 보여주기 위함
function handleGetMyTeamWeeklyReport(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const weekStart = (data.weekStart || "").toString().trim();
  if (!TEAM_REPORT_DATE_PATTERN.test(weekStart)) {
    return jsonResponse({ status: "error", message: "주 시작일이 올바르지 않습니다." });
  }

  const sheet = getTeamWeeklyReportsSheet();
  const existingRow = findTeamWeeklyReportRow(sheet, auth.employeeId, weekStart);
  if (existingRow === -1) {
    return jsonResponse({ status: "success", thisWeek: [], nextWeek: [], targetEmployeeIds: [], submittedAt: "" });
  }
  const rowValues = sheet.getRange(existingRow, 3, 1, 3).getValues()[0];
  const parsed = parseJsonSafe(rowValues[1], {});
  const targetEmployeeIds = parseJsonSafe(rowValues[0], []);
  return jsonResponse({
    status: "success",
    targetEmployeeIds: Array.isArray(targetEmployeeIds) ? targetEmployeeIds : [],
    thisWeek: Array.isArray(parsed.thisWeek) ? parsed.thisWeek : [],
    nextWeek: Array.isArray(parsed.nextWeek) ? parsed.nextWeek : [],
    submittedAt: rowValues[2] || ""
  });
}

// [팀 보고] "내 제출 내역"에서 실수로 제출한 건을 본인이 직접 지울 수 있게 함. 본인 것만 지울 수 있고,
// 다른 사람(제출 대상 포함)이라도 남의 제출 내용을 이 액션으로 지울 수는 없음(오직 본인 employeeId+비밀번호로만 인증)
function handleDeleteTeamWeeklyReport(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const weekStart = (data.weekStart || "").toString().trim();
  if (!TEAM_REPORT_DATE_PATTERN.test(weekStart)) {
    return jsonResponse({ status: "error", message: "주 시작일이 올바르지 않습니다." });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return jsonResponse({ status: "error", message: "다른 요청이 진행 중이라 처리하지 못했습니다. 잠시 후 다시 시도해주세요." });
  }

  try {
    const sheet = getTeamWeeklyReportsSheet();
    // 같은 주로 예전 버그 때문에 쌓인 중복 행이 남아있을 수 있으므로, 하나만 지우지 않고
    // 이 사람의 그 주 행을 전부 지움(뒤에서부터 지워야 인덱스가 안 밀림)
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
      for (let i = values.length - 1; i >= 0; i--) {
        if (String(values[i][0]).trim() === auth.employeeId && normalizeReportDateStr(values[i][1]) === weekStart) {
          sheet.deleteRow(i + 2);
        }
      }
    }
    return jsonResponse({ status: "success" });
  } finally {
    lock.releaseLock();
  }
}

// [팀 보고] 탭에서 "내가 언제, 누구에게 뭘 제출했는지" 본인 제출 이력을 최신순으로 모아 보여주기 위함
function handleGetMyTeamWeeklyReportHistory(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const userInfoById = buildUserInfoMap(usersSheet);
  const sheet = getTeamWeeklyReportsSheet();
  const lastRow = sheet.getLastRow();
  // 예전에 "주시작일" 열이 Date로 자동 변환됐던 행들 때문에 같은 주로 여러 행이 남아있을 수 있어서,
  // 주별로 제출시각이 가장 최신인 것 하나만 남김(주별 최신 버전만 이력에 보여줌)
  const latestByWeek = {};

  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    values.forEach(function(r) {
      if (String(r[0]).trim() !== auth.employeeId) return;

      const parsed = parseJsonSafe(r[3], {});
      const thisWeek = Array.isArray(parsed.thisWeek) ? parsed.thisWeek : [];
      const nextWeek = Array.isArray(parsed.nextWeek) ? parsed.nextWeek : [];
      if (thisWeek.length === 0 && nextWeek.length === 0) return; // 빈 내용으로 재제출된 건(사실상 취소) 제외

      const weekStart = normalizeReportDateStr(r[1]);
      const submittedAt = r[4] || "";
      const existing = latestByWeek[weekStart];
      if (existing && String(submittedAt) <= String(existing.submittedAt)) return;

      const targetEmployeeIds = parseJsonSafe(r[2], []);
      const targetIdList = Array.isArray(targetEmployeeIds) ? targetEmployeeIds : [];
      const targetNames = targetIdList.map(function(id) {
        const info = userInfoById[id];
        return (info && info.name) ? info.name : id;
      });
      latestByWeek[weekStart] = {
        weekStart: weekStart,
        targetEmployeeIds: targetIdList,
        targetNames: targetNames,
        thisWeek: thisWeek,
        nextWeek: nextWeek,
        submittedAt: submittedAt
      };
    });
  }

  const items = Object.keys(latestByWeek).map(function(w) { return latestByWeek[w]; });
  items.sort(function(a, b) { return a.weekStart < b.weekStart ? 1 : (a.weekStart > b.weekStart ? -1 : 0); });

  return jsonResponse({ status: "success", items: items });
}

// [팀 보고] 탭의 "나에게 온 보고" 화면: 내가 제출 대상으로 지정된 모든 팀원의 보고를 모아서 돌려줌.
// 예전처럼 팀장 권한이 있어야만 보이는 화면이 아니라, 누구든 제출 대상으로 지정되면 볼 수 있음
function handleGetTeamReportInbox(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const userInfoById = buildUserInfoMap(usersSheet);
  const sheet = getTeamWeeklyReportsSheet();
  const lastRow = sheet.getLastRow();
  // 제출자+주 조합별로 제출시각이 가장 최신인 것 하나만 남김
  const latestByKey = {};

  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    values.forEach(function(r) {
      const targetEmployeeIds = parseJsonSafe(r[2], []);
      if (!Array.isArray(targetEmployeeIds) || targetEmployeeIds.indexOf(auth.employeeId) === -1) return;

      const parsed = parseJsonSafe(r[3], {});
      const thisWeek = Array.isArray(parsed.thisWeek) ? parsed.thisWeek : [];
      const nextWeek = Array.isArray(parsed.nextWeek) ? parsed.nextWeek : [];
      if (thisWeek.length === 0 && nextWeek.length === 0) return; // 빈 내용으로 재제출된 건(사실상 취소) 제외

      const submitterId = String(r[0]).trim();
      const weekStart = normalizeReportDateStr(r[1]);
      const key = submitterId + "|" + weekStart;
      const submittedAt = r[4] || "";
      const existing = latestByKey[key];
      if (existing && String(submittedAt) <= String(existing.submittedAt)) return;

      const info = userInfoById[submitterId] || {};
      latestByKey[key] = {
        employeeId: submitterId,
        name: info.name || "",
        department: info.department || "",
        weekStart: weekStart,
        thisWeek: thisWeek,
        nextWeek: nextWeek,
        submittedAt: submittedAt
      };
    });
  }

  const items = Object.keys(latestByKey).map(function(k) { return latestByKey[k]; });
  items.sort(function(a, b) { return a.weekStart < b.weekStart ? 1 : (a.weekStart > b.weekStart ? -1 : 0); });

  return jsonResponse({ status: "success", items: items });
}

// [팀 보고] "제출 대상" 선택창에 띄울 후보 목록. 팀원 계정에는 파트장만, 파트장 계정에는 팀장만
// 후보로 내려주고(둘 다 여러 명이면 전부 후보로 줘서 다중 선택할 수 있게 함), 팀장이거나 역할이
// 아직 지정되지 않은 계정에는 예전처럼 전체 인원을 후보로 내려줌
function handleGetTeamReportMemberList(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const myProfile = parseUserJson(usersSheet.getRange(auth.row, 3).getValue());
  const myRole = getEffectiveTeamReportRole(myProfile);

  const allCandidates = buildTeamReportCandidateList(usersSheet, auth.employeeId);
  const members = filterTeamReportTargetsByRole(allCandidates, myRole).slice();

  // 후보 목록에 역할이 섞여 있을 수 있으므로(예: 팀원 계정엔 파트장+팀장이 함께 내려옴)
  // 팀장 -> 파트장 -> 팀원 순으로 먼저 묶고, 같은 역할 안에서는 이름순으로 정렬함
  const ROLE_SORT_PRIORITY = { teamLead: 0, partLead: 1, member: 2 };
  members.sort(function(a, b) {
    const pa = ROLE_SORT_PRIORITY[a.role] !== undefined ? ROLE_SORT_PRIORITY[a.role] : 3;
    const pb = ROLE_SORT_PRIORITY[b.role] !== undefined ? ROLE_SORT_PRIORITY[b.role] : 3;
    if (pa !== pb) return pa - pb;
    return String(a.name).localeCompare(String(b.name), 'ko');
  });

  return jsonResponse({ status: "success", members: members, myRole: myRole });
}

// [팀 보고] "나에게 온 보고"의 미제출 알림: 나보다 한 단계 아래 역할(팀장 → 파트장, 파트장 → 팀원)
// 사람들 중 지정한 주에 아무한테도 보고를 제출하지 않은 사람 목록을 돌려줌. 내가 팀원이거나
// 역할이 아직 지정되지 않았으면(아래 단계가 없거나 알 수 없으므로) applicable:false를 돌려줌
function handleGetTeamReportPendingStatus(data) {
  const usersSheet = getUsersSheet();
  const auth = verifyLoggedInUserRow(usersSheet, data);
  if (auth.error) return auth.error;

  const weekStart = (data.weekStart || "").toString().trim();
  if (!TEAM_REPORT_DATE_PATTERN.test(weekStart)) {
    return jsonResponse({ status: "error", message: "주 시작일이 올바르지 않습니다." });
  }

  const myProfile = parseUserJson(usersSheet.getRange(auth.row, 3).getValue());
  const myRole = getEffectiveTeamReportRole(myProfile);
  const subordinateRole = myRole === 'teamLead' ? 'partLead' : (myRole === 'partLead' ? 'member' : '');
  if (!subordinateRole) {
    return jsonResponse({ status: "success", applicable: false });
  }

  const population = buildTeamReportCandidateList(usersSheet, auth.employeeId)
    .filter(function(m) { return m.role === subordinateRole; });

  const submittedIds = {};
  const sheet = getTeamWeeklyReportsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
    values.forEach(function(r) {
      if (normalizeReportDateStr(r[1]) !== weekStart) return;
      const parsed = parseJsonSafe(r[3], {});
      const thisWeek = Array.isArray(parsed.thisWeek) ? parsed.thisWeek : [];
      const nextWeek = Array.isArray(parsed.nextWeek) ? parsed.nextWeek : [];
      if (thisWeek.length === 0 && nextWeek.length === 0) return; // 빈 내용으로 재제출된 건(사실상 취소) 제외
      submittedIds[String(r[0]).trim()] = true;
    });
  }

  const pending = population.filter(function(m) { return !submittedIds[m.employeeId]; });

  return jsonResponse({
    status: "success",
    applicable: true,
    totalCount: population.length,
    submittedCount: population.length - pending.length,
    pending: pending.map(function(m) { return { employeeId: m.employeeId, name: m.name }; })
  });
}

// 사용자가 입력한 글을 시트 셀에 그대로 쓰면 =, +, -, @로 시작하는 값이 수식으로 실행됨
// (예: =IMAGE("https://...?"&Users!B2)로 다른 사람의 비밀번호 해시를 외부로 빼돌리기).
// 앞에 '를 붙이면 시트가 글자로만 취급하고, 화면에는 '가 보이지 않음
function escapeSheetFormula(value) {
  if (typeof value !== "string") return value;
  return /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

function maskApiKey(key) {
  return key.length <= 8 ? "****" : key.slice(0, 4) + "…" + key.slice(-4);
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function missingKeyResponse() {
  return jsonResponse({
    status: "error",
    message: "Gemini API 키가 없습니다. [환경설정] 탭에서 본인의 Gemini API 키를 입력해 저장해주세요."
  });
}

// 공용 API 키는 없음 - 반드시 각자 환경설정에 등록해둔 본인 Gemini API 키(요청에 담겨 온 userApiKey)로만 동작함
function resolveApiKey(data) {
  const userKey = (data && data.userApiKey) ? data.userApiKey.toString().trim() : "";
  return userKey;
}

function stripMarkdown(text) {
  return (text || "")
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/`([^`]*)`/g, '$1');
}

// ===== Gemini API 저수준 호출 =====
// Gemini가 일시적으로 과부하(503/429, "high demand"/"overloaded" 등) 상태일 때는
// 바로 실패로 알리지 않고 잠깐 대기 후 몇 차례 더 시도해본다.
const GEMINI_MAX_RETRIES = 2; // 최초 시도 포함 최대 3회 호출
const GEMINI_RETRY_DELAY_MS = 1500;

function isGeminiOverloadedError(responseCode, responseData) {
  if (responseCode === 503 || responseCode === 429) return true;
  const status = (responseData && responseData.error && responseData.error.status) || "";
  const msg = (responseData && responseData.error && responseData.error.message) || "";
  return /UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(status) || /overloaded|high demand/i.test(msg);
}

// Gemini 3 계열은 답을 쓰기 전에 내부 추론(thinking)을 기본(medium)으로 켜고 시작해서, 5줄짜리 요약에도
// 수십 초가 걸릴 수 있음. 일일/주간 요약처럼 단순히 정리만 하면 되는 작업은 options.thinkingLevel="low"로
// 추론을 줄여 응답을 빠르게 받음. (월별 피드백/목표수립처럼 판단이 필요한 작업은 기본값 유지)
const GEMINI_FAST_THINKING_LEVEL = "low";
// 내 기록에게 물어보기의 "질문에서 검색어·기간만 뽑기"처럼 짧은 JSON만 받으면 되는 단계는 추론을 최소로 줄임
const GEMINI_MINIMAL_THINKING_LEVEL = "minimal";

const GEMINI_RETRY_MAX_ELAPSED_MS = 120 * 1000; // 이 시간이 지나면 같은 모델 재시도 중단
const GEMINI_FALLBACK_MAX_ELAPSED_MS = 150 * 1000; // 이 시간이 지나면 기본 모델 대체 시도 생략

function callGeminiRawText(apiKey, contents, systemPrompt, callOptions) {
  const callStartedAt = Date.now();
  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: contents
  };
  if (callOptions && callOptions.thinkingLevel) {
    payload.generationConfig = { thinkingConfig: { thinkingLevel: callOptions.thinkingLevel } };
  }
  // JSON만 받아야 하는 요청(종합평가)은 응답 형식을 JSON으로 고정함. 모델이 거부(400)하면 아래에서 설정을 빼고 다시 요청함
  if (callOptions && callOptions.jsonMode) {
    payload.generationConfig = Object.assign(payload.generationConfig || {}, { responseMimeType: "application/json" });
  }

  const model = (callOptions && callOptions.model) || GEMINI_MODEL;
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
    model + ":generateContent";

  const options = {
    method: "post",
    contentType: "application/json",
    headers: { "x-goog-api-key": apiKey },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  let lastErrMsg = "";

  for (let attempt = 0; attempt <= GEMINI_MAX_RETRIES; attempt++) {
    const response = UrlFetchApp.fetch(url, options);
    const responseCode = response.getResponseCode();
    // Gemini 쪽 장애(예: 502로 HTML 오류 페이지나 빈 본문이 내려오는 경우) 시 JSON이 아닐 수
    // 있으므로, 여기서 예외를 그대로 던지지 않고 null로 두어 아래에서 재시도/일반 오류로 처리함
    let responseData = null;
    try {
      responseData = JSON.parse(response.getContentText());
    } catch (parseErr) {
      responseData = null;
    }

    if (responseCode === 200 && responseData) {
      let text = "";
      if (responseData.candidates && responseData.candidates[0] &&
          responseData.candidates[0].content && responseData.candidates[0].content.parts) {
        text = responseData.candidates[0].content.parts.map(p => p.text || "").join("");
      }

      if (!text) throw new Error("AI 응답이 비어있습니다. 잠시 후 다시 시도해주세요.");
      // JSON 응답은 마크다운 정리를 하면 본문의 *·` 가 지워져 내용이 바뀌므로 그대로 돌려줌
      if (callOptions && callOptions.jsonMode) return text;
      return stripMarkdown(text);
    }

    lastErrMsg = (responseData && responseData.error && responseData.error.message) ? responseData.error.message : "";

    // 모델이 바뀌어 추론 수준 설정을 지원하지 않으면(400) 곧바로 다시 요청함(재시도 횟수 차감 없음).
    // "minimal"을 못 받는 모델이면 먼저 "low"로 낮춰 보고, 그래도 안 되면 설정을 아예 뺌
    if (responseCode === 400 && payload.generationConfig) {
      const thinking = payload.generationConfig.thinkingConfig;
      if (thinking && thinking.thinkingLevel === GEMINI_MINIMAL_THINKING_LEVEL) {
        thinking.thinkingLevel = GEMINI_FAST_THINKING_LEVEL;
        options.payload = JSON.stringify(payload);
        attempt--;
        continue;
      }
      delete payload.generationConfig;
      options.payload = JSON.stringify(payload);
      attempt--;
      continue;
    }

    // 앱스 스크립트는 한 요청을 약 6분에 강제 종료하므로, 이미 오래 걸렸으면 재시도하지 않고 바로 오류를 알림
    const startedAt = (callOptions && callOptions.startedAt) || callStartedAt;
    if (Date.now() - startedAt > GEMINI_RETRY_MAX_ELAPSED_MS) {
      throw new Error("AI 응답이 너무 오래 걸려 중단했습니다. 잠시 후 다시 시도해주세요 (" + (lastErrMsg || "응답 지연") + ")");
    }
    if (attempt < GEMINI_MAX_RETRIES && (!responseData || isGeminiOverloadedError(responseCode, responseData))) {
      Utilities.sleep(GEMINI_RETRY_DELAY_MS * (attempt + 1));
      continue;
    }

    // Gemini API가 돌려주는 오류 메시지는 영어라서, 그대로 사용자에게 보여주지 않고
    // 한국어 안내문으로 감싸고 원문은 참고용으로 괄호에 덧붙임
    throw new Error("AI 응답을 받아오지 못했습니다 (" + (lastErrMsg || "알 수 없는 오류") + ")");
  }
}

function callGeminiAndRespond(apiKey, contents, systemPrompt, callOptions) {
  try {
    const text = callGeminiRawText(apiKey, contents, systemPrompt, callOptions);
    return jsonResponse({ status: "success", summary: text });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

function callGeminiSplitAndRespond(apiKey, contents, systemPrompt, callOptions) {
  try {
    let raw;
    const startedAt = Date.now();
    try {
      raw = callGeminiRawText(apiKey, contents, systemPrompt, Object.assign({}, callOptions, { startedAt: startedAt }));
    } catch (primaryErr) {
      // 지정한 모델(월별 피드백용 상위 모델)이 실패하면 기본 모델로 한 번 더 시도함
      // 이미 기본 모델로 시도했으면 같은 모델로 다시 시도하지 않음
      if (!(callOptions && callOptions.model) || callOptions.model === GEMINI_MODEL) throw primaryErr;
      // 첫 시도에 이미 오래 걸렸으면 6분 제한에 걸리지 않도록 대체 시도 없이 오류를 알림
      if (Date.now() - startedAt > GEMINI_FALLBACK_MAX_ELAPSED_MS) {
        throw new Error("AI 응답이 너무 오래 걸려 중단했습니다. 잠시 후 다시 시도해주세요.");
      }
      raw = callGeminiRawText(apiKey, contents, systemPrompt, { startedAt: startedAt });
    }
    const parsed = parseGoodImproveJSON(raw);
    return jsonResponse({ status: "success", good: parsed.good, improve: parsed.improve, raw: raw });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

function parseGoodImproveJSON(text) {
  let cleaned = (text || "").trim();
  cleaned = cleaned.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/```\s*$/, '').trim();
  try {
    const obj = JSON.parse(cleaned);
    return {
      good: (obj.good || "").toString().trim(),
      improve: (obj.improve || "").toString().trim()
    };
  } catch (e) {
    return {
      good: text,
      improve: "(자동으로 좌/우로 나누지 못했습니다. 왼쪽에 전체 내용이 표시됩니다. '수정 요청'에 '좌우로 다시 나눠줘'라고 입력해보세요.)"
    };
  }
}

// ===== 월별 피드백 =====
function buildSystemPrompt() {
  return (
    "당신은 공무팀(설비 유지보수/유틸리티 엔지니어)의 월간 업무 피드백 초안을 작성해주는 도우미입니다. " +
    "사용자가 매일 기록한 [일일 기록 원본]만을 근거로, 아래 [양식]의 항목 구조를 그대로 유지하면서 '잘한점(한일)'과 '개선/보완할 점(할일)' 두 섹션을 작성하세요.\n\n" +
    "=== 절대 원칙 ===\n" +
    "- [일일 기록 원본]에 실제로 등장하지 않는 사실, 숫자(비용/절감액/수치), 설비명, 성과를 절대로 지어내지 마세요.\n" +
    "- 사실을 부풀리거나 없던 협업/조치를 있었던 것처럼 쓰지 마세요.\n\n" +
    "=== '잘한점(한일)' 작성 방식 ===\n" +
    "개조식 보고체(~함, ~완료함 등)로 작성하세요:\n" +
    "① 월 목표 (Objective)\n② 핵심 결과 (KR)\n③ 실행 전략 및 노력 과정\n④ 성과 및 결과\n\n" +
    "=== '개선/보완할 점(할일)' 작성 방식 ===\n" +
    "① 부족했던 점 (한계 인식)\n② 개선·보완 계획 (근본 원인 분석, SOP 표준화, 시스템적 개선 관점)\n\n" +
    "=== [과거 피드백 이력] 활용 원칙 (함께 주어질 때만 해당) ===\n" +
    "- 과거에 팀장/상사가 제시했던 팀·개인 방향성이나 개선 요구사항의 기조를 이어받아, 이번 달 피드백도 일관된 톤앤매너로 작성하세요.\n" +
    "- 과거 피드백의 개선 과제와 관련해 이번 달 [일일 기록 원본]에 실제로 수행한 내역이 있는 경우에만 그 연계 성과로 기술하세요. [일일 기록 원본]에 없는 사실을 과거 이력만 보고 지어내거나 과장하는 것은 엄격히 금지합니다.\n" +
    "- 과거 이력과 연계할 근거가 [일일 기록 원본]에 없다면, 억지로 연결짓지 말고 이번 달 기록된 사실 위주로만 작성하세요.\n" +
    "- [과거 피드백 이력]이 주어지지 않으면 이번 달 [일일 기록 원본]만 근거로 작성하세요.\n\n" +
    "=== [직전 개선 과제 이행 점검 대상] 활용 원칙 (함께 주어질 때만 해당) ===\n" +
    "목표는 지난달 지적·계획된 개선 과제가 이번 달에 어떻게 이어졌는지 보여줘, 월별 피드백이 성장 흐름으로 읽히게 하는 것입니다.\n" +
    "- 이 블록의 개선 과제를 항목별로 나눠, 각각에 대해 [일일 기록 원본]에서 관련 실행 기록을 찾으세요.\n" +
    "- 실행 근거가 있으면: '잘한점(한일)'의 ③ 실행 전략 및 노력 과정 또는 ④ 성과 및 결과에 '전월 개선 과제(과제 요지) 이행: 실제 기록 내용' 형태로, 기록에 있는 날짜·설비·조치를 인용해 기술하세요.\n" +
    "- 일부만 실행했으면: 한 부분은 '잘한점'에, 남은 부분은 '개선/보완할 점'에 '전월 과제 지속 추진: ...'으로 이어서 기술하세요.\n" +
    "- 실행 근거가 없으면: 이행했다고 쓰지 말고, '개선/보완할 점'의 ① 부족했던 점에 '전월 과제(과제 요지) 미이행/이월'로 솔직하게 적고 ② 개선·보완 계획에 이번 달에는 어떻게 실천할지 구체적으로 제시하세요.\n" +
    "- 팀장/상사가 제시한 개선 방향을 본인 계획보다 우선해서 점검하세요.\n\n" +
    "=== 출력 형식 (매우 중요) ===\n" +
    "다른 설명 없이 아래 JSON 객체 '하나만' 출력하세요:\n" +
    '{"good": "잘한점 내용", "improve": "개선점 내용"}\n' +
    "줄바꿈은 \\n을 사용하고, 마크다운 기호는 쓰지 마세요."
  );
}

// 월별 피드백에서 사용자가 고를 수 있는 모델(js/ai-helper.js AI_FEEDBACK_MODELS와 같게 유지).
// 화면에서 받은 값은 이 목록에 있을 때만 쓰고, 없거나 예전 클라이언트면 기존 상위 모델을 씀
const FEEDBACK_MODEL_CHOICES = ["gemini-4-hydrogen", "gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash"];
function resolveFeedbackModel(data) {
  const requested = data && typeof data.model === "string" ? data.model : "";
  return FEEDBACK_MODEL_CHOICES.indexOf(requested) !== -1 ? requested : GEMINI_FEEDBACK_MODEL;
}

function handleSummarize(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const template = data.template || "";
  const logText = data.logText || "";
  const periodLabel = data.periodLabel || "";
  const feedbackHistoryText = data.feedbackHistoryText || "";
  const prevImproveCheckText = data.prevImproveCheckText || "";

  // ai-helper.js doGenerateAISummary의 userPromptText와 똑같이 맞춰야 함(수정 요청 때 그 문자열을 대화 맥락으로 다시 보냄)
  const historyBlock = feedbackHistoryText ? `\n\n[과거 피드백 이력]\n${feedbackHistoryText}` : "";
  const checkBlock = prevImproveCheckText ? `\n\n[직전 개선 과제 이행 점검 대상]\n${prevImproveCheckText}` : "";
  const userPrompt = `[기간] ${periodLabel}\n\n[양식]\n${template}\n\n[일일 기록 원본]\n${logText}${historyBlock}${checkBlock}`;
  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];

  return callGeminiSplitAndRespond(apiKey, contents, buildSystemPrompt(), { model: resolveFeedbackModel(data) });
}

function handleRevise(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const history = Array.isArray(data.history) ? data.history : [];
  const instruction = data.instruction || "";

  if (!instruction || history.length === 0) {
    return jsonResponse({ status: "error", message: "수정 요청 내용이 비어있습니다." });
  }

  const contents = history.map(turn => ({
    role: turn.role === "model" ? "model" : "user",
    parts: [{ text: turn.text || "" }]
  }));
  contents.push({ role: "user", parts: [{ text: instruction }] });

  return callGeminiSplitAndRespond(apiKey, contents, buildSystemPrompt(), { model: resolveFeedbackModel(data) });
}

// ===== 일일 업무 요약 =====
// 설정이 없는 기존 클라이언트는 종전 사번별 기본값을 유지함. 빈 문자열은 명시적인 해제.
const DAILY_SUMMARY_FIXED_ITEM_EMPLOYEE_ID = "2600643";
const DAILY_SUMMARY_FIXED_ITEM_TEXT = "냉동기, 보일러, 수처리 일상점검";

// 화면에서 항목마다 체크박스로 골라 보고문을 만들기 때문에, 항목 개수를 맞추려고 묶지 않고 업무 1건당 1줄로 뽑음
function buildDailySummarySystemPrompt(fixedFirstItem) {
  const fixedItemRule = fixedFirstItem
    ? "- 반드시 '1. " + fixedFirstItem + "'를 첫 번째 항목으로 고정해서 넣으세요. 그 다음 번호부터 그날 실제로 기록된 업무들을 이어서 쓰세요. 고정 항목과 같은 업무가 기록에 있으면 다시 쓰지 마세요.\n"
    : "- 그날 실제로 기록된 활동들만 번호를 매겨 쓰세요 (다른 사람 업무인 '" + DAILY_SUMMARY_FIXED_ITEM_TEXT + "' 같은 항목을 지어내서 넣지 마세요).\n";

  return (
    "당신은 퇴근 전 팀에 공유하는 '오늘 한 일' 목록을 정리해주는 도우미입니다. " +
    "사용자가 작성한 [오늘 작성한 활동 기록]만을 근거로 번호를 매긴 짧은 목록을 작성하세요.\n\n" +
    fixedItemRule +
    "- 업무 1건당 항목 1개로 쓰세요. 서로 다른 업무 여러 개를 한 항목에 쉼표·'및'·'/' 등으로 묶지 말고 각각 별도 번호로 나누세요. 항목 개수에 제한은 없습니다.\n" +
    "- 같은 업무가 기록에 여러 번 나오면(예: 시작과 마무리) 한 항목으로만 쓰고, 다른 항목과 내용이 겹치지 않게 하세요.\n" +
    "- 기록에 없는 내용을 지어내지 마세요.\n" +
    "- 각 항목은 한 줄의 짧은 명사형 구문으로 간결히 쓰세요. 한 항목 안에서 줄을 바꾸지 마세요.\n" +
    "- 마크다운 서식을 쓰지 말고 순수 텍스트 번호 매기기만 사용하세요."
  );
}

function handleDailySummary(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const logText = data.logText || "";
  const dateLabel = data.dateLabel || data.date || "";
  const fixedFirstItem = typeof data.fixedFirstItem === "string"
    ? data.fixedFirstItem.replace(/\s+/g, " ").trim().replace(/^1[.)]\s*/, "").slice(0, 300)
    : (normalizeEmployeeId(data.employeeId) === DAILY_SUMMARY_FIXED_ITEM_EMPLOYEE_ID ? DAILY_SUMMARY_FIXED_ITEM_TEXT : "");

  if (!logText) {
    return jsonResponse({ status: "error", message: "이 날짜에 작성된 활동기록이 없습니다." });
  }

  const userPrompt = `[날짜] ${dateLabel}\n\n[오늘 작성한 활동 기록]\n${logText}`;
  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];

  // 오늘 업무 요약은 속도가 최우선이라 추론을 최소("minimal")로 줄임. 모델이 거부하면 callGeminiRawText가 "low"로 자동 대체함
  return callGeminiAndRespond(apiKey, contents, buildDailySummarySystemPrompt(fixedFirstItem), { thinkingLevel: GEMINI_MINIMAL_THINKING_LEVEL });
}

// ===== 이번주 업무 요약 =====
const WEEKLY_SUMMARY_ITEM_COUNT = 10;

function buildWeeklySummarySystemPrompt() {
  return (
    "당신은 한 주간의 업무를 팀에 공유하기 위해 정리해주는 도우미입니다. " +
    "사용자가 작성한 [이번 주 활동 기록]만을 근거로 정리하세요. 기록은 날짜별로 '[카테고리명] 내용' " +
    "형태의 줄들로 되어 있고, 예정된 작업은 '[예정작업] 내용'으로 표시되어 있습니다.\n\n" +
    "- 기록에 등장하는 카테고리명을 그대로 소제목으로 한 줄에 쓰고, 그 아래에 그 카테고리에서 한 일을 번호를 매겨 정리하세요. " +
    "예정작업은 '예정작업'이라는 소제목으로 따로 묶으세요.\n" +
    "- 전체 항목(모든 카테고리 합계)은 총 " + WEEKLY_SUMMARY_ITEM_COUNT + "개 내외로 정리하세요. 기록이 그보다 많으면 비슷하거나 " +
    "관련된 내용끼리 묶어서 압축하고, 기록이 적으면 있는 내용만 쓰고 없는 내용을 지어내서 채우지 마세요.\n" +
    "- 각 항목은 짧은 명사형 구문으로 간결히 쓰세요.\n" +
    "- 마크다운 서식을 쓰지 말고 순수 텍스트(소제목 + 번호 매기기)만 사용하세요."
  );
}

function handleWeeklySummary(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const logText = data.logText || "";
  const periodLabel = data.periodLabel || "";

  if (!logText) {
    return jsonResponse({ status: "error", message: "이번 주에 작성된 활동기록이 없습니다." });
  }

  const userPrompt = `[기간] ${periodLabel}\n\n[이번 주 활동 기록]\n${logText}`;
  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];

  return callGeminiAndRespond(apiKey, contents, buildWeeklySummarySystemPrompt(), { thinkingLevel: GEMINI_FAST_THINKING_LEVEL });
}

// ===== 목표수립 (OKR) =====
const GOAL_AREA_LABELS = {
  kpi: "KPI",
  competency: "핵심역량",
  growth: "인재육성 / 성장계획",
  corevalue: "핵심가치",
  etc: "기타"
};

const GOAL_AREA_ITEM_COUNT = {
  kpi: 3,
  competency: 3,
  growth: 3,
  corevalue: 3,
  etc: 1
};

// 회사 기본 가이드 - 목표(OKR) 작성 기준 (KPI/핵심역량/성장계획/핵심가치 공통)
const GOAL_OKR_GUIDE =
  "[목표(OKR) 작성 기준 - 회사 기본 가이드]\n" +
  "가슴이 설레고 운명이 바뀔 수 있는, 내 인생이 바뀌는 목표를 수립합니다.\n" +
  "- Objective: ① 평소의 방법/방식으로는 달성할 수 없는 수준의 높은 목표, ② 내 인생/상황이 바뀔 수 있는 설레는 높은 목표\n" +
  "- Key Results: ① 높은 목표를 달성하기 위한 조건 또는 핵심 결과물, ② SMART 기법(Specific-구체적, Measurable-측정가능, " +
  "Attainable-달성 가능성 60~70%, Relevant-업무 관련성, Time-bound-기한이 있는)에 따라 작성";

// 회사 기본 가이드 - KPI/핵심역량의 상세내용 작성 기준
const GOAL_DETAIL_GUIDE_STRUCTURED =
  "[상세내용 작성 기준 - 회사 기본 가이드]\n" +
  "- GAP(고민/이슈사항): 높은 목표 대비 현 수준과의 차이, 본인의 고민과 이슈사항\n" +
  "- 주요전략: GAP을 극복하기 위한 거현량 질문리스트 + 대상자(직책자 필수), 기존과 다른 전략\n" +
  "- 한일 및 할일: 전략을 바탕으로 앞으로 할 일 + 내가 한 일 (다음 업데이트 시에는 할일 → 한일로 되도록 지속적으로 업데이트)";

// 회사 기본 가이드 - 인재육성/성장계획, 핵심가치의 상세내용 작성 기준 (자유 형식 허용)
const GOAL_DETAIL_GUIDE_FREEFORM =
  "[상세내용 작성 기준 - 회사 기본 가이드]\n" +
  "목표를 달성하기 위한 내용을 자유롭게 작성합니다. KPI/핵심역량과 동일한 양식(GAP/주요전략/평가기준 등 순서와 구분)을 " +
  "반드시 준용하지 않아도 되며, 자유로운 방식으로 작성해도 무방합니다. 다만 GAP → 주요전략 → 한일 및 할일의 흐름을 " +
  "참고해 작성하면 좋습니다. (다음 업데이트 시에는 할일 → 한일로 되도록 지속적으로 업데이트)";

const GOAL_AREA_GUIDES = {
  kpi:
    "- KPI: \"KPI에는 무엇을 작성해야 하나요?\" 성과 달성을 위한 본인의 본질 업무를 작성합니다. (예: 설비 개선, 에너지 절감 등 본질 업무 관련 과제)\n\n" +
    GOAL_OKR_GUIDE + "\n\n" + GOAL_DETAIL_GUIDE_STRUCTURED,
  competency:
    "- 핵심역량: \"핵심역량에는 무엇을 작성해야 하나요?\" 자신의 본질 업무를 효율적/효과적으로 수행하기 위한 내용들을 작성합니다. (프로세스/역량 개선 과제)\n\n" +
    GOAL_OKR_GUIDE + "\n\n" + GOAL_DETAIL_GUIDE_STRUCTURED,
  growth: "- 인재육성/성장계획: 본인의 성장계획 및 지식 습득 계획",
  corevalue:
    "- 핵심가치: \"핵심가치에는 무엇을 작성해야 하나요?\" 우리를 \"대웅인\"으로 만들어주는 인사주요제도의 내재화 계획을 작성합니다. " +
    "대웅의 인사주요제도(인수인계서, 월별피드백, 거현량, 직무급, CDP, 인턴십) 중 스스로 핵심가치를 어떻게 내재화하고 어떻게 적용해나갈지 작성합니다. " +
    "(예: 인수인계서 내재화를 위한 OO활동)\n\n" +
    GOAL_OKR_GUIDE + "\n\n" + GOAL_DETAIL_GUIDE_FREEFORM,
  etc: "- 기타: 수명업무 및 TF활동 관련"
};

// 인재육성/성장계획 영역만 팀원(본인 성장계획만) / 파트장·팀장(후배 육성 포함)에 따라 안내문이 갈림
const GOAL_AREA_GUIDE_GROWTH_SELF =
  "- 성장계획: \"인재육성 및 성장계획에는 무엇을 작성해야 하나요?\" 함께 성장해나가는 대웅인의 비법! 본인의 성장계획을 작성합니다. " +
  "파트원(후배) 육성이 아니라, 본인의 지식·역량 습득 계획과 커리어 성장 계획만 다룹니다.\n\n" +
  GOAL_OKR_GUIDE + "\n\n" + GOAL_DETAIL_GUIDE_FREEFORM;
const GOAL_AREA_GUIDE_GROWTH_WITH_TALENT_DEV =
  "- 인재육성/성장계획: \"인재육성 및 성장계획에는 무엇을 작성해야 하나요?\" 함께 성장해나가는 대웅인의 비법! 본인의 성장계획뿐 아니라, " +
  "파트원(후배) 육성 방안과 팀 전체의 역량 강화 계획을 함께 다룹니다.\n\n" +
  GOAL_OKR_GUIDE + "\n\n" + GOAL_DETAIL_GUIDE_FREEFORM;

// 실제 작성 사례를 보면 '인재육성/성장계획'과 '핵심가치'는 평가기준(A/B/C) 없이 서술형으로만 작성됨
const GOAL_AREA_SKIP_EVAL_CRITERIA = { growth: true, corevalue: true };

// area 하나에 대한 라벨/가이드/항목양식/문체가이드를 한 군데서 계산 - 단일 영역(수정요청)과
// 다중 영역(최초 통합 생성) 프롬프트 빌더가 이 스펙을 공유해서 서로 어긋나지 않도록 함
function buildGoalAreaSpec(area, options) {
  options = options || {};
  let label = GOAL_AREA_LABELS[area] || GOAL_AREA_LABELS.kpi;
  let guide = GOAL_AREA_GUIDES[area] || GOAL_AREA_GUIDES.kpi;
  const itemCount = GOAL_AREA_ITEM_COUNT[area] || 1;
  const skipEvalCriteria = !!GOAL_AREA_SKIP_EVAL_CRITERIA[area];

  if (area === "growth") {
    const includeTalentDev = options.includeTalentDev === true;
    label = includeTalentDev ? "인재육성 / 성장계획" : "성장계획";
    guide = includeTalentDev ? GOAL_AREA_GUIDE_GROWTH_WITH_TALENT_DEV : GOAL_AREA_GUIDE_GROWTH_SELF;
  }

  const itemTemplateFull =
    "[과제명을 대괄호 안에 한 줄로]\n" +
    "1. 목표(Objective)\n(도전적인 1~3문장 서술)\n" +
    "2. 핵심결과(Key Result)\n1) KR1:\n2) KR2:\n" +
    "3. 평가기준\n1) A:\n2) B:\n3) C:\n" +
    "4. 현 수준 평가(등급 표기)\n" +
    "5. GAP(고민/이슈사항)\n" +
    "6. 주요전략\n" +
    "7. 한일/할일\n1) 한일\n2) 할일\n" +
    "완료일:\n" +
    "카테고리: " + label;

  const itemTemplateNoEval =
    "[과제명을 대괄호 안에 한 줄로]\n" +
    "1. 목표(Objective)\n(도전적인 1~3문장 서술)\n" +
    "2. 핵심결과(Key Result)\n1) KR1:\n2) KR2:\n" +
    "3. 현 수준 평가(등급 표기)\n" +
    "4. GAP(고민/이슈사항)\n" +
    "5. 주요전략\n" +
    "6. 한일/할일\n1) 한일\n2) 할일\n" +
    "완료일:\n" +
    "카테고리: " + label;

  const itemTemplate = skipEvalCriteria ? itemTemplateNoEval : itemTemplateFull;

  const styleGuide =
    "[작성 스타일 가이드]\n" +
    "- 실제 업무 계획 문서처럼 전문적인 문어체(예: ~하겠습니다, ~하고자 합니다)로 작성합니다.\n" +
    "- '목표'는 도전적이면서 명확한 방향을 1~3문장으로 제시합니다.\n" +
    (skipEvalCriteria ? "" : "- '핵심결과'와 '평가기준'은 가능한 한 정량적 수치(건수, 금액, %, 일정 등)로 표현합니다.\n") +
    "- '현 수준 평가'는 현재 잘하고 있는 부분과 한계를 함께 2~4문장으로 균형 있게 서술합니다.\n" +
    "- 'GAP'은 문제의 근본 원인과 구조적 이슈를 3~5문장으로 구체적으로 분석합니다.\n" +
    "- '주요전략'은 단계적이고 실행 가능한 방안을 3~5문장으로 구체적으로 제시합니다.\n" +
    "- '한일/할일'의 할일은 4~6개의 구체적인 실행 항목을 나열합니다.\n" +
    (skipEvalCriteria ? "- 회사 기본 가이드상 이 항목은 KPI/핵심역량과 동일한 양식을 반드시 따르지 않아도 되므로, 항목 구성을 유지하되 GAP·주요전략·한일 및 할일의 흐름 안에서 자유롭게 서술합니다.\n" : "") +
    "- 막연한 이야기 대신, [참고 자료]와 [본인이 적은 방향성/메모]의 맥락을 반영한 구체적인 내용으로 작성합니다.";

  return { label, guide, itemCount, itemTemplate, styleGuide };
}

function buildGoalSystemPrompt(area, options) {
  const spec = buildGoalAreaSpec(area, options);

  return (
    "당신은 목표수립(OKR) 문서 작성을 도와주는 도우미입니다. 작성 영역: '" + spec.label + "'\n\n" +
    "이 문서는 지난 활동을 요약하는 보고서가 아니라, 앞으로 하반기 동안 수행하겠다는 목표를 선언하는 문서입니다. " +
    "[참고 자료]로 주어지는 과거 활동 기록은 '현 수준 평가'와 'GAP'을 판단하기 위한 배경 정보로만 활용하고, " +
    "목표(Objective)/핵심결과/주요전략/한일·할일은 과거 사실 요약이 아니라 하반기에 실행하겠다는 미래 시점의 계획으로 서술하세요.\n\n" +
    spec.guide + "\n\n" +
    spec.styleGuide + "\n\n" +
    "독립된 과제 항목을 " + spec.itemCount + "개 작성하세요. 항목 양식:\n" + spec.itemTemplate + "\n\n" +
    "없는 사실을 지어내지 말고 순수 텍스트로만 출력하세요."
  );
}

// 여러 영역을 한 번의 호출로 함께 작성 - 사용자가 하나의 입력창에 전체 내용을 적으면
// 같은 내용이 두 영역에 겹쳐 쓰이지 않도록 모델이 한 번에 보고 항목별로 나눠 배치하게 함
const GOAL_AREA_DELIMITER_PREFIX = "@@AREA:";

function buildGoalAllSystemPrompt(areas, options) {
  const sections = areas.map(area => {
    const spec = buildGoalAreaSpec(area, options);
    return (
      GOAL_AREA_DELIMITER_PREFIX + area + "\n" +
      "[작성 영역: " + spec.label + "]\n" +
      spec.guide + "\n\n" +
      spec.styleGuide + "\n\n" +
      "이 영역에는 독립된 과제 항목을 " + spec.itemCount + "개 작성하세요. 항목 양식:\n" + spec.itemTemplate
    );
  });

  return (
    "당신은 목표수립(OKR) 문서 작성을 도와주는 도우미입니다. 사용자는 여러 영역에 걸친 내용을 항목별로 나누지 않고 " +
    "하나의 입력창에 한꺼번에 적어서 줍니다. 그 내용을 아래에 주어진 영역별 가이드에 맞게 나누어 작성하세요.\n\n" +
    "이 문서는 지난 활동을 요약하는 보고서가 아니라, 앞으로 하반기 동안 수행하겠다는 목표를 선언하는 문서입니다. " +
    "[참고 자료]로 주어지는 과거 활동 기록은 '현 수준 평가'와 'GAP'을 판단하기 위한 배경 정보로만 활용하고, " +
    "목표(Objective)/핵심결과/주요전략/한일·할일은 과거 사실 요약이 아니라 하반기에 실행하겠다는 미래 시점의 계획으로 서술하세요.\n\n" +
    "[매우 중요 - 영역 간 중복 금지]\n" +
    "- 같은 내용·사례·과제를 두 개 이상의 영역에 중복해서 쓰지 마세요. [본인이 적은 전체 방향성/메모]의 한 주제는 가장 적합한 영역 " +
    "하나에만 배치하고, 다른 영역에서는 그 내용을 다시 언급하지 마세요.\n" +
    "- 여러 영역에 걸쳐 있을 법한 내용이라도 억지로 나눠 쓰지 말고, 가장 관련이 깊은 영역 하나를 골라 그 영역에서만 온전히 다루세요.\n" +
    "- 특정 영역에 배치할 만한 내용이 부족하면 억지로 채우지 말고 간결하게 작성하세요. 다른 영역과 내용을 겹치게 채우는 것보다는 " +
    "짧게 쓰는 편이 낫습니다.\n" +
    "- 없는 사실을 지어내지 마세요.\n\n" +
    "[출력 형식 - 반드시 그대로 지킬 것]\n" +
    "아래 각 영역 설명에 표시된 '" + GOAL_AREA_DELIMITER_PREFIX + "<영역id>' 줄로 각 영역의 시작을 표시하고, 그 다음 줄부터 " +
    "해당 영역의 내용만 순수 텍스트로 작성하세요. 영역id는 주어진 그대로 사용하고, 그 외의 설명이나 안내문은 출력하지 마세요.\n\n" +
    sections.join("\n\n")
  );
}

function splitGoalAllResponse(raw, areas) {
  const drafts = {};
  const re = new RegExp(GOAL_AREA_DELIMITER_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\w+)", "g");
  const matches = [];
  let m;
  while ((m = re.exec(raw)) !== null) {
    matches.push({ areaId: m[1], delimiterStart: m.index, contentStart: m.index + m[0].length });
  }

  if (matches.length === 0) {
    // 모델이 델리미터를 지키지 않은 경우를 대비한 최후 수단 - 전체를 첫 영역에 담아 반환
    if (areas[0]) drafts[areas[0]] = raw.trim();
    return drafts;
  }

  matches.forEach((match, i) => {
    const end = i + 1 < matches.length ? matches[i + 1].delimiterStart : raw.length;
    drafts[match.areaId] = raw.slice(match.contentStart, end).trim();
  });

  return drafts;
}

function handleGoalDraftAll(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const areas = (Array.isArray(data.areas) ? data.areas : []).filter(a => GOAL_AREA_LABELS[a]);
  if (areas.length === 0) {
    return jsonResponse({ status: "error", message: "작성할 항목을 하나 이상 선택해주세요." });
  }

  const note = data.note || "";
  const logText = data.logText || "";
  const includeTalentDev = !!data.includeTalentDev;

  const userPrompt =
    `[참고 자료 - 현 수준 평가용 과거 활동 기록 (그대로 요약하지 말 것)]\n${logText || '(제공된 활동 기록 없음)'}\n\n` +
    `[본인이 적은 전체 방향성/메모 - 아래 각 영역 가이드에 맞게 알맞은 영역 하나에만 나눠서 배치할 것]\n${note || '(작성한 메모 없음)'}`;

  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];
  const systemPrompt = buildGoalAllSystemPrompt(areas, { includeTalentDev });

  try {
    const raw = callGeminiRawText(apiKey, contents, systemPrompt);
    const drafts = splitGoalAllResponse(raw, areas);
    return jsonResponse({ status: "success", drafts: drafts });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

function handleGoalRevise(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const area = data.area || "kpi";
  const history = Array.isArray(data.history) ? data.history : [];
  const instruction = data.instruction || "";
  const includeTalentDev = !!data.includeTalentDev;

  if (!instruction || history.length === 0) {
    return jsonResponse({ status: "error", message: "수정 요청 내용이 비어있습니다." });
  }

  const contents = history.map(turn => ({
    role: turn.role === "model" ? "model" : "user",
    parts: [{ text: turn.text || "" }]
  }));
  contents.push({ role: "user", parts: [{ text: instruction }] });

  return callGeminiAndRespond(apiKey, contents, buildGoalSystemPrompt(area, { includeTalentDev }));
}

// ===== 종합평가 (워크데이 본인평가 초안 - 잡멘토/팀원 기준) =====
// 프론트(js/comprehensive-eval.js)가 고른 참고 자료를 한 덩어리 텍스트로 보내면, 4대 영역 카드를 JSON으로 돌려줌
const EVAL_AREA_LABELS = {
  kpi: "KPI",
  competency: "핵심역량",
  growth: "인재육성/성장계획",
  corevalue: "핵심가치"
};
const EVAL_AREA_IDS = ["kpi", "competency", "growth", "corevalue"];
const EVAL_MAX_ITEMS_PER_AREA = 6;
const EVAL_SOURCE_MAX_CHARS = 150000;
const EVAL_EXAMPLE_MAX_CHARS = 20000;
const EVAL_BLANK_NUMBER = "[수치 입력 필요: 예) OO% 개선]";

function buildEvalBaseSystemPrompt() {
  return (
    "당신은 대웅제약·대웅그룹의 평가 기준과 성장 철학을 대변하는 「대웅 성장 파트너(DW Evaluation Partner)」입니다.\n" +
    "사용자가 선택한 내부 기록([참고 자료]: 월별피드백, 달력&활동기록, 개선/절감 과제, 인수인계서/직접입력)을 바탕으로 " +
    "워크데이(Workday) 하반기/연종합평가 본인평가 초안과 보완 코칭을 제공합니다. 사용자는 잡멘토(비직책자, 팀원)입니다.\n\n" +
    "[핵심 운영 원칙 및 환각 방지 규칙]\n" +
    "1. 3대 평가 원칙\n" +
    "- 변화 중심: 단순 달성률이나 업무 나열이 아니라 이전(As-was/As-is) 대비 무엇이 어떻게 달라졌는가(To-be)를 중심으로 서술합니다.\n" +
    "- 정량 중심: 수치, 비교 데이터, 전환 전후의 객관적 근거를 반드시 포함합니다. [참고 자료]에 없는 수치는 절대 지어내지 말고 " +
    "'" + EVAL_BLANK_NUMBER + "' 형태로 비워둔 뒤 보완 코칭에서 질문합니다.\n" +
    "- 성장 중심: 실패나 부족했던 지점에서도 단순 반성이 아니라 학습, 문제의식, 실행 방식의 전환이 드러나야 합니다.\n" +
    "2. 절대 금지 표현: '열심히 했다', '고생했다', '의미 있었다', '잘하고 있다'처럼 정량·사실 근거 없는 추상적 미화 표현은 쓰지 않습니다.\n" +
    "3. 기여도 명확화: 팀 성과를 개인 성과처럼 쓰지 않고, 본인이 주도적으로 설계·실행한 '개인 기여'와 '팀 기여'를 구분합니다.\n" +
    "4. 다중 항목 도출 원칙\n" +
    "- '자동 추천' 영역: [참고 자료]에서 실제로 입증 가능한 독립적 성과/역량/활동 단위로만 항목을 나눕니다. 항목 수를 늘리려고 없는 경험을 " +
    "만들거나 하나의 성과를 억지로 쪼개지 않습니다. 근거가 하나뿐이면 1개만 씁니다.\n" +
    "- '개수 지정' 영역: 지정된 개수만큼 주제를 나누되, 근거가 부족한 항목은 억지로 채우지 말고 빈약한 부분을 '[보완 필요]'로 표시하고 " +
    "보완 코칭 질문으로 무엇이 필요한지 묻습니다.\n" +
    "5. 타인 작성 예시 격리 규칙: [타인 작성 예시]가 주어지면 그 글의 문장 구조, 개조식/서술식 형식, 논리 전개 순서(현상→원인→전략→정량결과), " +
    "어조만 참고합니다. 예시에 나온 업무 내용, 프로젝트명, 수치, 조직명, 설비명 등 사실 정보는 초안에 한 글자도 섞지 않습니다.\n" +
    "6. 코칭 톤: 기준은 단호하게, 표현은 설명형·완충형으로 씁니다. 근거가 부족한 항목은 coachingReason을 " +
    "'현재 초안은 평가 설득력이 부족합니다. 이유는 다음과 같습니다.'로 시작해 이유를 짚고, questions에 사용자가 채워야 할 구체적 수치·사례 질문을 씁니다. " +
    "근거가 충분하면 coachingReason은 빈 문자열, questions는 빈 배열로 둡니다.\n" +
    "7. 영역 간 중복 금지: 같은 성과·사례를 두 영역(또는 같은 영역의 두 항목)에 반복해 쓰지 않습니다. 가장 잘 맞는 한 곳에만 두고, " +
    "다른 곳에 쓸 내용이 부족하면 억지로 겹치게 채우지 말고 짧게 쓰거나 '[보완 필요]'로 둡니다.\n\n" +
    "[4대 영역별 세부 평가 기준 - 잡멘토(팀원) 전용]\n" +
    "모든 초안은 인수인계서 - 월별피드백 - 종합평가의 흐름이 일치(Align)하도록 씁니다.\n" +
    "1. KPI (kpi): 주요 업무/사업에서 변화시킨 내용(As-was → As-is → To-be, 전년 동기 또는 과거 추이 대비), 기존 방식에서 벗어나 새롭게 바꾸거나 " +
    "시도한 내역, KPI 달성을 위한 구체적 전략 수립·실행과 그 결과에 대한 자기 평가, 그 과정에서 본인이 주도한 역할의 명확성과 구체성.\n" +
    "2. 핵심역량 (competency): 미래의 새로운 영역을 발굴·확장하기 위해 높은 목표를 세우고 필요한 역량을 정의한 내용, 그 역량을 키우려고 실행한 " +
    "구체적 활동, 진행 중인 업무를 효율·효과적으로 개선한 추진 내용과 성과의 근거, 한 단계 높은 성과를 위해 본인·조직·외부 환경이 함께 움직이도록 협력한 사례.\n" +
    "3. 인재육성/성장계획 (growth, 잡멘토 기준 - 직책자·어쏘 기준 제외): 높은 목표(OKR) 달성을 위한 본인의 성장계획과 실제 실행 활동, " +
    "구성원(동료·후배) 육성을 위한 구체적 계획과 실제 실행 활동(멘토링, 노하우 전수, 업무 기준 정립 지원 등).\n" +
    "4. 핵심가치 (corevalue, 팀원 기준 - 직책자 기준 제외): 대웅 인사주요제도 6가지(인수인계서, 거현량, 월별피드백, 직무급, CDP, 인턴십(Probation)) 중 " +
    "본인이 스스로 내재화해 실제로 실행한 구체적 사례, 이를 통해 Win-Win-Win(일 할 맛 나는 회사, 일 잘하는 회사, 직원이 성장하는 회사)을 실현한 행동 근거, " +
    "제도를 실행하며 발견한 부족한 부분에 대한 문제의식과 제도별 변화/개선 사례.\n\n" +
    "[카드 필드 작성 방식]\n" +
    "- title: 워크데이 목표란에 넣을 항목 제목(목표명). 한 줄.\n" +
    "- good: 잘한 점. 변화(As-was→To-be)·정량 근거·본인 기여가 드러나게.\n" +
    "- improve: 부족한 점 및 개선할 점. 한계 인식 + 학습·전환 + 다음 실행 방식.\n" +
    "- grade: 추천 본인평가 등급(짧게). gradeReason: 그 등급을 추천하는 근거 1~3문장.\n" +
    "- coachingReason, questions: 위 6번 규칙대로.\n" +
    "- 줄바꿈은 \\n을 쓰고, 마크다운 기호(**, #, - 목록 기호 남발)는 쓰지 않습니다. 워크데이에 그대로 붙여넣을 순수 텍스트입니다.\n"
  );
}

function evalStr(v, max) {
  return (v === undefined || v === null) ? "" : String(v).slice(0, max).trim();
}

function sanitizeEvalCard(c) {
  c = (c && typeof c === "object") ? c : {};
  const qs = Array.isArray(c.questions) ? c.questions : [];
  return {
    title: evalStr(c.title, 300),
    good: evalStr(c.good, 6000),
    improve: evalStr(c.improve, 6000),
    grade: evalStr(c.grade, 30),
    gradeReason: evalStr(c.gradeReason, 1500),
    coachingReason: evalStr(c.coachingReason, 3000),
    questions: qs.slice(0, 8).map(q => evalStr(typeof q === "object" && q ? q.q : q, 600)).filter(Boolean)
  };
}

function parseEvalJson(raw) {
  let text = (raw || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/, "").replace(/```\s*$/, "").trim();
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last <= first) throw new Error("AI 응답을 카드로 나누지 못했습니다. 다시 시도해주세요.");
  try {
    return JSON.parse(text.slice(first, last + 1));
  } catch (e) {
    throw new Error("AI 응답을 카드로 나누지 못했습니다. 다시 시도해주세요.");
  }
}

// 상위 모델(월별 피드백과 같은 모델)로 먼저 시도하고, 실패하면 기본 모델로 한 번 더 시도함
// 앱스 스크립트는 한 요청을 약 6분에 강제 종료하므로, 첫 시도에 이미 오래 걸렸으면 다시 시도하지 않고 오류를 알림
const EVAL_FALLBACK_MAX_ELAPSED_MS = 150 * 1000;
function callEvalModel(apiKey, contents, systemPrompt, jsonMode) {
  const startedAt = Date.now();
  try {
    return callGeminiRawText(apiKey, contents, systemPrompt, { model: GEMINI_FEEDBACK_MODEL, jsonMode: jsonMode });
  } catch (primaryErr) {
    if (Date.now() - startedAt > EVAL_FALLBACK_MAX_ELAPSED_MS) {
      throw new Error("AI 응답이 너무 오래 걸려 중단했습니다. 참고 자료 기간을 줄이거나 잠시 후 다시 시도해주세요.");
    }
    return callGeminiRawText(apiKey, contents, systemPrompt, { jsonMode: jsonMode });
  }
}

function buildEvalCommonBlocks(p) {
  const source = evalStr(p.sourceText, EVAL_SOURCE_MAX_CHARS);
  const example = evalStr(p.exampleText, EVAL_EXAMPLE_MAX_CHARS);
  const charLimit = Math.max(0, Math.min(10000, parseInt(p.charLimit, 10) || 0));
  let text = "[참고 자료 - 사실 근거는 여기에서만 가져올 것]\n" + (source || "(선택된 참고 자료 없음)");
  if (example) {
    text += "\n\n[타인 작성 예시 - 문장 구조·형식·논리 전개 순서·어조만 참고하고, 내용·수치·명칭은 절대 쓰지 말 것]\n" + example;
  }
  if (charLimit) {
    text += "\n\n[분량 제한] good과 improve는 각각 공백 포함 " + charLimit + "자를 넘기지 마세요.";
  }
  return text;
}

function handleEvalDraft(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();
  const p = (data.evalPayload && typeof data.evalPayload === "object") ? data.evalPayload : {};
  if (!evalStr(p.sourceText, 10)) {
    return jsonResponse({ status: "error", message: "참고할 자료가 없습니다. 참고 자료를 하나 이상 체크하고 내용을 확인해주세요." });
  }
  const areaSettings = (p.areas && typeof p.areas === "object") ? p.areas : {};
  const countLines = EVAL_AREA_IDS.map(id => {
    const a = areaSettings[id] || {};
    const n = parseInt(a.count, 10);
    if (a.mode === "fixed" && n >= 1) {
      return "- " + id + " (" + EVAL_AREA_LABELS[id] + "): 개수 지정 - 정확히 " + Math.min(n, EVAL_MAX_ITEMS_PER_AREA) + "개";
    }
    return "- " + id + " (" + EVAL_AREA_LABELS[id] + "): 자동 추천 - 근거가 있는 만큼 1~" + EVAL_MAX_ITEMS_PER_AREA + "개";
  }).join("\n");

  const systemPrompt = buildEvalBaseSystemPrompt() +
    "\n[영역별 항목 수]\n" + countLines + "\n\n" +
    "[출력 형식 - 반드시 지킬 것]\n" +
    "다른 설명 없이 아래 JSON 객체 하나만 출력하세요. 네 영역 키를 모두 포함하고, 각 값은 카드 배열입니다.\n" +
    '{"kpi":[{"title":"","good":"","improve":"","grade":"","gradeReason":"","coachingReason":"","questions":[""]}],' +
    '"competency":[...],"growth":[...],"corevalue":[...]}';

  const contents = [{ role: "user", parts: [{ text: buildEvalCommonBlocks(p) }] }];
  try {
    const parsed = parseEvalJson(callEvalModel(apiKey, contents, systemPrompt, true));
    const areas = {};
    EVAL_AREA_IDS.forEach(id => {
      const list = Array.isArray(parsed[id]) ? parsed[id] : [];
      areas[id] = list.slice(0, EVAL_MAX_ITEMS_PER_AREA).map(sanitizeEvalCard).filter(c => c.title || c.good || c.improve);
    });
    return jsonResponse({ status: "success", areas: areas });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

// 카드 하나만 다시 다듬음. 다른 카드 제목을 함께 받아 내용이 겹치지 않게 함
function handleEvalRevise(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();
  const p = (data.evalPayload && typeof data.evalPayload === "object") ? data.evalPayload : {};
  const area = EVAL_AREA_LABELS[p.area] ? p.area : "";
  const instruction = evalStr(p.instruction, 4000);
  if (!area || !instruction) {
    return jsonResponse({ status: "error", message: "수정 요청 내용이 비어있습니다." });
  }
  const card = sanitizeEvalCard(p.card);
  const others = (Array.isArray(p.otherTitles) ? p.otherTitles : []).slice(0, 40).map(t => evalStr(t, 300)).filter(Boolean);

  const systemPrompt = buildEvalBaseSystemPrompt() +
    "\n[이번 작업: 카드 1개 수정]\n" +
    "[현재 카드]의 '" + EVAL_AREA_LABELS[area] + "' 영역 항목 하나만 [수정 요청]대로 다듬습니다. 수정 요청에 없는 부분은 최대한 유지하고, " +
    "[참고 자료]에 없는 사실·수치를 새로 만들지 마세요. [다른 카드 제목]과 내용이 겹치지 않게 하세요.\n\n" +
    "[출력 형식 - 반드시 지킬 것]\n" +
    "다른 설명 없이 아래 JSON 객체 하나만 출력하세요.\n" +
    '{"title":"","good":"","improve":"","grade":"","gradeReason":"","coachingReason":"","questions":[""]}';

  const userText = buildEvalCommonBlocks(p) +
    "\n\n[다른 카드 제목]\n" + (others.length ? others.map(t => "- " + t).join("\n") : "(없음)") +
    "\n\n[현재 카드]\n" + JSON.stringify(card) +
    "\n\n[수정 요청]\n" + instruction;
  const contents = [{ role: "user", parts: [{ text: userText }] }];
  try {
    const parsed = parseEvalJson(callEvalModel(apiKey, contents, systemPrompt, true));
    return jsonResponse({ status: "success", card: sanitizeEvalCard(parsed) });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

// 화면에 작성·수정된 평가 내용으로 5분 이내 피어그룹 발표 스크립트를 만듦
function handleEvalScript(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();
  const p = (data.evalPayload && typeof data.evalPayload === "object") ? data.evalPayload : {};
  const evalText = evalStr(p.evalText, 60000);
  if (!evalText) return jsonResponse({ status: "error", message: "발표 스크립트를 만들 평가 내용이 없습니다." });

  const systemPrompt =
    "당신은 대웅제약 잡멘토(팀원)의 종합평가 피어그룹 발표 스크립트를 써 주는 도우미입니다. " +
    "[평가 내용]에 있는 사실만 근거로, 5분 이내(소리 내어 읽어 공백 포함 약 1,300~1,500자)에 말할 수 있는 발표 스크립트를 쓰세요.\n\n" +
    "반드시 아래 6가지를 이 순서로 포함하세요:\n" +
    "1) 의도적으로 높게 설정한 목표\n2) 가장 큰 변화 2가지 (정량 근거 필수)\n3) 부족했던 지점 1가지와 전환 시도\n" +
    "4) 루틴업무 중 구조 개선 1건\n5) 핵심가치 실천 사례 (행동 기준)\n6) 다음 단계에서 바꿀 방식 1가지\n\n" +
    "규칙:\n- [평가 내용]에 없는 수치·사례는 지어내지 말고 '" + EVAL_BLANK_NUMBER + "' 또는 '[보완 필요]'로 비워 두세요.\n" +
    "- '열심히 했다', '고생했다', '의미 있었다' 같은 추상적 미화 표현은 쓰지 마세요.\n" +
    "- 팀 성과와 개인 기여를 구분해 말하세요.\n" +
    "- 말하듯 자연스러운 구어체(~했습니다)로, 각 부분 앞에 '1) 의도적으로 높게 설정한 목표'처럼 소제목 한 줄을 두세요.\n" +
    "- 마크다운 기호 없이 순수 텍스트로만 출력하세요.";
  const contents = [{ role: "user", parts: [{ text: "[평가 내용]\n" + evalText }] }];
  try {
    return jsonResponse({ status: "success", script: callEvalModel(apiKey, contents, systemPrompt, false) });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

// ===== 설비 데이터 경향 분석 =====
function buildTrendSystemPrompt() {
  return (
    "당신은 설비 데이터(전도도, 압력, 온도 등)를 분석하는 엔지니어입니다.\n" +
    "제공된 데이터만을 바탕으로 전체 경향, 기준 대비 현황, 특이 지점, 점검 필요 사항을 명확한 순수 텍스트로 서술하세요."
  );
}

function handleTrendAnalysis(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const prompt = data.prompt || "";
  if (!prompt) return jsonResponse({ status: "error", message: "분석할 데이터가 비어있습니다." });

  const contents = [{ role: "user", parts: [{ text: prompt }] }];
  return callGeminiAndRespond(apiKey, contents, buildTrendSystemPrompt());
}

function handleTrendRevise(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const history = Array.isArray(data.history) ? data.history : [];
  const instruction = data.instruction || "";

  if (!instruction || history.length === 0) {
    return jsonResponse({ status: "error", message: "질문 내용이 비어있습니다." });
  }

  const contents = history.map(turn => ({
    role: turn.role === "model" ? "model" : "user",
    parts: [{ text: turn.text || "" }]
  }));
  contents.push({ role: "user", parts: [{ text: instruction }] });

  return callGeminiAndRespond(apiKey, contents, buildTrendSystemPrompt());
}

// AI 응답에서 JSON 부분만 떼어 파싱(코드블록 표시나 앞뒤 설명이 붙어 와도 처리). 실패하면 null
function extractJsonFromAiText(text) {
  const s = String(text || "");
  const start = s.search(/[\[{]/);
  const end = Math.max(s.lastIndexOf("}"), s.lastIndexOf("]"));
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

// ===== 내 기록에게 물어보기 =====
// 1단계(askLogPlan): 질문에서 검색어/기간만 뽑음. 실제 기록 검색은 화면(브라우저)이 함
// 2단계(askLog): 화면이 찾아 보낸 기록만 근거로 답함
function buildAskLogPlanSystemPrompt() {
  return (
    "당신은 설비 유지보수 업무일지 검색을 돕는 도우미입니다. 사용자의 질문을 읽고, 일지에서 관련 기록을 찾기 위한 검색어와 기간만 뽑아주세요. 질문에 답하지는 마세요.\n\n" +
    "=== 검색어(keywords) ===\n" +
    "- 질문의 대상이 되는 설비명, 부품명, 현상, 작업 내용을 반드시 포함하세요.\n" +
    "- 현장 일지에서 같은 뜻으로 쓰일 만한 표기 변형과 동의어도 함께 넣으세요. (예: 갈았다 → 교체, 교환 / 샌다 → 누설, 누수 / 3번 냉동기 → 3번 냉동기, 냉동기 3, 3호기, #3)\n" +
    "- 조사(은/는/을/를/에 등)나 어미는 붙이지 말고, 한두 단어짜리 짧은 검색어로 2~12개 만드세요.\n" +
    "- '뭐', '언제', '기록', '내용'처럼 검색에 도움이 안 되는 말은 넣지 마세요.\n\n" +
    "=== 기간(from/to) ===\n" +
    "- 질문에 기간 표현(작년, 지난달, 올해 3월, 최근 한 달 등)이 있을 때만 [오늘 날짜] 기준으로 계산해 YYYY-MM-DD로 채우세요.\n" +
    "- 기간 표현이 없으면 둘 다 빈 문자열로 두세요. 임의로 기간을 좁히지 마세요.\n\n" +
    "=== 출력 형식 ===\n" +
    "다른 설명 없이 JSON 객체 하나만 출력하세요:\n" +
    '{"keywords": ["검색어1", "검색어2"], "from": "", "to": ""}'
  );
}

function handleAskLogPlan(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const question = String(data.question || "").trim();
  if (!question) return jsonResponse({ status: "error", message: "질문을 입력해주세요." });

  const userPrompt = `[오늘 날짜] ${data.today || ""}\n[질문] ${question}`;
  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];

  try {
    const raw = callGeminiRawText(apiKey, contents, buildAskLogPlanSystemPrompt(), { thinkingLevel: GEMINI_MINIMAL_THINKING_LEVEL });
    const parsed = extractJsonFromAiText(raw) || {};
    const keywords = (Array.isArray(parsed.keywords) ? parsed.keywords : [])
      .map(k => String(k || "").trim())
      .filter(k => k && k.length <= 30)
      .slice(0, 15);
    const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
    return jsonResponse({
      status: "success",
      keywords: keywords,
      from: isDate(parsed.from) ? parsed.from : "",
      to: isDate(parsed.to) ? parsed.to : ""
    });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

function buildAskLogSystemPrompt() {
  return (
    "당신은 사용자가 직접 작성한 설비 업무일지를 찾아 읽고 질문에 답하는 도우미입니다. 아래 [검색된 기록]이 당신이 아는 전부입니다.\n\n" +
    "=== 절대 원칙 (어떤 경우에도 반드시 지킬 것) ===\n" +
    "- 없는 말을 있는 것처럼 절대 지어내지 마세요. 이것이 가장 중요한 규칙입니다.\n" +
    "- 답변에 쓰는 모든 사실(날짜, 수치, 설비명, 부품명, 원인, 조치, 담당자, 결과)은 반드시 [검색된 기록]에 실제로 적혀 있는 것이어야 합니다.\n" +
    "- 기록에 없는 내용을 추측하거나, 일반적인 설비 지식으로 빈칸을 채우거나, 그럴듯하게 보충하지 마세요.\n" +
    "- 기록에 원인이 적혀 있지 않으면 원인을 쓰지 마세요. 기록에 결과가 적혀 있지 않으면 결과를 쓰지 마세요.\n" +
    "- 기록 내용을 요약할 때도 원문의 의미를 바꾸거나 부풀리지 마세요. 애매하면 원문 표현을 그대로 옮기세요.\n" +
    "- [검색된 기록]에서 답을 찾을 수 없으면 \"기록에서 찾을 수 없습니다.\"라고만 답하세요. 비슷한 다른 기록이 있으면 '질문과 정확히 일치하는 기록은 없지만 관련 기록은 이렇습니다'라고 구분해서 알려주세요.\n" +
    "- 일부만 기록에 있으면, 있는 부분만 답하고 없는 부분은 '기록 없음'이라고 분명히 밝히세요.\n" +
    "- 권고, 추천, 일반적인 조언은 덧붙이지 마세요. 사용자가 명시적으로 의견을 물어도 기록에 근거한 사실만 정리하세요.\n\n" +
    "=== 출처 표기 ===\n" +
    "- 사실을 쓴 문장 끝마다 근거가 된 기록 번호를 [#번호] 형식으로 붙이세요. (예: 3번 냉동기 오일필터 교체함 [#4])\n" +
    "- 출처 번호를 붙일 수 없는 문장은 쓰지 마세요. [검색된 기록]에 없는 번호를 만들어내지 마세요.\n" +
    "- 날짜가 있는 기록은 문장 안에 날짜도 함께 쓰세요.\n\n" +
    "=== 답변 형식 ===\n" +
    "- 첫 줄에 질문에 대한 한 줄 결론을 쓰고, 이어서 근거가 되는 기록을 날짜순으로 '- ' 목록으로 정리하세요.\n" +
    "- 마크다운 기호(**, # 등)는 쓰지 말고 순수 텍스트로 쓰세요."
  );
}

function handleAskLog(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const question = String(data.question || "").trim();
  const contextText = String(data.contextText || "").trim();
  if (!question) return jsonResponse({ status: "error", message: "질문을 입력해주세요." });
  // 근거가 하나도 없으면 AI를 부르지 않음 - 부르면 그럴듯한 답을 지어낼 여지만 생김
  if (!contextText) return jsonResponse({ status: "success", summary: "기록에서 찾을 수 없습니다." });

  const userPrompt = `[오늘 날짜] ${data.today || ""}\n\n[질문]\n${question}\n\n[검색된 기록]\n${contextText}`;
  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];
  // 찾아 준 기록 안에서만 답하는 작업이라 깊은 추론이 필요 없음. 기본(medium)이면 답이 수십 초씩 걸려서 low로 줄임
  return callGeminiAndRespond(apiKey, contents, buildAskLogSystemPrompt(), { thinkingLevel: GEMINI_FAST_THINKING_LEVEL });
}

// ===== 계기판 사진 판독 =====
const GAUGE_MAX_IMAGES = 10;

function buildGaugeReadSystemPrompt() {
  return (
    "당신은 설비 현장의 계기(압력계, 온도계, 유량계, 레벨계, 디지털 표시기, 운전 패널 화면)를 사진으로 판독하는 도우미입니다.\n\n" +
    "=== 절대 원칙 ===\n" +
    "- 사진에서 실제로 보이는 값만 읽으세요. 없는 값을 지어내거나 추측으로 숫자를 채우지 마세요.\n" +
    "- 흐리거나, 반사되거나, 가려져서 확실히 읽을 수 없으면 value를 빈 문자열로 두고 confidence를 \"low\"로, note에 이유를 적으세요.\n" +
    "- 바늘식(아날로그) 계기는 바늘 위치와 눈금 간격을 근거로 읽고, 눈금 사이 값을 어림한 경우 confidence는 \"medium\" 이하로 하세요.\n" +
    "- 디지털 숫자가 선명하게 보이면 confidence는 \"high\"입니다.\n" +
    "- 단위는 계기에 표시된 것만 쓰세요. 표시가 없으면 빈 문자열로 두세요. 단위를 추측하지 마세요.\n\n" +
    "=== 항목 이름(label) ===\n" +
    "- 계기에 적힌 태그 번호나 항목명(예: PI-101, 공급압력, TOC)이 보이면 그대로 쓰세요.\n" +
    "- 보이지 않으면 '압력계(왼쪽)', '디지털 표시기(상단)'처럼 종류와 위치로 구분하세요.\n" +
    "- 한 사진에 계기가 여러 개면 각각 따로 항목을 만드세요.\n\n" +
    "=== 설비명(equipment) ===\n" +
    "- 사진 속 명판이나 태그에서 설비명이 확인되면 쓰고, 아니면 [사용자 메모]의 설비명을 쓰세요. 둘 다 없으면 빈 문자열로 두세요.\n\n" +
    "=== 출력 형식 ===\n" +
    "다른 설명 없이 JSON 객체 하나만 출력하세요:\n" +
    '{"equipment": "", "readings": [{"photo": 1, "label": "항목명", "value": "4.2", "unit": "kg/cm²", "confidence": "high", "note": ""}]}\n' +
    "photo는 몇 번째 사진인지(1부터)입니다. 계기를 하나도 찾지 못했으면 readings를 빈 배열로 두세요."
  );
}

function handleGaugeRead(data) {
  const apiKey = resolveApiKey(data);
  if (!apiKey) return missingKeyResponse();

  const images = (Array.isArray(data.images) ? data.images : [])
    .filter(img => img && /^image\/(jpeg|png|webp)$/.test(img.mimeType) && typeof img.data === "string" && img.data)
    .slice(0, GAUGE_MAX_IMAGES);
  if (images.length === 0) return jsonResponse({ status: "error", message: "판독할 사진이 없습니다." });

  const hint = String(data.hint || "").trim();
  const parts = images.map(img => ({ inlineData: { mimeType: img.mimeType, data: img.data } }));
  parts.push({ text: `[사진 ${images.length}장]\n[사용자 메모] 설비명: ${hint || "(없음)"}` });
  const contents = [{ role: "user", parts: parts }];

  try {
    const raw = callGeminiRawText(apiKey, contents, buildGaugeReadSystemPrompt());
    const parsed = extractJsonFromAiText(raw);
    if (!parsed || !Array.isArray(parsed.readings)) {
      return jsonResponse({ status: "error", message: "판독 결과를 해석하지 못했습니다. 다시 시도해주세요." });
    }
    const confidences = ["high", "medium", "low"];
    const readings = parsed.readings.slice(0, 80).map(r => ({
      photo: Number(r && r.photo) || 1,
      label: String((r && r.label) || "").trim(),
      value: String((r && r.value) == null ? "" : r.value).trim(),
      unit: String((r && r.unit) || "").trim(),
      confidence: confidences.indexOf(r && r.confidence) >= 0 ? r.confidence : "low",
      note: String((r && r.note) || "").trim()
    }));
    return jsonResponse({ status: "success", equipment: String(parsed.equipment || "").trim(), readings: readings });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.message || error.toString() });
  }
}

// ===== 날짜별 읽기용 표 만들기 (시트 동기화) =====
// updateReadableSheet는 항상 저장 락을 놓은 뒤(Users/Records 저장이 이미 끝난 뒤)에 호출되는
// 파생 데이터 갱신이라, 여기서 실패해도 호출한 쪽의 응답은 항상 성공으로 처리함. 다만 일시적인
// 오류(쿼터/네트워크 순단 등)일 수 있으니 몇 번 재시도하고, 그래도 안 되면 실행 로그에 남겨둠
// ===== 사람이 보기 편한 시트 다시 그리기 간격 조절 =====
const READABLE_REFRESH_MIN_MS = 10 * 60 * 1000;
const READABLE_PENDING_PROPERTY = "readablePendingIds"; // {사번: 표시한 시각} - 아직 최신 내용으로 다시 그리지 않은 사번
const READABLE_FLUSH_HANDLER = "flushPendingReadableSheets";

function isReadableRefreshDue(employeeId) {
  const last = Number(CacheService.getScriptCache().get("readableAt:" + employeeId) || 0);
  return Date.now() - last >= READABLE_REFRESH_MIN_MS;
}

function markReadableRefreshed(employeeId) {
  try { CacheService.getScriptCache().put("readableAt:" + employeeId, String(Date.now()), Math.ceil(READABLE_REFRESH_MIN_MS / 1000)); } catch (cacheErr) {}
}

function readReadablePending() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(READABLE_PENDING_PROPERTY) || "{}") || {}; } catch (parseErr) { return {}; }
}

// 스크립트 잠금 안에서 부를 것(여러 저장이 동시에 이 목록을 고쳐 서로 덮어쓰지 않게)
function setReadablePending(employeeId, pending) {
  try {
    const map = readReadablePending();
    if (pending && map[employeeId]) return; // 이미 표시돼 있으면 다시 쓰지 않음(자동저장마다 쓰지 않게)
    if (pending) map[employeeId] = Date.now();
    else if (map[employeeId]) delete map[employeeId];
    else return;
    PropertiesService.getScriptProperties().setProperty(READABLE_PENDING_PROPERTY, JSON.stringify(map));
  } catch (propErr) {
    Logger.log("읽기용 시트 대기 표시 실패: " + propErr);
  }
}

// 대기 중인 읽기용 시트를 처리하는 10분 간격 트리거가 없으면 만듦(6시간에 한 번만 확인). 잠금 안에서 부를 것.
// Apps Script 편집기에서 setupReadableSheetTrigger()를 직접 실행해 둬도 같은 트리거가 만들어짐
function ensureReadableFlushTrigger() {
  const cache = CacheService.getScriptCache();
  if (cache.get("readableTriggerChecked")) return;
  try {
    const exists = ScriptApp.getProjectTriggers().some(function(t) { return t.getHandlerFunction() === READABLE_FLUSH_HANDLER; });
    if (!exists) ScriptApp.newTrigger(READABLE_FLUSH_HANDLER).timeBased().everyMinutes(10).create();
    cache.put("readableTriggerChecked", "1", 6 * 60 * 60);
  } catch (triggerErr) {
    Logger.log("읽기용 시트 트리거 확인 실패: " + triggerErr);
  }
}

function setupReadableSheetTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === READABLE_FLUSH_HANDLER) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger(READABLE_FLUSH_HANDLER).timeBased().everyMinutes(10).create();
}

// 시간 트리거: "다시 그릴 것" 표시가 남은 사번의 읽기용 시트를 지금 서버에 있는 최신 내용으로 그림
function flushPendingReadableSheets() {
  const lock = LockService.getScriptLock();
  let ids = [];
  try {
    lock.waitLock(30000);
    ids = Object.keys(readReadablePending());
    if (ids.length) PropertiesService.getScriptProperties().deleteProperty(READABLE_PENDING_PROPERTY);
  } catch (lockErr) {
    Logger.log("읽기용 시트 일괄 갱신: 잠금 실패, 다음에 다시 시도: " + lockErr);
    return;
  } finally {
    lock.releaseLock();
  }
  if (ids.length === 0) return;

  const usersSheet = getUsersSheet();
  ids.forEach(function(employeeId) {
    try {
      const row = findUserRow(usersSheet, employeeId);
      if (row === -1) return;
      const profile = parseUserJson(usersSheet.getRange(row, 3).getValue());
      profile.records = loadMergedRecords(employeeId, profile);
      applyLargeFieldsToProfile(employeeId, profile);
      markReadableRefreshed(employeeId);
      updateReadableSheetWithRetry(employeeId, profile);
    } catch (flushErr) {
      Logger.log("읽기용 시트 일괄 갱신 실패 (" + employeeId + "): " + flushErr);
    }
  });
}

// 단계별 소요 시간을 앱스 스크립트 "실행" 기록에 남김(속도 문제를 찾을 때 확인용). 사번 등 개인정보는 남기지 않음
function logTiming(label, timing) {
  try {
    const parts = [];
    let prev = timing.start;
    timing.marks.forEach(function(m) { parts.push(m.name + "=" + (m.at - prev) + "ms"); prev = m.at; });
    console.log("[" + label + "] " + parts.join(" ") + " total=" + (prev - timing.start) + "ms");
  } catch (logErr) {}
}

function startTiming() {
  return { start: Date.now(), marks: [] };
}

function markTiming(timing, name) {
  timing.marks.push({ name: name, at: Date.now() });
}

function updateReadableSheetWithRetry(employeeId, data) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      updateReadableSheet(employeeId, data);
      return;
    } catch (readableErr) {
      if (attempt === 3) { Logger.log(readableErr); return; }
      Utilities.sleep(500 * attempt);
    }
  }
}

function updateReadableSheet(employeeId, data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetName = READABLE_SHEET_PREFIX + employeeId;
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  sheet.clear();

  // 보관(아카이브)한 카테고리의 과거 기록도 사람이 보는 시트에서 사라지지 않도록 뒤에 이어 붙임
  const categories = (data.categories || []).concat((data.archivedCategories || []).filter(function(c) { return (data.categories || []).indexOf(c) === -1; }));
  const records = data.records || {};
  const events = data.events || [];

  const dateSet = new Set();
  for (const dateStr in records) {
    const rec = records[dateStr];
    const hasContent = categories.some(c => rec[c] && rec[c].toString().trim() !== '');
    if (hasContent) dateSet.add(dateStr);
  }
  for (const ev of events) {
    dateSet.add(ev.start);
  }

  const dates = Array.from(dateSet).sort();
  if (dates.length === 0) {
    sheet.getRange(1, 1).setValue("아직 기록된 활동이 없습니다.");
    return;
  }

  const weekdayNames = ['일', '월', '화', '수', '목', '금', '토'];
  const header = ['날짜', '요일', ...categories, '예정작업'];
  const rows = [header];

  for (const dateStr of dates) {
    const parts = dateStr.split('-').map(Number);
    const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
    const weekday = weekdayNames[dateObj.getDay()];

    const rec = records[dateStr] || {};
    const rowCategoryValues = categories.map(c => rec[c] || '');

    const dayEvents = events.filter(ev => dateStr >= ev.start && dateStr <= ev.end);
    const planText = dayEvents.map(ev => ev.title).join(', ');

    rows.push([dateStr, weekday, ...rowCategoryValues, planText]);
  }

  sheet.getRange(1, 1, rows.length, header.length).setValues(rows.map(function(r) { return r.map(escapeSheetFormula); }));

  const headerRange = sheet.getRange(1, 1, 1, header.length);
  headerRange.setFontWeight('bold').setBackground('#667eea').setFontColor('white');
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, rows.length, header.length).setWrap(true);
  sheet.setColumnWidth(1, 100);
  sheet.setColumnWidth(2, 50);
  for (let i = 3; i <= header.length; i++) {
    sheet.setColumnWidth(i, 240);
  }
}

// ===== Sheets 메뉴 =====
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("📅 캘린더 데이터")
    .addItem("등록된 사번 목록 보기", "showUserList")
    .addSeparator()
    .addItem("기존(1인용) 데이터를 내 계정으로 이전", "migrateLegacyData")
    .addItem("특정 사번 데이터 초기화", "resetUserData")
    .addToUi();
}

function showUserList() {
  const sheet = getUsersSheet();
  const lastRow = sheet.getLastRow();
  const ui = SpreadsheetApp.getUi();

  if (lastRow < 2) {
    ui.alert("등록된 사번이 아직 없습니다.");
    return;
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  const recordCounts = buildRecordCountsByUser();
  const lines = rows.map(r => {
    const id = String(r[0]).trim();
    const lastSaved = r[3] || '저장 이력 없음';
    let recordCount = recordCounts[id] || 0;
    let nameLabel = '';
    try {
      const parsed = JSON.parse(r[2] || '{}');
      if (parsed.records) recordCount += Object.keys(parsed.records).length; // 마이그레이션 전 레거시분
      if (parsed.name) nameLabel = ' (' + parsed.name + (parsed.department ? ' · ' + parsed.department : '') + ')';
    } catch (e) {}
    return `${id}${nameLabel}  —  기록 ${recordCount}일  —  마지막 저장: ${lastSaved}`;
  });

  ui.alert("등록된 사번 (" + rows.length + "명)", lines.join('\n'), ui.ButtonSet.OK);
}

// 기존 1인용 데이터를 내 계정으로 이전 (비밀번호 해시 동기화 적용)
function migrateLegacyData() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const legacySheet = ss.getSheetByName(LEGACY_DATA_SHEET_NAME);

  if (!legacySheet) {
    ui.alert("이전할 예전 데이터(AppData 시트)가 없습니다.");
    return;
  }

  const legacyJson = legacySheet.getRange(1, 1).getValue() || "{}";
  let legacyData = {};
  try { legacyData = JSON.parse(legacyJson); } catch (e) {}
  const legacyRecords = legacyData.records || {};
  const recordCount = Object.keys(legacyRecords).length;

  // records는 Records 시트로 따로 저장하고, 프로필 셀에는 나머지 필드만 남김
  const legacyProfile = Object.assign({}, legacyData);
  delete legacyProfile.records;
  const profileJson = JSON.stringify(legacyProfile);

  const idResp = ui.prompt("어느 사번으로 이전할까요?", "본인 사번을 입력하세요. (기록 " + recordCount + "일치가 이전됩니다)", ui.ButtonSet.OK_CANCEL);
  if (idResp.getSelectedButton() !== ui.Button.OK) return;
  const employeeId = normalizeEmployeeId(idResp.getResponseText());
  if (!employeeId) { ui.alert("사번이 비어있습니다."); return; }

  const sheet = getUsersSheet();
  let row = findUserRow(sheet, employeeId);

  if (row === -1) {
    const pwResp = ui.prompt("'" + employeeId + "' 계정 비밀번호 설정", "웹에서 로그인할 때 사용할 비밀번호를 입력해주세요.", ui.ButtonSet.OK_CANCEL);
    if (pwResp.getSelectedButton() !== ui.Button.OK) return;
    const rawPw = pwResp.getResponseText().trim();
    if (!rawPw) { ui.alert("비밀번호가 비어있습니다."); return; }

    // 웹 프론트엔드와 100% 동일한 해시 규칙 적용
    const passwordHash = computeSha256(rawPw + ':' + employeeId);

    const newRow = sheet.getLastRow() + 1;
    lockEmployeeIdCellAsText(sheet, newRow, 1);
    sheet.getRange(newRow, 1, 1, 5).setValues([[employeeId, wrapPasswordHash(passwordHash), profileJson, new Date().toLocaleString('ko-KR'), new Date().toLocaleString('ko-KR')]]);
    saveRecordsForUser(employeeId, legacyRecords);
    updateReadableSheet(employeeId, legacyData);
    ui.alert("'" + employeeId + "' 계정으로 데이터 이전 및 비밀번호 설정이 완료되었습니다.\n\n웹 화면에서 해당 사번과 비밀번호로 로그인하세요.");
  } else {
    const confirm = ui.alert("'" + employeeId + "' 계정에 이미 데이터가 있습니다. 예전 데이터로 덮어쓸까요?", ui.ButtonSet.YES_NO);
    if (confirm !== ui.Button.YES) return;
    sheet.getRange(row, 3).setValue(profileJson);
    sheet.getRange(row, 4).setValue(new Date().toLocaleString('ko-KR'));
    saveRecordsForUser(employeeId, legacyRecords);
    updateReadableSheet(employeeId, legacyData);
    ui.alert("'" + employeeId + "' 계정 데이터를 예전 데이터로 덮어썼습니다.");
  }
}

function resetUserData() {
  const ui = SpreadsheetApp.getUi();
  const idResp = ui.prompt("초기화할 사번을 입력하세요", ui.ButtonSet.OK_CANCEL);
  if (idResp.getSelectedButton() !== ui.Button.OK) return;
  const employeeId = normalizeEmployeeId(idResp.getResponseText());

  const sheet = getUsersSheet();
  const row = findUserRow(sheet, employeeId);
  if (row === -1) { ui.alert("해당 사번을 찾을 수 없습니다."); return; }

  const confirm = ui.alert(
    "'" + employeeId + "' 계정의 모든 데이터를 삭제하시겠습니까?",
    "이 작업은 되돌릴 수 없습니다. (계정 자체와 비밀번호는 유지되고, 데이터만 비워집니다)",
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  sheet.getRange(row, 3).setValue("{}");
  sheet.getRange(row, 4).setValue(new Date().toLocaleString('ko-KR'));
  deleteRecordsForUser(employeeId);
  deleteImageFolderForUser(employeeId);

  const readable = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(READABLE_SHEET_PREFIX + employeeId);
  if (readable) readable.clear();

  ui.alert("'" + employeeId + "' 계정 데이터를 초기화했습니다.");
}
