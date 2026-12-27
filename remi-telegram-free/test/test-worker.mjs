// בדיקת הבוט מקצה לקצה עם KV מדומה וטלגרם מדומה — מריצים: node test/test-worker.mjs
import worker, { parseICS, parseWhen, parseCommand, aiFixTranscript } from '../worker.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${detail}`); }
}

// KV מדומה
const kv = new Map();
const env = {
  BOT_TOKEN: 'TEST_TOKEN',
  BOT_PAUSED: '0',
  SECRET: 's3cret',
  DATA: {
    get: async k => kv.get(k) ?? null,
    put: async (k, v) => { kv.set(k, v); },
  },
};

// טלגרם מדומה — תופס את כל ההודעות שהבוט שולח
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('api.telegram.org')) {
    if (/\/(sendMessage|sendPhoto|sendDocument)$/.test(u) && opts?.body) sent.push(JSON.parse(opts.body));
    return new Response('{"ok":true}', { status: 200 });
  }
  return realFetch(url, opts);
};

// שעון קיר ישראלי, כמו שהבוט מחשב — תזכורות חוזרות נבחנות מולו
const ilMs = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' })).getTime();

async function send(text, chatId = 111) {
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text, chat: { id: chatId } } }),
  });
  await worker.fetch(req, env);
  return sent[sent.length - 1];
}

console.log('זרימת שיחה:');
{
  const r = await send('/start');
  check('/start הופך לבעלים ומחזיר עזרה', r.chat_id === 111 && r.text.includes('רמי'));
}
{
  const r = await send('שלום', 999);
  check('משתמש זר נדחה', r.chat_id === 999 && r.text.includes('פרטי'));
}
{
  const r = await send('תזכיר לי בעוד דקה לבדוק תנור');
  check('קביעת תזכורת', r.text.includes('אזכיר לך'), r.text);
}
{
  const r = await send('משימה: לשלם ארנונה');
  check('הוספת משימה', r.text.includes('הוספתי'));
}
{
  const r = await send('סיימתי 1');
  check('סימון ביצוע', r.text.includes('✅'), r.text);
}
{
  const r = await send('קבע פגישה עם דני מחר ב-14:00');
  check('קביעת אירוע', r.text.includes('קבעתי'));
}
{
  const r = await send('מה יש לי מחר');
  check('סדר יום מחר כולל הפגישה', r.text.includes('דני'), r.text);
}

console.log('פיצ\'רים חדשים:');
{
  const r = await send('קניות: חלב, לחם, ביצים');
  check('רשימת קניות — 3 פריטים בבת אחת', r.text.includes('3 פריטים') && r.text.includes('ביצים'), r.text);
}
{
  const r = await send('קניתי 2');
  check('קניתי מוריד פריט', r.text.includes('לחם') && r.text.includes('נשארו 2'), r.text);
}
{
  const r = await send('זכור: רעיון למתנה לאמא — צמח');
  check('שמירת זיכרון', r.text.includes('שמרתי בזיכרון'), r.text);
}
{
  const r = await send('חפש מתנה');
  check('חיפוש מוצא זיכרון', r.text.includes('צמח'), r.text);
}
{
  const r = await send('זיכרונות');
  check('רשימת זיכרונות', r.text.includes('רעיון למתנה'), r.text);
}
{
  const r = await send('תזכיר לי כל יום ראשון ב-18:00 להוציא זבל');
  check('תזכורת שבועית', r.text.includes('כל יום ראשון'), r.text);
  const S = JSON.parse(kv.get('store'));
  const weekly = S.reminders.find(x => x.recurringWeekly === 0);
  check('  נשמרה עם היום הנכון', !!weekly && new Date(weekly.at).getDay() === 0);
}
{
  const r = await send('מחר ב-16:00 תור לרופא שיניים');
  check('נתב כוונות: טקסט חופשי עם זמן → תזכורת', r.text.includes('הבנתי לבד') && r.text.includes('תור לרופא'), r.text);
}
{
  const r = await send('סיכום שבוע');
  check('סיכום שבוע', r.text.includes('📊') && r.text.includes('משימות הושלמו'), r.text);
}

console.log('קרון (תזכורת שהגיע זמנה + דחייה):');
{
  const S = JSON.parse(kv.get('store'));
  const oneTime = S.reminders.find(x => x.text.includes('תנור'));
  oneTime.at = Date.now() - 60000;
  kv.set('store', JSON.stringify(S));

  const before = sent.length;
  await worker.scheduled({}, env);
  const fired = sent.slice(before);
  check('הקרון שלח את התזכורת', fired.some(m => m.text.includes('⏰ תזכורת: לבדוק תנור')), JSON.stringify(fired));

  const C = JSON.parse(kv.get('cron'));
  check('השליחה נרשמה במפתח הקרון הנפרד', Object.keys(C.fired).length >= 1);
  check('נרשמה בסטטיסטיקה', (C.stats.fired || []).length >= 1);

  // הרצה חוזרת של הקרון — לא שולחת שוב
  const before2 = sent.length;
  await worker.scheduled({}, env);
  check('אין שליחה כפולה בהרצת קרון נוספת', !sent.slice(before2).some(m => m.text.includes('תנור')));

  // הודעה כלשהי מהמשתמש מנקה את התזכורת שנשלחה מה-store
  await send('משימות');
  const S2 = JSON.parse(kv.get('store'));
  check('תזכורת חד-פעמית נוקתה אחרי שנשלחה', !S2.reminders.some(x => x.text.includes('תנור')));
}
{
  const r = await send('דחה 15');
  check('דחיית התזכורת האחרונה', r.text.includes('15 דקות') && r.text.includes('תנור'), r.text);
}
{
  await send('תזכיר לי כל יום ב-6 לקחת כדור');
  const S = JSON.parse(kv.get('store'));
  const daily = S.reminders.find(x => x.recurringDaily);
  daily.at = ilMs() - 60000;
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.scheduled({}, env);
  check('תזכורת יומית נשלחה', sent.slice(before).some(m => m.text.includes('כדור')));
  // נשארת ב-store (חוזרת), ולא נשלחת שוב באותו יום
  const S2 = JSON.parse(kv.get('store'));
  check('תזכורת יומית נשארת קיימת', !!S2.reminders.find(x => x.recurringDaily));
  const before2 = sent.length;
  await worker.scheduled({}, env);
  check('יומית לא נשלחת פעמיים באותו יום', !sent.slice(before2).some(m => m.text.includes('⏰') && m.text.includes('כדור')));
}

console.log('יומן גוגל (ICS):');
{
  const now = new Date(2026, 6, 25, 7, 0); // שבת 25/7/2026
  const from = new Date(2026, 6, 25).getTime(), to = from + 86400000;
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:one@test',
    'DTSTART;TZID=Asia/Jerusalem:20260725T103000',
    'SUMMARY:פגישה עם רואה חשבון',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:two@test',
    'DTSTART;TZID=Asia/Jerusalem:20260720T090000',
    'RRULE:FREQ=WEEKLY;BYDAY=SA',
    'SUMMARY:חוג שחייה',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:three@test',
    'DTSTART;VALUE=DATE:20260725',
    'SUMMARY:יום הולדת לסבתא',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:four@test',
    'DTSTART;TZID=Asia/Jerusalem:20260726T120000',
    'SUMMARY:לא היום — מחר',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const events = parseICS(ics, from, to);
  check('אירוע רגיל נמצא', events.some(e => e.text.includes('רואה חשבון') && new Date(e.at).getHours() === 10));
  check('אירוע שבועי (RRULE) הורחב לשבת', events.some(e => e.text.includes('שחייה')));
  check('אירוע יום-שלם נמצא', events.some(e => e.text.includes('סבתא') && e.allDay));
  check('אירוע של מחר לא מופיע היום', !events.some(e => e.text.includes('לא היום')));
}
{
  // אירוע UTC מומר לשעון ישראל
  const from = new Date(2026, 0, 15).getTime(), to = from + 86400000; // חורף: UTC+2
  const ics = 'BEGIN:VEVENT\r\nUID:u@t\r\nDTSTART:20260115T100000Z\r\nSUMMARY:שיחת זום\r\nEND:VEVENT';
  const events = parseICS(ics, from, to);
  check('שעת UTC מומרת לישראל (10Z→12:00)', events.length === 1 && new Date(events[0].at).getHours() === 12, JSON.stringify(events));
}

console.log('פיצ\'רים חדשים 2:');
{
  const r = await send('קוראים לי מאיר');
  check('פרופיל — שם', r.text.includes('נעים מאוד, מאיר'), r.text);
}
{
  const r = await send('מה התאריך העברי?');
  check('תאריך עברי', r.text.includes('ובעברי'), r.text);
}
{
  const r = await send('משקל 82.5');
  check('רישום משקל', r.text.includes('82.5'), r.text);
}
{
  await send('משקל 81.8');
  const r = await send('משקל');
  check('מעקב משקל עם מגמה', r.text.includes('81.8') && r.text.includes('82.5'), r.text);
}
{
  const r = await send('קבע לי ביומן פגישה עם עירית נתיבות מחר ב-8 בבוקר');
  check('קבע לי ביומן — הכותרת נקייה', r.text.includes('קבעתי') && !r.text.includes('"לי ') && !r.text.includes('ביומן פגישה'), r.text);
}
{
  const r = await send('תקבע לי פגישה עם דני מחרתיים ב-10');
  check('תקבע (עם ת) עובד', r.text.includes('קבעתי'), r.text);
}
{
  // מסמכים: שמירה דרך תמונה עם כיתוב ואז שליפה
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { chat: { id: 111 }, photo: [{ file_id: 'small' }, { file_id: 'BIG_FILE_ID' }], caption: 'שמור: תז של יוסי' } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  check('שמירת מסמך מתמונה', r.text.includes('שמרתי') && r.text.includes('תז של יוסי'), r.text);
}
{
  const before = sent.length;
  await send('איפה התז של יוסי');
  const r = sent[sent.length - 1];
  check('שליפת מסמך לפי שם', r.photo === 'BIG_FILE_ID' && r.caption.includes('תז של יוסי'), JSON.stringify(r));
}
{
  const r = await send('מסמכים');
  check('רשימת מסמכים', r.text.includes('תז של יוסי'), r.text);
}
{
  // ניסוח עם AI מדומה
  env.AI = { run: async (model, input) => ({ response: 'שלום יוסי, בהמשך לשיחתנו...', text: 'תמלול' }) };
  const r = await send('נסח לי הודעה לעובד על סיום העסקה');
  check('ניסוח עם AI', r.text.includes('שלום יוסי'), r.text);
}
{
  const r = await send('חפש תנור');
  check('חיפוש בהיסטוריית התכתבות', r.text.includes('💬') || r.text.includes('תנור'), r.text);
}
{
  const r = await send('סיכום היום');
  check('סיכום יומי', r.text.includes('סיכום היום') || r.text.includes('עוד לא'), r.text);
}
{
  const r = await send('סיכום 30 ימים');
  check('ציר זמן לתקופה', r.text.includes('30 הימים'), r.text);
}

