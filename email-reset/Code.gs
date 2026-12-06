/**
 * أولاد رشدي Manager — خدمة إرسال كود استرجاع كلمة المرور بالإيميل
 * (Google Apps Script — بتشتغل على حساب Gmail بتاع صاحب المحل، ومجانية)
 *
 * بتعمل 3 حاجات بس:
 *   ping    → بتتأكد إن الخدمة شغالة ومظبوطة
 *   request → بتبعت كود من 6 أرقام للإيميل المسجّل
 *   verify  → بتتأكد من الكود اللي اتكتب
 *
 * الحماية:
 *  - مبتبعتش إلا لإيميل مكتوب في ALLOWED_EMAILS (Script Properties) — يعني مستحيل حد
 *    يستخدمها يبعت رسائل لعناوين تانية من حسابك.
 *  - الكود صالح 10 دقايق، وبيتستخدم مرة واحدة، و5 محاولات بس لكل كود.
 *  - أقصى 3 طلبات كود في الساعة، وفاصل 45 ثانية بين كل طلب.
 *  - الكود مبيتخزنش نصاً، بيتخزن Hash بس.
 *
 * خطوات التفعيل في: SETUP-AR.md
 */

var CODE_TTL_MS = 10 * 60 * 1000;
var MAX_REQUESTS_PER_HOUR = 3;
var MIN_REQUEST_GAP_MS = 45 * 1000;
var MAX_ATTEMPTS = 5;

function doGet(e) {
  // Health check, or a GET fallback for browsers/networks where the POST can't be read.
  var p = (e && e.parameter) || {};
  if (!p.action) return json_({ ok: true, service: 'awlad-roshdy-reset' });
  return handle_(p);
}

function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'bad_request' }); }
  return handle_(body);
}

function handle_(body) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (err) { return json_({ ok: false, error: 'busy' }); }
  try {
    var action = String(body.action || '');

    if (action === 'ping') return json_({ ok: true, configured: allowed_().length > 0 });

    var email = normalizeEmail_(body.email);
    if (!email || allowed_().indexOf(email) === -1) return json_({ ok: false, error: 'not_allowed' });

    if (action === 'request') return requestCode_(email);
    if (action === 'verify') return verifyCode_(email, String(body.code || ''));
    return json_({ ok: false, error: 'bad_request' });
  } catch (err) {
    return json_({ ok: false, error: 'server_error' });
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------

function requestCode_(email) {
  var now = Date.now();
  var st = load_(email);
  var recent = (st.reqs || []).filter(function (t) { return now - t < 3600000; });

  if (recent.length >= MAX_REQUESTS_PER_HOUR) return json_({ ok: false, error: 'rate_limited' });
  var last = recent.length ? recent[recent.length - 1] : 0;
  if (last && now - last < MIN_REQUEST_GAP_MS) {
    return json_({ ok: false, error: 'too_soon', retryAfter: Math.ceil((MIN_REQUEST_GAP_MS - (now - last)) / 1000) });
  }

  var code = newCode_();
  var salt = Utilities.getUuid();
  var before = st;
  st = { reqs: recent.concat([now]), salt: salt, codeHash: hash_(salt, code), expires: now + CODE_TTL_MS, attempts: 0 };
  save_(email, st);

  try {
    MailApp.sendEmail({
      to: email,
      name: 'أولاد رشدي Manager',
      subject: 'كود استرجاع كلمة المرور: ' + code,
      body: 'كود استرجاع كلمة المرور لتطبيق أولاد رشدي Manager:\n\n' + code +
            '\n\nالكود صالح لمدة 10 دقائق ويُستخدم مرة واحدة.\n' +
            'لو أنت ما طلبتش الكود ده، تجاهل الرسالة ومتشاركوش مع حد.'
    });
  } catch (err) {
    save_(email, before); // a failed send must not count against the user's limits
    return json_({ ok: false, error: 'mail_failed' });
  }
  return json_({ ok: true, expiresIn: Math.round(CODE_TTL_MS / 1000) });
}

function verifyCode_(email, code) {
  var now = Date.now();
  var st = load_(email);
  if (!st.codeHash) return json_({ ok: false, error: 'no_code' });
  if (now > st.expires) { clearCode_(email, st); return json_({ ok: false, error: 'expired' }); }
  if (st.attempts >= MAX_ATTEMPTS) return json_({ ok: false, error: 'locked' });

  st.attempts += 1;
  var good = safeEqual_(hash_(st.salt, String(code).replace(/\s+/g, '')), st.codeHash);
  if (good) {
    clearCode_(email, st); // single use
    return json_({ ok: true });
  }
  save_(email, st);
  return json_({ ok: false, error: 'invalid', attemptsLeft: Math.max(0, MAX_ATTEMPTS - st.attempts) });
}

// ---------------------------------------------------------------
// helpers

function allowed_() {
  var raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '';
  return raw.split(',').map(normalizeEmail_).filter(function (x) { return !!x; });
}
function normalizeEmail_(s) { return String(s || '').trim().toLowerCase(); }

function newCode_() {
  var hex = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var n = parseInt(hex, 16) % 1000000;
  return ('000000' + n).slice(-6);
}
function hash_(salt, code) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + code, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}
function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function key_(email) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email, Utilities.Charset.UTF_8);
  return 'st_' + Utilities.base64EncodeWebSafe(bytes).slice(0, 24);
}
function load_(email) {
  var raw = PropertiesService.getScriptProperties().getProperty(key_(email));
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}
function save_(email, st) { PropertiesService.getScriptProperties().setProperty(key_(email), JSON.stringify(st)); }
function clearCode_(email, st) {
  save_(email, { reqs: st.reqs || [] }); // keep rate-limit history, drop the code
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
