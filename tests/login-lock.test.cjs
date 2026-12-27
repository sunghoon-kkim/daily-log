const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

// 앱스 스크립트 서비스를 흉내 낸 최소 환경. 비밀번호 해시는 'good'만 맞는 것으로 처리함
function fixture(profile, employeeId = '1234567') {
    const cache = new Map();
    const lock = {waitLock() {}, releaseLock() {}};
    const row = [employeeId, 'good', JSON.stringify(profile), '', ''];
    const sheet = {getRange: (r, col, h = 1, w = 1) => ({
        getValue: () => row[col - 1],
        getValues: () => [row.slice(col - 1, col - 1 + w)],
        setValue: v => { row[col - 1] = v; }
    })};
    const c = vm.createContext({
        console,
        PropertiesService: {getScriptProperties: () => ({getProperty: () => null})},
        CacheService: {getScriptCache: () => ({get: k => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k)})},
        LockService: {getScriptLock: () => lock, getDocumentLock: () => lock, getUserLock: () => lock}
    });
    vm.runInContext(fs.readFileSync('Code.gs', 'utf8'), c);
    c.getUsersSheet = () => sheet;
    c.findUserRow = (s, id) => (id === employeeId ? 2 : -1);
    c.passwordHashMatches = (stored, hash) => hash === 'good';
    c.wrapPasswordHash = h => h;
    c.isLegacyPasswordHash = () => false;
    c.jsonResponse = o => o;
    return {c, sheet, row, employeeId};
}
const locked = extra => ({failedLoginCount: 5, lockedAt: new Date().toISOString(), ...extra});

test('login lock does not block an already signed-in session with the right password', () => {
    const {c, sheet, employeeId} = fixture(locked({serverUpdatedAt: 7}));
    assert.equal(c.verifyLoggedInUserRow(sheet, {employeeId, passwordHash: 'good'}).row, 2);
    assert.equal(c.handleGetVersion(employeeId, 'good').status, 'success');
});

test('login lock still blocks login, password change and admin auth', () => {
    const {c, sheet, row, employeeId} = fixture(locked());
    assert.match(c.handleLoginAuthLocked(sheet, employeeId, 'good').response.message, /잠겼습니다/);
    assert.match(c.handleChangePassword({employeeId, oldPasswordHash: 'good', newPasswordHash: 'new'}).message, /잠겼습니다/);
    assert.equal(row[1], 'good');
    const admin = {employeeId: '9999999', passwordHash: 'good'};
    assert.equal(fixture(locked(), '9999999').c.verifyAdmin(admin), false);
    assert.equal(fixture({}, '9999999').c.verifyAdmin(admin), true);
});

test('wrong passwords outside login are still limited, and other denials still apply', () => {
    const {c, sheet, employeeId} = fixture(locked());
    for (let i = 0; i < 10; i++) assert.ok(c.verifyLoggedInUserRow(sheet, {employeeId, passwordHash: 'bad'}).error);
    assert.match(c.verifyLoggedInUserRow(sheet, {employeeId, passwordHash: 'good'}).error.message, /차단/);
    for (const p of [{pending: true}, {disabled: true}, {mustChangePassword: true}, {deletedAt: new Date().toISOString()}]) {
        const f = fixture(p);
        f.c.Utilities = {formatDate: () => ''};
        assert.ok(f.c.verifyLoggedInUserRow(f.sheet, {employeeId, passwordHash: 'good'}).error);
    }
});