console.log('חוכמת כוונות:');
{
  const msg = 'קוראים לי מאיר כהן תז 037775483\nתאריך לידה 1.8.83\nאני אהיה בן 43 ב 1.8.26\nאבא ל3\nאדר בן 12\nאגם בת 10\nאור בן שנה וחצי\nבת זוגתי דיאנה.\nתשמור את הפרטים שלי';
  const r = await send(msg);
  check('פרטים אישיים רב-שורתיים → פרופיל (לא תזכורת!)', r.text.includes('נעים להכיר') && !r.text.includes('אזכיר'), r.text);
  check('  השם חולץ נקי', r.text.includes('מאיר'), r.text);
}
{
  const r = await send('מי אני');
  check('מי אני מציג את הפרטים', r.text.includes('דיאנה') && r.text.includes('מאיר כהן'), r.text);
}
{
  const r = await send('סתם מחשבה ארוכה שעוברת לי בראש על החיים ועל מה שהיה היום בעבודה עם הלקוחות');
  check('טקסט ארוך בלי פקודה → נשמר בזיכרון', r.text.includes('שמרתי את זה בזיכרון'), r.text);
}
{
  const r = await send('שורה ראשונה\nשורה שנייה עם תאריך 1.8.26');
  check('רב-שורתי עם תאריך → זיכרון ולא תזכורת', r.text.includes('בזיכרון') && !r.text.includes('אזכיר'), r.text);
}

console.log('מוח AI (הבנת שפה חופשית):');
{
  // מוק AI שמחזיר JSON כמו מודל אמיתי
  env.AI = { run: async (model, input) => {
    const p = input.prompt || '';
    if (p.includes('החזר אך ורק JSON')) {
      const msg = (p.match(/ההודעה החדשה שלו: "([^"]*)"/) || [])[1] || '';
      if (/קפריסי/.test(msg)) return { response: '{"action":"event","title":"טיסה לקפריסין (30/7–1/8)","datetime":"2026-07-30 12:00","recurring":"none","reply":"בשמחה מאיר! רשמתי לך את הטיסה, שתהיה חופשה נהדרת 🙏"}' };
      if (msg.includes('מה שלומך')) return { response: '{"action":"answer","reply":"הכול מצוין מאיר, תודה ששאלת! איך אפשר לעזור לך היום? 🙂"}' };
      return { response: 'לא JSON' };
    }
    return { response: 'שלום יוסי, בהמשך לשיחתנו...', text: 'תמלול' };
  }};
  const r = await send('תקבע לי ביומן בין ה-30 לשביעי לראשון לשמיני טיסה לקפריסין');
  check('בקשה מסובכת → AI קובע אירוע', r.text.includes('קפריסין') && r.text.includes('קבעתי'), r.text);
  const S = JSON.parse(kv.get('store'));
  check('  האירוע באמת נשמר', S.events.some(e => e.text.includes('קפריסין')));
}
{
  const r = await send('מה שלומך חבר');
  check('שיחה חופשית → תשובה אנושית בשם', r.text.includes('תודה ששאלת'), r.text);
}
{
  const r = await send('בלה בלה סתם קצר');
  check('כשה-AI לא מחזיר JSON — נופל בחן לתשובת ברירת מחדל', r.text.includes('עזרה'), r.text);
}

console.log('תזכורות חכמות (עונות במקום להדהד):');
{
  await send('תזכיר לי כל יום ב-7 מה התאריך העברי');
  const S = JSON.parse(kv.get('store'));
  const r = S.reminders.find(x => x.text.includes('תאריך'));
  check('נוצרה תזכורת יומית לתאריך', !!r && r.recurringDaily);
  r.at = ilMs() - 60000;
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.scheduled({}, env);
  const fired = sent.slice(before);
  check('בזמן הצלצול — עונה עם התאריך העברי עצמו', fired.some(m => m.text.includes('ובעברי') && m.text.includes('התשפ')), JSON.stringify(fired.map(f=>f.text)));
}
{
  // תזכורת-שאלה כללית — עוברת ל-AI לתשובה
  const oldRun = env.AI.run;
  env.AI.run = async (model, input) => {
    if ((input.prompt || '').includes('ענה בקצרה')) return { response: 'נשארו 51 ימים לראש השנה 🎉' };
    return oldRun(model, input);
  };
  await send('תזכיר לי בעוד דקה כמה ימים נשארו עד ראש השנה');
  const S = JSON.parse(kv.get('store'));
  const r = S.reminders.find(x => x.text.includes('ראש השנה'));
  check('נוצרה תזכורת-שאלה', !!r, JSON.stringify(S.reminders.map(x=>x.text)));
  if (r) {
    r.at = ilMs() - 60000;
    kv.set('store', JSON.stringify(S));
    const before = sent.length;
    await worker.scheduled({}, env);
    const fired = sent.slice(before);
    check('בזמן הצלצול — ה-AI עונה על השאלה', fired.some(m => m.text.includes('51 ימים')), JSON.stringify(fired.map(f=>f.text)));
  }
  env.AI.run = oldRun;
}

{
  const r = await send('כבר לי פגישה ביומן בין ה-30 ליולי עד הראשון לאוגוסט, טיסה לקפריסים');
  check('משפט משובש עם "ביומן" → AI קובע אירוע (לא שאלת יומן)', r.text.includes('קבעתי') && r.text.includes('קפריסי'), r.text);
}

console.log('מוח Claude API (אם חובר):');
{
  // מוק ל-api.anthropic.com
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('api.anthropic.com')) {
      const req = JSON.parse(opts.body);
      const userMsg = typeof req.messages[0].content === 'string' ? req.messages[0].content : '(image)';
      let text = 'תשובה חופשית מקלוד';
      if (userMsg.includes('החזר אך ורק JSON')) {
        text = '{"action":"answer","reply":"בטח מאיר, הטיסה שלך לקפריסין יוצאת ב-30/7 🙂"}';
      }
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const r = await send('מתי הטיסה שלי לקפריסין בעצם?');
  check('קלוד עונה כשהמפתח מחובר', r.text.includes('בטח מאיר'), r.text);
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('העברה ומחיקה של פגישות (דרך המוח):');
{
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('bridge.example')) { bridgeCalls.push(JSON.parse(opts.body)); return new Response('ok:deleted=1', { status: 200 }); }
    if (u.includes('api.anthropic.com')) {
      const req = JSON.parse(opts.body);
      const p = typeof req.messages[0].content === 'string' ? req.messages[0].content : '';
      const msg = (p.match(/ההודעה החדשה שלו: "([^"]*)"/) || [])[1] || '';
      const S = JSON.parse(kv.get('store'));
      const dani = S.events.find(e => e.text.includes('יוסי הבדיקה'));
      let text = 'לא JSON';
      // תאריך עתידי דינמי — תאריך קבוע נרקב ברגע שהוא עובר (ניקוי אירועים ישנים מוחק אותו)
      const fut = new Date(Date.now() + 10 * 86400000);
      const futStr = `${fut.getFullYear()}-${String(fut.getMonth() + 1).padStart(2, '0')}-${String(fut.getDate()).padStart(2, '0')} 15:00`;
      if (msg.includes('תעביר') && dani) text = JSON.stringify({ action: 'event_move', event_id: dani.id, datetime: futStr, reply: '' });
      else if (msg.includes('בטל את הפגישה') && dani) text = JSON.stringify({ action: 'event_delete', event_id: dani.id, reply: '' });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';
  await send('קבע פגישה עם יוסי הבדיקה ביום שלישי ב-11:00');
  env.ANTHROPIC_API_KEY = 'sk-test';
  bridgeCalls.length = 0;

  const r1 = await send('תעביר את הפגישה עם יוסי הבדיקה ליום חמישי ב-15:00');
  check('העברת פגישה — תשובה נכונה', r1.text.includes('הזזתי') && r1.text.includes('יוסי הבדיקה'), r1.text);
  check('  הגשר קיבל מחיקה של הישנה + יצירה של החדשה',
    bridgeCalls.some(b => b.action === 'delete') && bridgeCalls.some(b => !b.action), JSON.stringify(bridgeCalls));
  const Sa = JSON.parse(kv.get('store'));
  check('  יש רק פגישה אחת כזו (לא כפולה)', Sa.events.filter(e => e.text.includes('יוסי הבדיקה')).length === 1);

  bridgeCalls.length = 0;
  const r2 = await send('בטל את הפגישה עם יוסי הבדיקה');
  check('ביטול פגישה — נמחקה מקומית', r2.text.includes('ביטלתי'), r2.text);
  const Sb = JSON.parse(kv.get('store'));
  check('  נעלמה מהרשימה', !Sb.events.some(e => e.text.includes('יוסי הבדיקה')));
  check('  הגשר קיבל בקשת מחיקה', bridgeCalls.some(b => b.action === 'delete'));

  delete env.ANTHROPIC_API_KEY;
  delete env.CALENDAR_WEBHOOK;
  globalThis.fetch = prevFetch;
}

console.log('setup:');
{
  const req = new Request(`https://remi.example.workers.dev/setup?secret=s3cret`);
  const res = await worker.fetch(req, env);
  const body = await res.text();
  check('חיבור webhook מחזיר הנחיה ל-/start', body.includes('/start'));
}
{
  const req = new Request(`https://remi.example.workers.dev/setup?secret=wrong`);
  const res = await worker.fetch(req, env);
  check('סוד שגוי נחסם', res.status === 403);
}

console.log('דיוק תאריכים (ל׳/ב׳ צמודות — הבאג של "הכול נופל על מחר"):');
{
  // שבת 25/7/2026 בצהריים — כמו ביום שהבאג דווח
  const now = new Date(2026, 6, 25, 12, 0, 0);
  const d = (c) => c.at instanceof Date ? c.at : new Date(c.at);

  let c = parseCommand('קבע לי פגישה למחר עם עירית נתיבות ב8 בבוקר', now);
  check('"למחר... ב8 בבוקר" → מחר 8:00', c.cmd === 'event_add' && d(c).getDate() === 26 && d(c).getHours() === 8, JSON.stringify(c));
  check('  הכותרת נקייה ממילות זמן', c.text.includes('עירית נתיבות') && !c.text.includes('מחר') && !/\b8\b/.test(c.text), c.text);

  c = parseCommand('קבע פגישה ל1/8 ל9 יום הולדת שלי', now);
  check('"ל1/8 ל9" → 1/8 בשעה 9:00', c.cmd === 'event_add' && d(c).getDate() === 1 && d(c).getMonth() === 7 && d(c).getHours() === 9, JSON.stringify(c));
  check('  הכותרת: רק תוכן הפגישה', c.text.includes('יום הולדת') && !c.text.includes('1/8'), c.text);

  c = parseCommand('קבע פגישה ליום שני הקרוב עם דיאנה ל9', now);
  check('"ליום שני הקרוב ל9" → יום שני 27/7 9:00', c.cmd === 'event_add' && d(c).getDate() === 27 && d(c).getDay() === 1 && d(c).getHours() === 9, JSON.stringify(c));
  check('  הכותרת בלי "ליום שני"', c.text.includes('דיאנה') && !c.text.includes('שני'), c.text);

  c = parseCommand('קבע פגישה ליום רביעי הבא עם דני ב14:00', now);
  check('"ליום רביעי הבא ב14:00" → יום רביעי 29/7 14:00', c.cmd === 'event_add' && d(c).getDate() === 29 && d(c).getDay() === 3 && d(c).getHours() === 14, JSON.stringify(c));
  check('  הכותרת בלי "רביעי"', c.text.includes('דני') && !c.text.includes('רביעי'), c.text);
}

console.log('משימות: הפרדה מהיומן, כפתורי בוצעה/ביטול, ותזכורת משימות יומית:');
{
  // הוספת משימה — מגיעה עם כפתורי בחירה
  let r = await send('משימה: לסגור לעינב ביטוחים לרכב');
  const btns = r.reply_markup?.inline_keyboard || [];
  check('הוספת משימה מציעה כפתורי ✅/❌', btns.flat().some(b => b.text.includes('✅')) && btns.flat().some(b => b.text.includes('❌')), JSON.stringify(r.reply_markup));

  // "שלח לי משימות" → רשימת משימות, לא חיפוש מסמכים
  r = await send('שלח לי את המשימות שלי');
  check('"שלח לי משימות" מחזיר משימות ולא חיפוש', !r.text.includes('מצאתי על'), r.text);

  // שאלה חופשית על משימות → רשימת משימות, לא פגישות מהיומן
  r = await send('איזה משימות פתוחות יש לי');
  check('שאלת משימות מחזירה משימות ולא יומן', r.text.includes('לסגור לעינב') && !r.text.includes('📅'), r.text);
  check('  לכל משימה פתוחה יש כפתורים', (r.reply_markup?.inline_keyboard || []).flat().some(b => /^t:done:\d+$/.test(b.callback_data)), JSON.stringify(r.reply_markup));

  // לחיצה על "✅ בוצעה" דרך callback_query
  let S = JSON.parse(kv.get('store'));
  const task = S.tasks.find(t => t.text.includes('לעינב'));
  const cb = async (data) => {
    const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query: { id: 'cb1', data, message: { message_id: 5, chat: { id: 111 } } } }),
    });
    await worker.fetch(req, env);
  };
  await cb(`t:done:${task.id}`);
  S = JSON.parse(kv.get('store'));
  check('כפתור "בוצעה" מסמן את המשימה', S.tasks.find(t => t.id === task.id)?.done === true);

  // "↩️ לא בוצעה" מחזיר אותה לפתוחות
  await cb(`t:undo:${task.id}`);
  S = JSON.parse(kv.get('store'));
  check('כפתור "לא בוצעה" מחזיר לפתוחות', S.tasks.find(t => t.id === task.id)?.done === false);

  // "❌ בטל" מוחק את המשימה
  await cb(`t:del:${task.id}`);
  S = JSON.parse(kv.get('store'));
  check('כפתור "בטל" מוחק את המשימה', !S.tasks.some(t => t.id === task.id));
}
{
  // תזכורת משימות יומית
  await send('משימה: להתקשר לרואה החשבון');
  let r = await send('תזכורת משימות כל בוקר ב-7');
  check('נקבעה תזכורת משימות יומית ב-7:00', r.text.includes('07:00') && r.text.includes('משימות'), r.text);
  let S = JSON.parse(kv.get('store'));
  const digest = S.reminders.find(x => x.tasksDigest);
  check('  נשמרה כתזכורת יומית מיוחדת', !!digest && digest.recurringDaily === true);

  // בזמן הצלצול — נשלחת רשימת המשימות הפתוחות עם כפתורים
  digest.at = ilMs() - 60000;
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.scheduled({}, env);
  const digestMsgs = sent.slice(before);
  const header = digestMsgs.find(m => m.text.includes('המשימות הפתוחות'));
  const card = digestMsgs.find(m => m.text.includes('רואה החשבון'));
  check('הקרון שלח את המשימות הפתוחות', !!header && !!card, JSON.stringify(digestMsgs));
  check('  עם כפתורי סימון', !!card && (card.reply_markup?.inline_keyboard || []).flat().some(b => b.text.includes('✅')));

  // ביטול התזכורת
  r = await send('בטל תזכורת משימות');
  S = JSON.parse(kv.get('store'));
  check('ביטול תזכורת המשימות', r.text.includes('ביטלתי') && !S.reminders.some(x => x.tasksDigest), r.text);
}

