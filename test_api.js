const http = require('http');
const jwt = require('jsonwebtoken');
const db = require('better-sqlite3')('data/bot.sqlite');
const secret = process.env.JWT_SECRET || 'default-secret';
console.log('JWT_SECRET:', secret ? 'SET (' + secret.substring(0, 10) + '...)' : 'NOT SET');

let testUserId;
const testUser = db.prepare('SELECT id FROM app_users WHERE phone = :phone').get({ phone: '01000000000' });
if (testUser) {
    testUserId = testUser.id;
    console.log('Using existing user ID:', testUserId);
    runTests().catch(e => console.error('Error:', e));
} else {
    const { hashPassword } = require('./src/database/sqliteClient');
    (async () => {
        const hashed = await hashPassword('TestUser123!');
        const r = db.prepare('INSERT INTO app_users(name, phone, password, is_admin) VALUES (?, ?, ?, ?)').run('E2E Test', '01000000000', hashed, 0);
        testUserId = r.lastInsertRowid;
        console.log('Created user ID:', testUserId);
        await runTests();
    })();
}

const token = jwt.sign({ userId: testUserId }, secret, { expiresIn: '30d' });
console.log('Token:', token);

async function runTests() {
    console.log('\n=== TEST 1: Login ===');
    const login = await apiRequest('POST', '/api/auth/login', { phone: '01000000000', password: 'TestUser123!' });
    console.log('Status:', login.statusCode, '| Body:', JSON.stringify(login.body));
    if (!login.body.token) { console.log('LOGIN FAILED, aborting'); return; }
    const token = login.body.token;

    console.log('\n=== TEST 2: Get /me ===');
    const me = await apiRequest('GET', '/api/auth/me', null, token);
    console.log('Status:', me.statusCode, '| Body:', JSON.stringify(me.body));

    console.log('\n=== TEST 3: Status no token ===');
    const noToken = await apiRequest('GET', '/api/sessions/status', null, null);
    console.log('Status:', noToken.statusCode, '| Body:', JSON.stringify(noToken.body));

    console.log('\n=== TEST 4: Status with token ===');
    const status = await apiRequest('GET', '/api/sessions/status', null, token);
    console.log('Status:', status.statusCode, '| Body:', JSON.stringify(status.body));

    console.log('\n=== TEST 5: Start session ===');
    const start = await apiRequest('POST', '/api/sessions/start', {}, token);
    console.log('Status:', start.statusCode, '| Body:', JSON.stringify(start.body));
    await new Promise(r => setTimeout(r, 2000));

    console.log('\n=== TEST 6: Get QR ===');
    const qr = await apiRequest('GET', '/api/sessions/qr', null, token);
    console.log('Status:', qr.statusCode);
    console.log('Has QR:', !!qr.body.qr, 'QR len:', qr.body.qr ? qr.body.qr.length : 0);
    console.log('QR status:', qr.body.status, 'Session:', qr.body.session?.status);
    if (qr.body.qr) console.log('QR preview:', qr.body.qr.substring(0, 80));

    console.log('\n=== TEST 7: Pairing code ===');
    const pairing = await apiRequest('POST', '/api/sessions/pairing-code', { phone: '201000000000' }, token);
    console.log('Status:', pairing.statusCode, '| Body:', JSON.stringify(pairing.body));

    console.log('\n=== TEST 8: Invalid phone ===');
    const badPhone = await apiRequest('POST', '/api/sessions/pairing-code', { phone: 'abc' }, token);
    console.log('Status:', badPhone.statusCode, '| Body:', JSON.stringify(badPhone.body));

    console.log('\n=== TEST 9: Stop ===');
    const stop = await apiRequest('POST', '/api/sessions/stop', {}, token);
    console.log('Status:', stop.statusCode, '| Body:', JSON.stringify(stop.body));

    console.log('\n=== TEST 10: Restart ===');
    const restart = await apiRequest('POST', '/api/sessions/restart', {}, token);
    console.log('Status:', restart.statusCode, '| Body:', JSON.stringify(restart.body));
    await new Promise(r => setTimeout(r, 2000));

    console.log('\n=== TEST 11: QR after restart ===');
    const qr2 = await apiRequest('GET', '/api/sessions/qr', null, token);
    console.log('Status:', qr2.statusCode, 'Has QR:', !!qr2.body.qr, 'QR len:', qr2.body.qr ? qr2.body.qr.length : 0, 'Status:', qr2.body.status);
    if (qr2.body.qr) console.log('QR preview:', qr2.body.qr.substring(0, 80));

    console.log('\n=== TEST 12: Logout ===');
    const logout = await apiRequest('POST', '/api/sessions/logout', {}, token);
    console.log('Status:', logout.statusCode, '| Body:', JSON.stringify(logout.body));

    console.log('\n=== TEST 13: Status after logout ===');
    const status3 = await apiRequest('GET', '/api/sessions/status', null, token);
    console.log('Status:', status3.statusCode, '| Body:', JSON.stringify(status3.body));

    console.log('\n=== TEST 14: Duplicate start ===');
    const s1 = await apiRequest('POST', '/api/sessions/start', {}, token);
    console.log('Start1:', s1.statusCode, JSON.stringify(s1.body));
    await new Promise(r => setTimeout(r, 500));
    const s2 = await apiRequest('POST', '/api/sessions/start', {}, token);
    console.log('Start2:', s2.statusCode, JSON.stringify(s2.body));

    console.log('\n=== TEST 15: Expired JWT ===');
    const expiredToken = jwt.sign({ userId: testUserId }, secret, { expiresIn: '-1s' });
    const expired = await apiRequest('GET', '/api/sessions/status', null, expiredToken);
    console.log('Status:', expired.statusCode, '| Body:', JSON.stringify(expired.body));

    console.log('\n=== TEST 16: Invalid JWT ===');
    const invalid = await apiRequest('GET', '/api/sessions/status', null, 'bad-token');
    console.log('Status:', invalid.statusCode, '| Body:', JSON.stringify(invalid.body));

    console.log('\n=== TEST 17: Multi-tenant ===');
    const { hashPassword: hp } = require('./src/database/sqliteClient');
    const hashed2 = await hp('TestUser123!');
    const r2 = db.prepare('INSERT INTO app_users(name,phone,password,is_admin)VALUES(?,?,?,?)').run('User B', '01000000001', hashed2, 0);
    const tokenB = jwt.sign({ userId: r2.lastInsertRowid }, secret, { expiresIn: '30d' });
    const stA = await apiRequest('GET', '/api/sessions/status', null, token);
    const stB = await apiRequest('GET', '/api/sessions/status', null, tokenB);
    console.log('A status:', stA.body?.session?.status, 'B status:', stB.body?.session?.status);
    const iso = stA.body?.session?.userId !== stB.body?.session?.userId;
    console.log('Isolation:', iso ? 'OK' : 'FAIL');
    const pairB = await apiRequest('POST', '/api/sessions/pairing-code', { phone: '201000000000' }, token);
    console.log('A accessing B pairing:', pairB.statusCode, JSON.stringify(pairB.body));
    db.prepare('DELETE FROM app_users WHERE phone=?').run('01000000001');

    console.log('\n=== ALL TESTS DONE ===');
    try { await apiRequest('POST', '/api/sessions/stop', {}, token); } catch (e) { }
    db.close();
}

function apiRequest(method, path, body, authToken) {
    return new Promise((resolve, reject) => {
        const postData = body ? JSON.stringify(body) : '';
        const headers = { 'Content-Type': 'application/json', Host: 'localhost:3001' };
        if (authToken) headers['Authorization'] = 'Bearer ' + authToken;
        if (postData) headers['Content-Length'] = Buffer.byteLength(postData);
        const req = http.request({ hostname: 'localhost', port: 3001, method, path, headers }, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try { resolve({ statusCode: res.statusCode, body: JSON.parse(data) }); }
                catch (e) { resolve({ statusCode: res.statusCode, body: data }); }
            });
        });
        req.on('error', reject);
        if (postData) req.write(postData);
        req.end();
    });
}
