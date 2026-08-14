const db = require('better-sqlite3')('data/bot.sqlite');
const u = db.prepare('SELECT id,name,phone,password,is_admin FROM app_users WHERE phone = :phone').get({ phone: '01011111111' });
console.log(u ? JSON.stringify(u) : 'not found');
const all = db.prepare('SELECT id,name,phone,is_admin FROM app_users LIMIT 5').all();
all.forEach(function(r) { console.log(JSON.stringify(r)); });