console.log('ביטול פגישה שקיימת רק ביומן גוגל (לא נקבעה דרך הבוט):');
{
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  const d = new Date(Date.now() + 86400000); // מחר
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}T110000`;
  const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:g1@t\r\nDTSTART;TZID=Asia/Jerusalem:${stamp}\r\nSUMMARY:רופא שיניים דוקטור לוי\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('ics.example')) return new Response(ics, { status: 200 });
    if (u.includes('bridge.example')) { bridgeCalls.push(JSON.parse(opts.body)); return new Response('ok:deleted=1', { status: 200 }); }
    if (u.includes('api.anthropic.com')) {
      const p = JSON.parse(opts.body).messages[0].content;
      const msg = (p.match(/ההודעה החדשה שלו: "([^"]*)"/) || [])[1] || '';
      const hasGcal = p.includes('רופא שיניים דוקטור לוי');
      const text = msg.includes('בטל') && hasGcal
        ? JSON.stringify({ action: 'event_delete', event_id: 0, title: 'רופא שיניים דוקטור לוי', reply: '' })
        : JSON.stringify({ action: 'answer', reply: 'לא הבנתי' });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.CALENDAR_ICS = 'https://ics.example/secret.ics';
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';
  env.ANTHROPIC_API_KEY = 'sk-test';

  const r = await send('בטל את הפגישה אצל רופא השיניים');
  check('המוח רואה את פגישות היומן ומבטל', r.text.includes('ביטלתי') && r.text.includes('רופא שיניים'), r.text);
  check('  הגשר קיבל מחיקה עם הכותרת המדויקת מהיומן', bridgeCalls.some(b => b.action === 'delete' && b.title === 'רופא שיניים דוקטור לוי'), JSON.stringify(bridgeCalls));

  delete env.CALENDAR_ICS;
  delete env.CALENDAR_WEBHOOK;
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('חיפוש בג׳ימייל (קריאה בלבד) והסבר וואטסאפ:');
{
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('bridge.example')) {
      bridgeCalls.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ ok: true, results: [
        { subject: 'חשבונית מס 1234 — חברת החשמל', from: 'חברת החשמל', date: '20/7/2026',
          files: ['invoice-1234.pdf'], link: 'https://mail.google.com/mail/u/0/#all/abc123' },
      ] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';

  let r = await send('חפש לי במייל חשבונית של חברת החשמל');
  check('חיפוש במייל — הגשר קיבל בקשת קריאה בלבד', bridgeCalls.some(b => b.action === 'gmail_search' && b.q.includes('חשבונית')), JSON.stringify(bridgeCalls));
  check('  התוצאה: נושא, קובץ מצורף וקישור', r.text.includes('חשבונית מס 1234') && r.text.includes('invoice-1234.pdf') && r.text.includes('mail.google.com'), r.text);

  // אין תוצאות
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('bridge.example')) return new Response(JSON.stringify({ ok: true, results: [] }), { status: 200 });
    return prevFetch(url, opts);
  };
  r = await send('חפש במייל משהו שלא קיים בכלל');
  check('אין תוצאות — הודעה ברורה', r.text.includes('לא מצאתי מיילים'), r.text);

  delete env.CALENDAR_WEBHOOK;
  globalThis.fetch = prevFetch;

  // בלי גשר — הסבר איך מחברים
  r = await send('חפש במייל חשבונית');
  check('בלי גשר — הסבר חיבור', r.text.includes('הגשר'), r.text);

  // וואטסאפ — הסבר כן + חיפוש מקומי במקום
  r = await send('חפש בוואטסאפ תעודת זהות');
  check('וואטסאפ — הסבר שאין גישה + חיפוש בארכיון', r.text.includes('מוצפנות') && r.text.includes('חיפשתי אצלי'), r.text);
}

console.log('זיכרון: תיוג ההודעה/המסמך המקורי בתשובה:');
{
  // הודעה עם message_id שנשמרת בהיסטוריה
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'זכור: הקוד של השער בבניין הוא 4433', message_id: 777, chat: { id: 111 } } }),
  });
  await worker.fetch(req, env);
  const r = await send('חפש השער בבניין');
  check('חיפוש בהיסטוריה מתייג את ההודעה המקורית', r.reply_to_message_id === 777, JSON.stringify(r));
}

console.log('תיקון תמלול קולי עם קלוד:');
{
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const p = JSON.parse(opts.body).messages[0].content;
      const raw = (p.match(/התמלול: ([\s\S]*)$/) || [])[1] || '';
      const text = raw.replace('כבר לי', 'קבע לי').replace('תיסה', 'טיסה');
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const fixed = await aiFixTranscript(env, 'כבר לי תיסה לקפריסין מחר בתשע');
  check('תמלול משובש מתוקן ("כבר לי"→"קבע לי")', fixed === 'קבע לי טיסה לקפריסין מחר בתשע', String(fixed));
  delete env.ANTHROPIC_API_KEY;
  const none = await aiFixTranscript(env, 'טקסט כלשהו');
  check('בלי קלוד — אין תיקון (משתמשים בתמלול המקורי)', none === null);
  globalThis.fetch = prevFetch;
}

console.log('ביטול כל הפגישות של יום שלם:');
{
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  // יום ראשון הקרוב (לפי שעון ישראל בערך — מספיק טוב לבדיקה)
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}T130000`;
  const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:cd1@t\r\nDTSTART;TZID=Asia/Jerusalem:${stamp}\r\nSUMMARY:טיפול שיניים לביטול\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('ics.example')) return new Response(ics, { status: 200 });
    if (u.includes('bridge.example')) { bridgeCalls.push(JSON.parse(opts.body)); return new Response('ok:deleted=1', { status: 200 }); }
    return prevFetch(url, opts);
  };
  env.CALENDAR_ICS = 'https://ics.example/day-clear.ics';
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';

  await send('קבע פגישה ליום ראשון ב-10 עם משקיע ראשון');
  await send('קבע פגישה ליום ראשון ב-16 עם משקיע שני');
  bridgeCalls.length = 0;

  const r = await send('בטל את כל הפגישות ביום ראשון');
  check('ביטול יום שלם — כל הפגישות ברשימה', r.text.includes('ביטלתי') && r.text.includes('משקיע ראשון') && r.text.includes('משקיע שני') && r.text.includes('טיפול שיניים'), r.text);
  check('  הגשר קיבל מחיקה לכל פגישה (כולל מיומן גוגל)', bridgeCalls.filter(b => b.action === 'delete').length >= 3, JSON.stringify(bridgeCalls));
  const S = JSON.parse(kv.get('store'));
  check('  נמחקו מהזיכרון המקומי', !S.events.some(e => e.text.includes('משקיע')));

  delete env.CALENDAR_ICS; // היומן המדומה תמיד מחזיר את האירוע — מנתקים כדי לבדוק יום ריק
  const r2 = await send('בטל את כל הפגישות ביום ראשון');
  check('יום ריק — תשובה נקייה', r2.text.includes('אין פגישות'), r2.text);

  delete env.CALENDAR_ICS;
  delete env.CALENDAR_WEBHOOK;
  globalThis.fetch = prevFetch;
}

