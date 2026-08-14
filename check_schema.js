const db = require('better-sqlite3')('data/bot.sqlite');
const cols = db.prepare('PRAGMA table_info(app_users)').all();
cols.forEach(function(c) { console.log(c.name, c.type); });
