// CareKagaz reminder emails, run by Google every 5 minutes.
//
// Lives in a Google Apps Script project owned by the CareKagaz Gmail account,
// so emails go out from that mailbox. Set up once:
//   1. Project settings > Script properties: add CRON_SECRET (same value as on Render).
//   2. Run setup() once and allow access. It creates the 5-minute timer.
// The server decides who gets what (POST /internal/reminders/due); nothing is
// marked sent until every email has gone, so a failed run is retried.
//
// The same script also sends one-off emails (like the code asked for before an
// account is deleted) the moment the server asks. Set up once:
//   3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
//   4. Copy the web app URL into Render > Environment as MAIL_URL.

const API = 'https://carekagaz-api.onrender.com/internal/reminders';

function sendReminders() {
  const secret = PropertiesService.getScriptProperties().getProperty('CRON_SECRET');
  if (!secret) throw new Error('Add CRON_SECRET in Project settings > Script properties');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the previous run is still going
  try {
    const headers = { 'X-Cron-Secret': secret.trim() };
    let data = null;
    // A sleeping free server can take a minute or two to wake; ask a few times.
    for (let attempt = 1; attempt <= 4 && !data; attempt++) {
      try {
        const res = UrlFetchApp.fetch(API + '/due?commit=false', { method: 'post', headers, muteHttpExceptions: true });
        const code = res.getResponseCode();
        if (code === 403) throw new Error('CRON_SECRET does not match the one on Render');
        if (code === 200) data = JSON.parse(res.getContentText());
        else console.log('attempt ' + attempt + ': server said HTTP ' + code);
      } catch (e) {
        if (String(e).indexOf('CRON_SECRET') >= 0) throw e;
        console.log('attempt ' + attempt + ': ' + e);
      }
      if (!data) Utilities.sleep(20000);
    }
    if (!data) {
      console.log('Server did not answer; the next run sends what is due.');
      return;
    }

    let failed = 0;
    data.emails.forEach(function (e) {
      try {
        GmailApp.sendEmail(e.to, e.subject, e.body, { htmlBody: e.html || undefined, name: 'CareKagaz' });
      } catch (err) {
        failed++;
        console.error('Could not send to ' + String(e.to).slice(0, 3) + '***: ' + err);
      }
    });
    if (failed) throw new Error(failed + ' email(s) did not go; they will be tried again next run');

    UrlFetchApp.fetch(API + '/sent?until=' + encodeURIComponent(data.until), { method: 'post', headers });
    console.log(data.date + ': sent ' + data.emails.length + ' email(s)');
  } finally {
    lock.releaseLock();
  }
}

/** Run once: replaces any old timer with one that runs every 5 minutes, then sends what is due now. */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sendReminders').timeBased().everyMinutes(5).create();
  sendReminders();
}

/** The server asks for one email to go now (e.g. a one-time code). The
 * request must carry CRON_SECRET, so nobody else can send mail through this. */
function doPost(e) {
  const out = function (obj) {
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
  };
  try {
    const secret = PropertiesService.getScriptProperties().getProperty('CRON_SECRET');
    const req = JSON.parse(e.postData.contents);
    if (!secret || req.secret !== secret.trim()) return out({ ok: false, error: 'not allowed' });
    if (!req.to || !req.subject || !req.body) return out({ ok: false, error: 'missing fields' });
    GmailApp.sendEmail(req.to, req.subject, req.body, { name: 'CareKagaz' });
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}