console.log('תזכורת "רשימת הפגישות של היום" שולחת את הפגישות עצמן:');
{
  // שעון ישראל כמו שהבוט מחשב אותו — כדי שהאירוע ייפול על "היום" מבחינתו
  const ilNowMs = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' })).getTime();
  let S = JSON.parse(kv.get('store'));
  S.events.push({ id: 9901, text: 'פגישת בדיקה חשובה', at: ilNowMs + 30 * 60000 });
  S.reminders.push({ id: 9902, text: 'רשימת הפגישות של היום', at: ilMs() - 60000, recurringDaily: true, recurringWeekly: null });
  S.reminders.push({ id: 9903, text: 'פגישה עם דני החבר', at: Date.now() - 60000, recurringDaily: false, recurringWeekly: null });
  kv.set('store', JSON.stringify(S));

  const before = sent.length;
  await worker.scheduled({}, env);
  const fired = sent.slice(before);
  const agendaMsg = fired.find(m => m.text.includes('פגישת בדיקה חשובה'));
  check('התזכורת שלחה את הפגישות של היום (לא הד)', !!agendaMsg, JSON.stringify(fired.map(f => f.text)));
  check('  רק פגישות — בלי רשימת התזכורות ובלי משימות', !!agendaMsg && !agendaMsg.text.includes('תזכורות:') && !agendaMsg.text.includes('משימות פתוחות'), agendaMsg && agendaMsg.text);
  check('  בלי להדהד את נוסח התזכורת', !fired.some(m => m.text.includes('תזכורת: רשימת הפגישות')), JSON.stringify(fired.map(f => f.text)));
  check('  תזכורת רגילה שמזכירה פגישה נשארת הד', fired.some(m => m.text.includes('תזכורת: פגישה עם דני החבר')), JSON.stringify(fired.map(f => f.text)));
}

console.log('התראה לפני פגישות + מיקום ביומן:');
{
  // פגישה בעוד 7 דקות עם מיקום — הקרון שולח התראה
  const ilNowMs = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' })).getTime();
  let S = JSON.parse(kv.get('store'));
  S.events.push({ id: 9910, text: 'פגישה עם ישראל בוזגלו', at: ilNowMs + 7 * 60000, loc: 'רחוב המסגר 11, אופקים' });
  kv.set('store', JSON.stringify(S));

  let before = sent.length;
  await worker.scheduled({}, env);
  const ping = sent.slice(before).find(m => m.text.includes('🔔') && m.text.includes('ישראל בוזגלו'));
  check('התראה 10 דקות לפני פגישה', !!ping && /בעוד \d+ דקות/.test(ping.text), JSON.stringify(sent.slice(before).map(x => x.text)));
  check('  כולל את המיקום 📍', !!ping && ping.text.includes('רחוב המסגר 11'), ping && ping.text);

  before = sent.length;
  await worker.scheduled({}, env);
  check('  לא נשלחת פעמיים', !sent.slice(before).some(m => m.text.includes('🔔') && m.text.includes('ישראל בוזגלו')));

  // שינוי וכיבוי
  let r = await send('תזכורת פגישות 15 דקות');
  check('שינוי זמן ההתראה', r.text.includes('15 דקות'), r.text);
  r = await send('בטל תזכורת פגישות');
  check('כיבוי התראות פגישות', r.text.includes('🔕'), r.text);
  S = JSON.parse(kv.get('store'));
  check('  נשמר בהגדרות', S.meetingPingMin === 0);
  await send('תזכורת פגישות 10 דקות'); // החזרה לברירת מחדל להמשך הבדיקות
}
{
  // המוח מפריד כתובת מכותרת + סדר היום בלי כפילויות
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('bridge.example')) { bridgeCalls.push(JSON.parse(opts.body)); return new Response('ok', { status: 200 }); }
    if (u.includes('api.anthropic.com')) {
      const text = JSON.stringify({ action: 'event', title: 'פגישה עם ישראל בוזגלו',
        location: 'רחוב המסגר 11, אופקים', datetime: '2026-07-28 13:30', reply: '' });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';
  env.ANTHROPIC_API_KEY = 'sk-test';

  const r = await send('קבע לי פגישה מחר ב13:30 עם ישראל בוזגלו רחוב המסגר 11 אופקים');
  check('כתובת נכנסת ל-📍 ולא לכותרת', r.text.includes('📍 רחוב המסגר 11') && r.text.includes('"פגישה עם ישראל בוזגלו"'), r.text);
  check('  הגשר קיבל location נפרד', bridgeCalls.some(b => (b.location || '').includes('רחוב המסגר 11') && b.title === 'פגישה עם ישראל בוזגלו'), JSON.stringify(bridgeCalls));
  check('  מבטיח התראה לפני', r.text.includes('🔔'), r.text);

  delete env.CALENDAR_WEBHOOK;
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('תזכורת חוזרת שפוספסה מזמן לא נשלחת באיחור מגוחך:');
{
  let S = JSON.parse(kv.get('store'));
  // תזכורת יומית שהמופע שלה היום היה לפני 6 שעות (כאילו "נשכחה")
  S.reminders.push({ id: 9950, text: 'תזכורת בוקר ישנה מאוד', at: ilMs() - 6 * 3600000, recurringDaily: true, recurringWeekly: null });
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.scheduled({}, env);
  const late = sent.slice(before);
  check('לא נשלחה באיחור של 6 שעות (רק הודעת שקיפות)', !late.some(m => m.text.startsWith('⏰') && m.text.includes('תזכורת בוקר ישנה')), JSON.stringify(late.map(x => x.text)));
  check('  אבל המשתמש כן שומע שפוספס משהו', late.some(m => m.text.includes('פספסתי') && m.text.includes('תזכורת בוקר ישנה')), JSON.stringify(late.map(x => x.text.slice(0, 60))));
  const C = JSON.parse(kv.get('cron'));
  check('  סומנה כ"טופלה" כדי לחכות למחר', !!C.fired[9950]);
  // הודעת הפספוס מוגבלת לפעם ביום — ריצה נוספת עם פספוס נוסף לא שולחת שוב
  let S2 = JSON.parse(kv.get('store'));
  S2.reminders.push({ id: 9951, text: 'עוד תזכורת ישנה', at: ilMs() - 5 * 3600000, recurringDaily: true, recurringWeekly: null });
  kv.set('store', JSON.stringify(S2));
  const before2 = sent.length;
  await worker.scheduled({}, env);
  check('  הודעת הפספוס לא חוזרת באותו יום', !sent.slice(before2).some(m => m.text.includes('פספסתי')), JSON.stringify(sent.slice(before2).map(x => x.text.slice(0, 60))));
}

console.log('שעון הגיבוי לא מכפיל תזכורות:');
{
  let S = JSON.parse(kv.get('store'));
  S.reminders.push({ id: 9960, text: 'בדיקת גיבוי טרייה', at: ilMs() - 60000, recurringDaily: false, recurringWeekly: null });
  S.reminders.push({ id: 9961, text: 'בדיקת גיבוי ותיקה', at: ilMs() - 3 * 60000, recurringDaily: false, recurringWeekly: null });
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.fetch(new Request(`https://remi.example.workers.dev/tick?secret=${env.SECRET}`), env);
  const out = sent.slice(before);
  check('שעון הגיבוי מדלג על תזכורת טרייה (של השעון הראשי)', !out.some(m => m.text.includes('גיבוי טרייה')), JSON.stringify(out.map(x => x.text)));
  check('  אבל תופס תזכורת שאיחרה מעל 2 דקות', out.some(m => m.text.includes('גיבוי ותיקה')), JSON.stringify(out.map(x => x.text)));
  const before2 = sent.length;
  await worker.scheduled({}, env);
  check('  השעון הראשי שולח את הטרייה כרגיל', sent.slice(before2).some(m => m.text.includes('גיבוי טרייה')));
}

console.log('לוז יומי חדש בהודעה אחת:');
{
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const p = JSON.parse(opts.body).messages[0].content;
      const msg = (p.match(/ההודעה החדשה שלו: "([^"]*)"/) || [])[1] || '';
      const text = msg.includes('לוז חדש')
        ? JSON.stringify({ action: 'routine', routine: [
            { time: '7:00', title: 'תאריך עברי ולועזי וברכת בוקר טוב' },
            { time: '9:00', title: 'משימות פתוחות' },
            { time: '22:00', title: 'סיכום יום וברכת לילה טוב' },
          ], reply: '' })
        : JSON.stringify({ action: 'answer', reply: 'בסדר' });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';

  const r = await send('מעכשיו יהיה לוז חדש. 7:00 תאריך עברי וברכת בוקר 9:00 משימות פתוחות 22:00 סיכום יום וברכת לילה טוב');
  check('הלוז הוקם עם אישור מסודר', r.text.includes('סידרתי') && r.text.includes('07:00') && r.text.includes('22:00'), r.text);
  let S = JSON.parse(kv.get('store'));
  const dailies = S.reminders.filter(x => x.recurringDaily);
  check('  היומיות הישנות הוחלפו בשלוש החדשות', dailies.length === 3 && dailies.some(x => x.tasksDigest), JSON.stringify(dailies.map(d => d.text)));
  check('  השבועית נשארה', S.reminders.some(x => x.recurringWeekly === 0));
  check('  סיכומי הבוקר/ערב המובנים כובו', S.briefOff === true && S.summaryOff === true);

  // צלצול של שורת "סיכום יום וברכת לילה טוב" — תוכן חי, לא הד
  const night = S.reminders.find(x => x.text.includes('לילה טוב'));
  night.at = ilMs() - 60000;
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.scheduled({}, env);
  const msg = sent.slice(before).find(m => m.text.includes('לילה טוב'));
  check('  בלילה: ברכת לילה טוב אמיתית (לא הד)', !!msg && !msg.text.includes('תזכורת: סיכום'), msg && msg.text);

  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('שריון מפני כפילות כשהאחסון מחזיר גרסה ישנה:');
{
  let S = JSON.parse(kv.get('store'));
  S.reminders.push({ id: 9970, text: 'בדיקת כפילות שריון', at: ilMs() - 60000, recurringDaily: false, recurringWeekly: null });
  kv.set('store', JSON.stringify(S));
  const staleCron = kv.get('cron'); // צילום מצב מלפני השליחה
  const before = sent.length;
  await worker.scheduled({}, env);
  check('נשלחה פעם אחת', sent.slice(before).filter(m => m.text.includes('כפילות שריון')).length === 1, JSON.stringify(sent.slice(before).map(x => x.text)));
  // "שיהוק" של האחסון: מחזירים את הגרסה הישנה שבה השליחה לא רשומה
  kv.set('cron', staleCron);
  const before2 = sent.length;
  await worker.scheduled({}, env);
  check('לא נשלחה שוב למרות האחסון הישן (הזיכרון המקומי תפס)', !sent.slice(before2).some(m => m.text.includes('כפילות שריון')), JSON.stringify(sent.slice(before2).map(x => x.text)));
}

console.log('המוח רואה גם את התשובות של עצמו (המשכי שיחה):');
{
  // התשובות של הבוט נרשמות בהיסטוריה
  await send('משימות');
  const hist = JSON.parse(kv.get('hist') || JSON.parse(kv.get('store')).history || '[]');
  check('תשובת הבוט נשמרת בהיסטוריה', hist.length >= 2 && hist[hist.length - 1].bot === true, JSON.stringify(hist.slice(-2)));

  // וההקשר הזה מגיע למוח: "כן" אחרי הצעה — עונים, לא שומרים פתק
  const prevFetch = globalThis.fetch;
  let sawBotContext = false;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const p = JSON.parse(opts.body).messages[0].content;
      sawBotContext = p.includes('(אתה ענית)');
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text',
        text: JSON.stringify({ action: 'answer', reply: 'הח.פ הוא 517318267' }) }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const r = await send('כן');
  check('"כן" מקבל תשובה מההקשר ולא נשמר כפתק', r.text.includes('517318267') && !r.text.includes('שמרתי'), r.text);
  check('  המוח קיבל את התשובות הקודמות של הבוט כהקשר', sawBotContext);
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('שמירת מסמך בניסוח חופשי:');
{
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { photo: [{ file_id: 'photo123' }],
      caption: 'זה תז שלי עם ספח.תשמור לי', message_id: 888, chat: { id: 111 } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  check('"זה תז שלי, תשמור לי" נשמר בארכיון', r.text.includes('שמרתי'), r.text);
  const S = JSON.parse(kv.get('store'));
  const doc = S.docs.find(d => d.name.includes('ספח'));
  check('  עם שם הגיוני ותיוג להודעה', !!doc && doc.mid === 888, JSON.stringify(S.docs.map(d => d.name)));
  await send('שלח 2');
  check('  ונשלף גם עם "שלח 2" בלי המילה מסמך', sent.some(m => m.photo === 'photo123'), JSON.stringify(sent.slice(-2)));
}

console.log('כפתור מחיקה לזיכרונות קצרי-טווח:');
{
  let r = await send('זכור: מספר פוליסה 999888 זמני');
  const btn = (r.reply_markup?.inline_keyboard || []).flat().find(b => /^n:del:\d+$/.test(b.callback_data));
  check('שמירת זיכרון מציעה כפתור מחיקה', !!btn, JSON.stringify(r.reply_markup));

  r = await send('חפש 999888');
  const searchBtn = (r.reply_markup?.inline_keyboard || []).flat().find(b => /^n:del:\d+$/.test(b.callback_data));
  check('גם תוצאת חיפוש מציעה מחיקה', !!searchBtn, JSON.stringify(r.reply_markup));

  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query: { id: 'cbn1', data: btn.callback_data,
      message: { message_id: 77, text: 'טקסט מקורי', chat: { id: 111 } } } }),
  });
  await worker.fetch(req, env);
  const S = JSON.parse(kv.get('store'));
  check('לחיצה מוחקת את הזיכרון', !S.notes.some(n => n.text.includes('999888')));
}

console.log('כמה אירועים בהודעה אחת:');
{
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('bridge.example')) { bridgeCalls.push(JSON.parse(opts.body)); return new Response('ok', { status: 200 }); }
    if (u.includes('api.anthropic.com')) {
      const text = JSON.stringify({ action: 'event', events: [
        { title: 'אירוע הראל', datetime: '2026-09-02 19:30', location: 'אמפי מקס ראשל"צ' },
        { title: 'אירוע כלל', datetime: '2026-09-03 18:30', location: 'אקספו תל אביב' },
      ], reply: '' });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';
  env.ANTHROPIC_API_KEY = 'sk-test';

  const r = await send('קבע לי 2.9 אירוע הראל ב19:30 אמפי מקס ראשלצ וב3.9 אירוע של כלל באקספו תל אביב ב18:30');
  check('שני אירועים נקבעו בנפרד', r.text.includes('2 אירועים') && r.text.includes('אירוע הראל') && r.text.includes('אירוע כלל'), r.text);
  const S = JSON.parse(kv.get('store'));
  const harel = S.events.find(e => e.text === 'אירוע הראל');
  const clal = S.events.find(e => e.text === 'אירוע כלל');
  check('  כל אחד בתאריך שלו', !!harel && !!clal && new Date(harel.at).getDate() === 2 && new Date(clal.at).getDate() === 3,
    JSON.stringify(S.events.map(e => e.text)));
  check('  שניהם נשלחו ליומן גוגל עם מיקום', bridgeCalls.filter(b => !b.action && b.location).length === 2, JSON.stringify(bridgeCalls));

  delete env.CALENDAR_WEBHOOK;
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('מספר בודד אחרי רשימת מסמכים:');
{
  const r = await send('שלח לי תז שלי');
  check('שני מסמכים תואמים — רשימה ממוספרת', r.text.includes('מצאתי כמה מסמכים'), r.text);
  const before = sent.length;
  await send('2');
  check('"2" לבד שולח את מסמך 2', sent.slice(before).some(m => m.photo === 'photo123'), JSON.stringify(sent.slice(before)));
}

console.log('המוח עונה מהזיכרון (מספר פוליסה):');
{
  await send('זכור: מספר פוליסה 110643685526 של נגרר הידראוליקה בשלמה');
  const prevFetch = globalThis.fetch;
  let seenPrompt = '';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const req = JSON.parse(opts.body);
      seenPrompt = typeof req.messages[0].content === 'string' ? req.messages[0].content : '';
      // המוק מתנהג כמו המודל האמיתי: עונה מהזיכרון רק אם הזיכרון באמת בהקשר
      const text = seenPrompt.includes('110643685526')
        ? '{"action":"answer","reply":"מאיר, מספר הפוליסה של הנגרר בשלמה הוא 110643685526 🙂"}'
        : '{"action":"gmail","title":"פוליסה שלמה","reply":""}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const r = await send('מה מס פוליסה בשלמה');
  check('הזיכרון השמור נכנס להקשר של המוח', seenPrompt.includes('זיכרונות שמורים') && seenPrompt.includes('110643685526'), seenPrompt.slice(0, 600));
  check('הבוט עונה עם המספר מהזיכרון (לא רץ למייל)', r.text.includes('110643685526'), r.text);
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('חיפוש מייל שנכשל נופל לזיכרונות:');
{
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('bridge.example')) return new Response('oops', { status: 500 });
    return prevFetch(url, opts);
  };
  env.CALENDAR_WEBHOOK = 'https://bridge.example/exec';
  const r = await send('חפש במייל פוליסה בשלמה');
  check('כשהמייל לא זמין — הזיכרון עם הפוליסה מוצג בכל זאת', r.text.includes('110643685526') && r.text.includes('🧠'), r.text);
  delete env.CALENDAR_WEBHOOK;
  globalThis.fetch = prevFetch;
}

console.log('מחיקת מסמך בשפה חופשית:');
{
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { photo: [{ file_id: 'photoBank' }],
      caption: 'שמור: צילום חשבון בנק דיסקונט', message_id: 999, chat: { id: 111 } } }),
  });
  await worker.fetch(req, env);
  let S = JSON.parse(kv.get('store'));
  check('המסמך נשמר בארכיון', S.docs.some(d => d.name.includes('דיסקונט')));
  const r = await send('תמחק את התמונה של חשבון בנק דיסקונט');
  S = JSON.parse(kv.get('store'));
  check('"תמחק את התמונה של..." מוחק מהארכיון', r.text.includes('מחקתי') && !S.docs.some(d => d.name.includes('דיסקונט')), r.text);
}

console.log('מחיקה כשכמה מסמכים מתאימים — שאלה וברירה במספר:');
{
  const r = await send('תמחק את המסמך של תז שלי');
  check('כמה התאמות → שואל איזה למחוק', r.text.includes('איזה למחוק'), r.text);
  const S0 = JSON.parse(kv.get('store'));
  const countBefore = S0.docs.length;
  const target = S0.docs[0];
  await send('1');
  const S1 = JSON.parse(kv.get('store'));
  check('מספר בודד אחרי שאלת מחיקה — מוחק (לא שולח)', S1.docs.length === countBefore - 1 && !S1.docs.some(d => d.id === target.id),
    JSON.stringify(S1.docs.map(d => d.name)));
}

console.log('תגובה (reply) על הודעה — הבוט מבין למה מתכוונים:');
{
  // "תמחק" כתגובה על הודעת בוט עם תוכן מהזיכרון → מוחק את הזיכרון עצמו
  const S0 = JSON.parse(kv.get('store'));
  check('הזיכרון עם הפוליסה קיים לפני המחיקה', S0.notes.some(n => n.text.includes('110643685526')));
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'תמחק', chat: { id: 111 },
      reply_to_message: { message_id: 4321, from: { is_bot: true },
        text: 'מצאתי אצלי מאיר — מספר הפוליסה בשלמה הוא 110643685526, זו הפוליסה של נגרר ההידראוליקה' } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  const S1 = JSON.parse(kv.get('store'));
  check('"תמחק" כתגובה מוחק את הזיכרון שמדובר בו', r.text.includes('מחקתי') && !S1.notes.some(n => n.text.includes('110643685526')), r.text);
}
{
  // "תמחק" כתגובה על הודעת התמונה המקורית → מוחק את המסמך מהארכיון
  const up = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { photo: [{ file_id: 'photoDel' }],
      caption: 'שמור: אישור ניכוי מס', message_id: 1234, chat: { id: 111 } } }),
  });
  await worker.fetch(up, env);
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'תמחק', chat: { id: 111 },
      reply_to_message: { message_id: 1234, caption: 'שמור: אישור ניכוי מס' } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  const S = JSON.parse(kv.get('store'));
  check('"תמחק" כתגובה על תמונה מוחק את המסמך מהארכיון', r.text.includes('מחקתי') && !S.docs.some(d => d.name.includes('ניכוי')), r.text);
}
{
  // תגובה על אישור פגישה עם בקשת שינוי → המוח מקבל את ההודעה המצוטטת ומזיז את הפגישה הנכונה
  await send('קבע פגישה עם יוסי ביטוח ביום רביעי ב-10:00');
  let S = JSON.parse(kv.get('store'));
  const ev = S.events.find(e => e.text.includes('יוסי ביטוח'));
  check('הפגישה נקבעה', !!ev, JSON.stringify(S.events.map(e => e.text)));
  const prevFetch = globalThis.fetch;
  let seenPrompt = '';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const reqB = JSON.parse(opts.body);
      seenPrompt = typeof reqB.messages[0].content === 'string' ? reqB.messages[0].content : '';
      // המוק מתנהג כמו המודל האמיתי: מזהה מההודעה המצוטטת לאיזו פגישה הכוונה
      const ok = seenPrompt.includes('כתגובה (reply)') || seenPrompt.includes('נשלחה כתגובה');
      const text = ok && seenPrompt.includes('יוסי ביטוח')
        ? JSON.stringify({ action: 'event_move', event_id: ev.id, datetime: '2027-01-05 15:00', reply: '' })
        : '{"action":"answer","reply":"לא הבנתי למה הכוונה"}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'תעביר את זה לשעה 15:00', chat: { id: 111 },
      reply_to_message: { message_id: 5555, from: { is_bot: true },
        text: 'קבעתי לך:\n📅 יום רביעי — "פגישה עם יוסי ביטוח"\n🔔 אזכיר לך 10 דקות לפני כל אחד.' } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  check('המוח קיבל את ההודעה המצוטטת כהקשר', seenPrompt.includes('יוסי ביטוח') && /תגובה/.test(seenPrompt), seenPrompt.slice(0, 500));
  S = JSON.parse(kv.get('store'));
  const moved = S.events.find(e => e.id === ev.id);
  check('הפגישה מההודעה המצוטטת הוזזה', r.text.includes('הזזתי') && !!moved && new Date(moved.at).getHours() === 15, r.text);
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('פגישה עם כתובת ופרטים — הכול נשמר ביומן:');
{
  const prevFetch = globalThis.fetch;
  const bridgeCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('bridge2.example')) { bridgeCalls.push(JSON.parse(opts.body)); return new Response('ok', { status: 200 }); }
    if (u.includes('api.anthropic.com')) {
      const text = JSON.stringify({ action: 'event',
        title: "תור לפרופ' אהוד ראט", datetime: '2026-09-03 11:20',
        location: 'בריאותא, יצחק נפח"א 25, באר שבע',
        details: 'התשלום במזומן/אשראי בלבד, בהתאם לזכאות', reply: '' });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.CALENDAR_WEBHOOK = 'https://bridge2.example/exec';
  env.ANTHROPIC_API_KEY = 'sk-test';

  const r = await send('קבע לי פגישה\nתורך לפרופ\' אהוד ראט נקבע לתאריך 03/09 בשעה 11:20, כתובת בWAZE: בריאותא, יצחק נפח"א 25, באר שבע. התשלום במזומן/אשראי בלבד.');
  check('האישור מציג כתובת וגם פרטים', r.text.includes('📍') && r.text.includes('📝') && r.text.includes('מזומן'), r.text);
  const call = bridgeCalls.find(b => !b.action);
  check('הגשר קיבל גם location וגם description', !!call && call.location.includes('בריאותא') && call.description.includes('מזומן'), JSON.stringify(bridgeCalls));
  const S = JSON.parse(kv.get('store'));
  const ev = S.events.find(e => e.text.includes('אהוד ראט'));
  check('האירוע נשמר עם הפרטים', !!ev && ev.desc.includes('מזומן'), JSON.stringify(ev));

  // ההתראה 10 דקות לפני כוללת את הכתובת והפרטים
  if (ev) {
    ev.at = ilMs() + 9 * 60000;
    kv.set('store', JSON.stringify(S));
    const before = sent.length;
    await worker.scheduled({}, env);
    const ping = sent.slice(before).find(m => m.text.includes('אהוד ראט'));
    check('ההתראה לפני הפגישה כוללת 📍 ו-📝', !!ping && ping.text.includes('בריאותא') && ping.text.includes('מזומן'), JSON.stringify(sent.slice(before).map(m => m.text)));
  }

  delete env.CALENDAR_WEBHOOK;
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('תהילים יומי לפי התאריך העברי:');
{
  const prevFetch = globalThis.fetch;
  let sefariaCalls = 0;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('sefaria.org')) {
      sefariaCalls++;
      // 60 פסוקים ארוכים לכל פרק — כדי לוודא שהפיצול להודעות עובד
      const verses = Array.from({ length: 60 }, (_, i) => `פסוק ${i + 1} הַלְלוּ־יָהּ הַלְלוּ אֵל בְּקׇדְשׁוֹ הַלְלוּהוּ בִּרְקִיעַ עֻזּוֹ`);
      return new Response(JSON.stringify({ he: verses }), { status: 200 });
    }
    return prevFetch(url, opts);
  };

  const before = sent.length;
  const r = await send('תהילים');
  const thMsgs = sent.slice(before);
  check('"תהילים" שולח את פרקי היום', thMsgs[0].text.includes('תהילים ליום') && thMsgs[0].text.includes('— פרק'), thMsgs[0].text.slice(0, 200));
  check('  הטקסט המלא מגיע מהמקור', sefariaCalls > 0 && thMsgs[0].text.includes('הַלְלוּ'), `calls=${sefariaCalls}`);
  check('  הודעות ארוכות מפוצלות מתחת למגבלת טלגרם', thMsgs.length >= 2 && thMsgs.every(m => m.text.length <= 4096), `msgs=${thMsgs.length}`);

  const r2 = await send('תהילים כל בוקר ב-6');
  check('הפעלת משלוח יומי', r2.text.includes('06:00') && r2.text.includes('התאריך העברי'), r2.text);
  let S = JSON.parse(kv.get('store'));
  const rem = S.reminders.find(x => /תהילים/.test(x.text) && x.recurringDaily);
  check('  נוצרה תזכורת יומית', !!rem, JSON.stringify(S.reminders.map(x => x.text)));

  // בזמן הצלצול — נשלחים הפרקים עצמם
  rem.at = ilMs() - 60000;
  kv.set('store', JSON.stringify(S));
  const beforeCron = sent.length;
  await worker.scheduled({}, env);
  const fired = sent.slice(beforeCron);
  check('בזמן הצלצול נשלחים פרקי היום עצמם', fired.some(m => m.text.includes('תהילים ליום') && m.text.includes('הַלְלוּ')), JSON.stringify(fired.map(f => f.text.slice(0, 80))));

  const r3 = await send('בטל תהילים');
  S = JSON.parse(kv.get('store'));
  check('ביטול מסיר את המשלוח היומי', r3.text.includes('ביטלתי') && !S.reminders.some(x => /תהילים/.test(x.text)), r3.text);

  // ניסוחים חופשיים — "תשלח תהילים של היום" שולח את הפרקים, לא תיאור שלהם
  const r4 = await send('תשלח תהילים של היום');
  check('"תשלח תהילים של היום" שולח את הפרקים עצמם', r4.text.includes('הַלְלוּ') || r4.text.includes('— פרק'), r4.text.slice(0, 150));
  const r5 = await send('תן לי את התהילים');
  check('"תן לי את התהילים" גם עובד', r5.text.includes('הַלְלוּ') || r5.text.includes('— פרק'), r5.text.slice(0, 150));

  globalThis.fetch = prevFetch;
}

console.log('המוח שולח תהילים במקום לתאר אותם:');
{
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('sefaria.org')) {
      const verses = ['בָּרְכִי נַפְשִׁי אֶת ה׳', 'הוֹדוּ לַה׳ קִרְאוּ בִשְׁמוֹ'];
      return new Response(JSON.stringify({ he: verses }), { status: 200 });
    }
    if (String(url).includes('api.anthropic.com')) {
      const text = '{"action":"tehillim","reply":""}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const before = sent.length;
  await send('אשמח שתביא לי עכשיו את פרקי התהילים היומיים');
  const msgs = sent.slice(before);
  check('ניסוח חופשי לגמרי → פעולת tehillim שולחת את הטקסט', msgs.some(m => m.text.includes('תהילים ליום')), JSON.stringify(msgs.map(m => m.text.slice(0, 60))));
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('מזג אוויר וזמני שבת בהודעת הבוקר:');
{
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({ daily: {
        temperature_2m_max: [33.4], temperature_2m_min: [23.6],
        precipitation_probability_max: [10], weather_code: [1],
      } }), { status: 200 });
    }
    if (u.includes('hebcal.com')) {
      return new Response(JSON.stringify({ items: [
        { category: 'candles', date: '2026-08-07T19:07:00+03:00' },
        { category: 'parashat', hebrew: 'פרשת עקב' },
        { category: 'havdalah', date: '2026-08-08T20:16:00+03:00' },
      ] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };

  const r = await send('מזג אוויר');
  check('"מזג אוויר" — שתי הנקודות עם טווח מעלות', r.text.includes('נתיבות 24°–33°') && r.text.includes('שדה דוד'), r.text);
  const rTypo = await send('מה המזג אויר');
  check('גם בכתיב חסר "מזג אויר"', rTypo.text.includes('נתיבות'), rTypo.text);
  const r2 = await send('זמני שבת');
  check('"זמני שבת" — כניסה, צאת ופרשה', r2.text.includes('כניסת שבת: 19:07') && r2.text.includes('צאת שבת: 20:16') && r2.text.includes('עקב'), r2.text);

  // תזכורת הבוקר כוללת את מזג האוויר
  await send('תזכיר לי כל יום ב-7 בוקר טוב וברכת בוקר');
  let S = JSON.parse(kv.get('store'));
  const rem = S.reminders.find(x => /בוקר טוב/.test(x.text) && x.recurringDaily);
  check('נוצרה תזכורת בוקר', !!rem, JSON.stringify(S.reminders.map(x => x.text)));
  rem.at = ilMs() - 60000;
  kv.set('store', JSON.stringify(S));
  const before = sent.length;
  await worker.scheduled({}, env);
  const fired = sent.slice(before);
  check('הודעת הבוקר כוללת את מזג האוויר', fired.some(m => m.text.includes('בוקר טוב') && m.text.includes('מזג אוויר: נתיבות')), JSON.stringify(fired.map(f => f.text.slice(0, 120))));

  // ניסוח חופשי דרך המוח — פעולת weather במקום "אין לי גישה"
  const innerFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      return new Response(JSON.stringify({ stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"action":"weather","reply":""}' }] }), { status: 200 });
    }
    return innerFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const rAi = await send('כמה מעלות יהיה היום בחוץ?');
  check('שאלה חופשית על מעלות → תחזית אמיתית מהמוח', rAi.text.includes('נתיבות'), rAi.text);
  delete env.ANTHROPIC_API_KEY;

  globalThis.fetch = prevFetch;
}

console.log('שמירה עם "תשמור לי" + תיוג ההודעה המקורית בשליפה:');
{
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'תשמור לי יוזר לכספת בהראל sxv035744 והסיסמא HAREL63663',
      message_id: 7777, chat: { id: 111 } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  const S = JSON.parse(kv.get('store'));
  const note = S.notes.find(n => n.text.includes('sxv035744'));
  check('"תשמור לי..." נשמר בזיכרון', r.text.includes('שמרתי') && !!note, r.text);
  check('  הזיכרון זוכר את ההודעה המקורית', note && note.mid === 7777, JSON.stringify(note));

  const r2 = await send('חפש כספת');
  check('חיפוש מוצא ומתייג את ההודעה המקורית', r2.text.includes('HAREL63663') && r2.reply_to_message_id === 7777, JSON.stringify({ t: r2.text.slice(0, 80), tag: r2.reply_to_message_id }));

  // גם תשובה חופשית מהמוח שנשענת על הזיכרון — מתייגת את ההודעה המקורית
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const text = '{"action":"answer","reply":"מאיר, היוזר לכספת בהראל הוא sxv035744 והסיסמא HAREL63663 🙂"}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const r3 = await send('מה היוזר לכספת בהראל?');
  check('תשובת המוח מהזיכרון מתייגת את ההודעה ששמרה אותו', r3.text.includes('sxv035744') && r3.reply_to_message_id === 7777, JSON.stringify({ t: r3.text.slice(0, 80), tag: r3.reply_to_message_id }));
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('כתיב חסר בפקודות זיכרון:');
{
  const r = await send('זכרונות');
  check('"זכרונות" בלי י\' מציג את הרשימה (לא נשמר כזיכרון!)', r.text.includes('הזיכרונות שלך') && !r.text.includes('שמרתי'), r.text.slice(0, 100));
  const S = JSON.parse(kv.get('store'));
  check('  לא נוצר זיכרון-זבל', !S.notes.some(n => n.text === 'זכרונות'), JSON.stringify(S.notes.slice(-3).map(n => n.text)));
}

console.log('תגובה "מחק" על הודעת מסמך של הבוט מוחקת את המסמך:');
{
  const up = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { photo: [{ file_id: 'photoRep' }],
      caption: 'שמור: דוח שנתי חברה', message_id: 3001, chat: { id: 111 } } }),
  });
  await worker.fetch(up, env);
  // הבוט שלח את המסמך, והמשתמש מגיב "מחק" על הודעת השליחה של הבוט
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'מחק', chat: { id: 111 },
      reply_to_message: { message_id: 424242, from: { is_bot: true }, caption: '📄 הנה "דוח שנתי חברה":' } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  const S = JSON.parse(kv.get('store'));
  check('המסמך עצמו נמחק (לא זיכרון דומה)', r.text.includes('מחקתי את המסמך') && !S.docs.some(d => d.name.includes('דוח שנתי')), r.text);
}

console.log('קיצורים ("ח.פ") והודעות ישנות נמצאים בזיכרון:');
{
  // שמירת ח.פ עם נקודה — ושליפה בניסוח שונה
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'תשמור לי ח.פ של החברה 515123456',
      message_id: 8801, chat: { id: 111 } } }),
  });
  await worker.fetch(req, env);
  const S = JSON.parse(kv.get('store'));
  check('ח.פ נשמר בזיכרון', S.notes.some(n => n.text.includes('515123456')));

  const prevFetch = globalThis.fetch;
  let seenPrompt = '';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const reqB = JSON.parse(opts.body);
      seenPrompt = typeof reqB.messages[0].content === 'string' ? reqB.messages[0].content : '';
      const text = seenPrompt.includes('515123456')
        ? '{"action":"answer","reply":"החפ של החברה שלך הוא 515123456 🙂"}'
        : '{"action":"answer","reply":"אין לי"}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const r = await send('מה הח.פ שלי?');
  check('שאלת "מה הח.פ" מוצאת את הזיכרון למרות הקיצור', r.text.includes('515123456'), r.text);
  check('  והתשובה מתויגת על הודעת השמירה', r.reply_to_message_id === 8801, String(r.reply_to_message_id));

  // מידע שהוזכר פעם בהודעה רגילה (לא נשמר כזיכרון) — נמצא מההיסטוריה
  delete env.ANTHROPIC_API_KEY;
  await send('הספק בפלאפון מספר לקוח 998877');
  env.ANTHROPIC_API_KEY = 'sk-test';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const reqB = JSON.parse(opts.body);
      seenPrompt = typeof reqB.messages[0].content === 'string' ? reqB.messages[0].content : '';
      const text = seenPrompt.includes('998877') && seenPrompt.includes('הודעות ישנות')
        ? '{"action":"answer","reply":"מספר הלקוח שלך בפלאפון הוא 998877"}'
        : '{"action":"answer","reply":"אין לי"}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  const r2 = await send('מה מספר הלקוח שלנו בפלאפון?');
  check('שאלה על מידע מהודעה ישנה נענית מההיסטוריה', r2.text.includes('998877'), r2.text.slice(0, 120));
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('ביטול תזכורת בתגובה ובשפה חופשית:');
{
  // תזכורת יומית קיימת; המשתמש מגיב "תבטל לי את התזכורת" על הודעת הצלצול שלה
  await send('תזכיר לי כל יום ב-21:15 חיבוק לילדים');
  let S = JSON.parse(kv.get('store'));
  check('התזכורת נוצרה', S.reminders.some(r => r.text.includes('חיבוק')));
  const req = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'תבטל לי את התזכורת', chat: { id: 111 },
      reply_to_message: { message_id: 6161, from: { is_bot: true },
        text: '⏰ מאיר, תזכורת: חיבוק לילדים\n(תזכורת יומית — תחזור מחר)' } } }),
  });
  await worker.fetch(req, env);
  const r = sent[sent.length - 1];
  S = JSON.parse(kv.get('store'));
  check('"תבטל לי את התזכורת" כתגובה מבטל אותה', /מחקתי|ביטלתי/.test(r.text) && !S.reminders.some(x => x.text.includes('חיבוק')), r.text);

  // ניסוח חופשי בלי תגובה — דרך פעולת reminder_delete של המוח
  await send('תזכיר לי כל יום ב-20:45 להשקות עציצים');
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.anthropic.com')) {
      const text = '{"action":"reminder_delete","title":"להשקות עציצים","reply":""}';
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });
    }
    return prevFetch(url, opts);
  };
  env.ANTHROPIC_API_KEY = 'sk-test';
  const r2 = await send('אין צורך יותר בתזכורת של העציצים, תוריד אותה');
  S = JSON.parse(kv.get('store'));
  check('ניסוח חופשי מבטל תזכורת דרך המוח', r2.text.includes('ביטלתי') && !S.reminders.some(x => x.text.includes('עציצים')), r2.text);
  delete env.ANTHROPIC_API_KEY;
  globalThis.fetch = prevFetch;
}

console.log('ההיסטוריה במפתח אחסון נפרד (דיאטת CPU לשעון):');
{
  const S = JSON.parse(kv.get('store'));
  check('ה-store הרזה בלי היסטוריה', !('history' in S) || !S.history || S.history.length === 0, `history in store: ${S.history?.length}`);
  check('ההיסטוריה חיה במפתח hist', JSON.parse(kv.get('hist') || '[]').length > 10, `hist len: ${JSON.parse(kv.get('hist') || '[]').length}`);
  const r = await send('חפש כספת');
  check('חיפוש עדיין מוצא בהיסטוריה שפוצלה', r.text.includes('HAREL63663'), r.text.slice(0, 80));
}

console.log('חיבור CRM של הביטוח:');
{
  const CODE = 'Abc123XyZ789qwErTy42';
  const crmCall = async (path, body, code = CODE, method = 'POST') => {
    const res = await worker.fetch(new Request('https://remi.example.workers.dev' + path, {
      method, headers: { Authorization: 'Bearer ' + code, 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    }), env);
    return { status: res.status, json: await res.json() };
  };
  const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tomorrow = ymd(ilMs() + 86400000);

  let r = await crmCall('/crm/sync', { tasks: [] });
  check('לפני חיבור — 401', r.status === 401, JSON.stringify(r));

  // חיבור: ההודעה עם הקוד נמחקת מהצ'אט ולא נשמרת בהיסטוריה
  const urls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { urls.push(String(u)); return prevFetch(u, o); };
  const linkReq = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'חבר CRM ' + CODE, message_id: 9001, chat: { id: 111 } } }),
  });
  await worker.fetch(linkReq, env);
  globalThis.fetch = prevFetch;
  check('"חבר CRM <קוד>" מחבר', sent[sent.length - 1].text.includes('חיברתי את ה-CRM'), sent[sent.length - 1].text);
  check('  הודעת הקוד נמחקת מהצ\'אט', urls.some(u => u.includes('/deleteMessage')), JSON.stringify(urls.slice(-3)));
  const histRaw = kv.get('hist') || '';
  check('  הקוד לא נשמר בהיסטוריה ולא בבוט', !histRaw.includes(CODE) && !kv.get('store').includes(CODE));

  r = await crmCall('/crm/sync', { tasks: [] }, 'WrongCode1234567');
  check('קוד שגוי — 401', r.status === 401);

  // סנכרון ראשון: שתי משימות, אחת עם יעד מחר
  r = await crmCall('/crm/sync', { snapshot: true, tasks: [
    { id: 'c1', client: 'יוסי כהן', title: 'לחדש פוליסת רכב', due: tomorrow },
    { id: 'c2', client: 'דנה לוי', title: 'להתקשר לגבי תביעה', due: '' },
  ] });
  check('סנכרון ראשון מוסיף 2 משימות', r.status === 200 && r.json.added === 2, JSON.stringify(r));
  let S = JSON.parse(kv.get('store'));
  const t1 = S.tasks.find(t => t.crmId === 'c1');
  check('  שם הלקוח בטקסט המשימה + תאריך יעד', !!t1 && t1.text.includes('יוסי כהן — לחדש פוליסת רכב') && t1.text.includes('עד '), JSON.stringify(t1));
  const rem1 = S.reminders.find(x => x.crmId === 'c1');
  check('  תזכורת ב-9:00 ביום היעד', !!rem1 && new Date(rem1.at).getHours() === 9 && ymd(rem1.at) === tomorrow, JSON.stringify(rem1));
  check('  משימה בלי תאריך — בלי תזכורת', !S.reminders.some(x => x.crmId === 'c2'));

  let m = await send('משימות');
  check('המשימות מה-CRM מופיעות ברשימת המשימות', m.text.includes('יוסי כהן') && m.text.includes('דנה לוי'), m.text);

  // סנכרון חוזר — idempotent; שינוי כותרת = עדכון
  r = await crmCall('/crm/sync', { snapshot: true, tasks: [
    { id: 'c1', client: 'יוסי כהן', title: 'לחדש פוליסת רכב ודירה', due: tomorrow },
    { id: 'c2', client: 'דנה לוי', title: 'להתקשר לגבי תביעה', due: '' },
  ] });
  S = JSON.parse(kv.get('store'));
  check('סנכרון חוזר: אין כפילויות, כותרת מתעדכנת', r.json.added === 0 && r.json.updated === 1 && S.tasks.filter(t => t.crmId).length === 2 && S.tasks.find(t => t.crmId === 'c1').text.includes('ודירה'), JSON.stringify(r.json));
  check('  תזכורת אחת בלבד למשימה', S.reminders.filter(x => x.crmId === 'c1').length === 1);

  // סימון ✅ ברמי → חוזר ל-CRM, והתזכורת נעלמת
  const cb = new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query: { id: 'crm1', data: `t:done:${t1.id}`,
      message: { message_id: 55, text: 'x', chat: { id: 111 } } } }),
  });
  await worker.fetch(cb, env);
  S = JSON.parse(kv.get('store'));
  check('✅ ברמי מסיר את התזכורת של 9:00', !S.reminders.some(x => x.crmId === 'c1'));
  r = await crmCall('/crm/sync', { snapshot: true, tasks: [
    { id: 'c1', client: 'יוסי כהן', title: 'לחדש פוליסת רכב ודירה', due: tomorrow },
    { id: 'c2', client: 'דנה לוי', title: 'להתקשר לגבי תביעה', due: '' },
  ] });
  check('הסנכרון הבא מחזיר ל-CRM שהמשימה בוצעה', r.json.completed.some(x => x.id === 'c1' && x.status === 'done'), JSON.stringify(r.json));
  check('  והיא לא חוזרת לרשימה למרות שה-CRM עוד מחזיק אותה', !JSON.parse(kv.get('store')).tasks.some(t => t.crmId === 'c1' && !t.done));

  // ביטול ברמי → "cancelled"; ack מנקה
  const t2 = JSON.parse(kv.get('store')).tasks.find(t => t.crmId === 'c2');
  await worker.fetch(new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query: { id: 'crm2', data: `t:del:${t2.id}`,
      message: { message_id: 56, text: 'x', chat: { id: 111 } } } }),
  }), env);
  r = await crmCall('/crm/sync', { snapshot: true, ack: ['c1'], tasks: [{ id: 'c2', client: 'דנה לוי', title: 'להתקשר לגבי תביעה', due: '' }] });
  check('❌ ברמי מוחזר כ-cancelled, ו-ack מנקה את הקודם',
    r.json.completed.length === 1 && r.json.completed[0].id === 'c2' && r.json.completed[0].status === 'cancelled', JSON.stringify(r.json));
  check('  משימה שבוטלה ברמי לא חוזרת כשה-CRM עדיין מחזיק אותה', !JSON.parse(kv.get('store')).tasks.some(t => t.crmId === 'c2'));

  // snapshot: משימה שנסגרה ב-CRM (נעלמה מהרשימה) מוסרת מרמי
  await crmCall('/crm/sync', { tasks: [{ id: 'c3', client: 'אבי', title: 'לשלוח הצעה', due: tomorrow }] });
  r = await crmCall('/crm/sync', { snapshot: true, ack: ['c2'], tasks: [] });
  S = JSON.parse(kv.get('store'));
  check('snapshot בלי המשימה = הוסרה מרמי (ועם התזכורת שלה)', r.json.removed === 1 && !S.tasks.some(t => t.crmId === 'c3') && !S.reminders.some(x => x.crmId === 'c3'), JSON.stringify(r.json));

  // בלי snapshot — רשימה חלקית לא מוחקת כלום
  await crmCall('/crm/sync', { tasks: [{ id: 'c4', client: 'רינה', title: 'לבדוק כיסוי', due: '' }] });
  r = await crmCall('/crm/sync', { tasks: [] });
  check('רשימה ריקה בלי snapshot לא מוחקת משימות', r.json.removed === 0 && JSON.parse(kv.get('store')).tasks.some(t => t.crmId === 'c4'));

  r = await crmCall('/crm/status', null, CODE, 'GET');
  check('/crm/status עובד עם קוד', r.status === 200 && r.json.openTasks >= 1, JSON.stringify(r));

  m = await send('סטטוס CRM');
  check('"סטטוס CRM" בצ\'אט', m.text.includes('מחובר') && m.text.includes('משימות פתוחות מה-CRM'), m.text);

  // ניתוק: ה-API נחסם והמשימות נשארות כרגילות
  m = await send('נתק CRM');
  r = await crmCall('/crm/sync', { tasks: [] });
  check('אחרי "נתק CRM" — ה-API נחסם והמשימות נשארות', m.text.includes('ניתקתי') && r.status === 401 && JSON.parse(kv.get('store')).tasks.some(t => t.title === 'לבדוק כיסוי' && !t.crmId));

  m = await send('חבר CRM abc');
  check('קוד קצר מדי נדחה', m.text.includes('לא נראה תקין'), m.text);
}

console.log('\nשער פנימי — POST /notify (הודעה מ-Claude לבעלים, service binding בלבד):');
{
  const call = (body, host = 'remi-internal', e = env, method = 'POST') => worker.fetch(new Request(`https://${host}/notify`, {
    method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  }), e);
  const owner = JSON.parse(kv.get('store')).ownerChatId;
  let n0 = sent.length;
  let r = await call({ text: '  בדיקה\r\nשורה\u0007  ' });
  let m = sent[sent.length - 1];
  check('נשלח לצ\'אט הבעלים עם כותרת, טקסט מנוקה', r.status === 200 && (await r.json()).ok === true && sent.length === n0 + 1 && m.chat_id === owner && m.text === '🤖 הודעה מ-Claude\n\nבדיקה\nשורה', JSON.stringify(m));
  r = await call({ text: '🔔 התראה מעוצבת', plain: true });
  check('plain=true — בלי כותרת נוספת', r.status === 200 && sent[sent.length - 1].text === '🔔 התראה מעוצבת', sent[sent.length - 1].text);
  n0 = sent.length;
  const bad = [];
  for (const b of [{}, { text: 5 }, { text: '   ' }, { text: 'a'.repeat(4001) }, 'not json']) bad.push((await call(b)).status);
  check('גוף לא תקין → 400 בלי שליחה', bad.every(s => s === 400) && sent.length === n0, bad.join(','));
  r = await call({ text: 'x' }, 'remi-internal', env, 'GET');
  check('GET לא מקבל', r.status === 404 && sent.length === n0);
  r = await call({ text: 'מבחוץ' }, 'remi.example.workers.dev');
  check('מהדומיין הציבורי אין /notify', !sent.slice(n0).some(x => x.text && x.text.includes('מבחוץ')), String(r.status));
  const kv2 = new Map();
  const env2 = { ...env, DATA: { get: async k => kv2.get(k) ?? null, put: async (k, v) => { kv2.set(k, v); } } };
  r = await call({ text: 'x' }, 'remi-internal', env2);
  check('בלי בעלים → 503 no_owner', r.status === 503 && (await r.json()).error === 'no_owner' && sent.length === n0);
}

console.log('השהיית הבוט (ברירת מחדל: מושהה):');
{
  const savedPaused = env.BOT_PAUSED;
  delete env.BOT_PAUSED; // בלי המשתנה — הבוט מושהה
  const before = sent.length;

  // תזכורת שהגיע זמנה + תזכורת יומית — לא נשלחות
  const S = JSON.parse(kv.get('store'));
  S.reminders.push({ id: 99901, text: 'תזכורת לבדיקת השהיה', at: ilMs() - 60000, recurringDaily: false, recurringWeekly: null });
  kv.set('store', JSON.stringify(S));
  await worker.scheduled({}, env);
  const tickRes = await worker.fetch(new Request('https://remi.example.workers.dev/tick?secret=' + env.SECRET), env);
  check('מושהה: השעון לא שולח תזכורות', sent.length === before, JSON.stringify(sent.slice(before).map(m => m.text.slice(0, 40))));
  check('  וגם /tick לא שולח', (await tickRes.text()).length > 0 && sent.length === before);

  // הודעה נכנסת — לא נענית ולא נשמרת
  const histBefore = kv.get('hist');
  const hook = await worker.fetch(new Request(`https://remi.example.workers.dev/webhook/${env.SECRET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { text: 'שלום', message_id: 4242, chat: { id: 111 } } }),
  }), env);
  check('מושהה: הודעה נכנסת מקבלת 200 אבל בלי תשובה', hook.status === 200 && sent.length === before);
  check('  ולא נכתבת להיסטוריה', kv.get('hist') === histBefore);

  // CRM — 503
  const crm = await worker.fetch(new Request('https://remi.example.workers.dev/crm/sync', {
    method: 'POST', headers: { Authorization: 'Bearer whatever1234567' }, body: '{}' }), env);
  check('מושהה: /crm/sync מחזיר 503', crm.status === 503);

  // /health מדווח מושהה ולא שולח בדיקת תקשורת
  const h = await worker.fetch(new Request(`https://remi.example.workers.dev/health?secret=${env.SECRET}&ping=1`), env);
  const hj = await h.json();
  check('מושהה: /health אומר paused ולא שולח הודעת בדיקה', hj.paused === true && !('pingSend' in hj) && sent.length === before, JSON.stringify({ paused: hj.paused, ping: hj.pingSend }));

  // הפעלה מחדש עם BOT_PAUSED=0 — התזכורת נשלחת
  env.BOT_PAUSED = '0';
  await worker.scheduled({}, env);
  check('BOT_PAUSED=0 מחזיר את הבוט לפעולה (התזכורת נשלחת)', sent.slice(before).some(m => m.text.includes('תזכורת לבדיקת השהיה')));
  env.BOT_PAUSED = savedPaused;
}

console.log(`\n${passed} עברו, ${failed} נכשלו`);
process.exit(failed ? 1 : 0);
