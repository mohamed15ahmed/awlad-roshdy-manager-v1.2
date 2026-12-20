import { h, mount, toast, ICONS } from "../utils.js";
import { t } from "../i18n.js";
import {
  isSetupComplete, setupAdmin, login, createRecoveryKey, confirmRecoveryKey, beginSession,
  resetPasswordWithRecoveryKey, verifyCurrentPassword, getRegisteredEmail, grantEmailReset, resetPasswordAfterEmail,
} from "../auth.js";
import {
  isEmailResetConfigured, maskEmail, requestCode, verifyCode, describeError, RESEND_COOLDOWN_S,
} from "../email-reset.js";
import { openSheet, closeSheet } from "./ui-helpers.js";

export async function renderAuthScreen(container, onSuccess) {
  const setupDone = await isSetupComplete();
  mount(container, setupDone ? loginForm(container, onSuccess) : setupForm(container, onSuccess));
}

function logoBlock() {
  return h("div", { class: "auth-logo" }, [
    h("img", { attrs: { src: "icons/icon-192.png", alt: "" } }),
    h("strong", {}, t("app_name") + " " + t("app_manager")),
    h("span", {}, t("tagline")),
  ]);
}

function pwField(id, labelKey, autocomplete) {
  const input = h("input", { attrs: { type: "password", id, autocomplete, required: true, minlength: 8 } });
  const toggle = h("button", {
    attrs: { type: "button", "aria-label": "إظهار كلمة المرور" },
    trustedHtml: ICONS.eye,
    on: { click: () => {
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      toggle.innerHTML = showing ? ICONS.eye : ICONS.eyeOff;
    } },
  });
  const field = h("div", { class: "form-field" }, [
    h("label", { attrs: { for: id } }, t(labelKey)),
    h("div", { class: "pw-wrap" }, [input, toggle]),
  ]);
  return { field, input };
}

// ---------------------------------------------------------------
// Recovery key display (shared by setup, reset, and "create key later")
// ---------------------------------------------------------------
function recoveryKeyContent(key, onConfirmed, { inSheet = false } = {}) {
  const confirmBox = h("input", { attrs: { type: "checkbox", id: "rk-confirm" } });
  const continueBtn = h("button", { class: "btn btn-primary", attrs: { type: "button", disabled: true }, on: { click: async () => { await confirmRecoveryKey(); onConfirmed(); } } }, "متابعة");
  confirmBox.addEventListener("change", () => { continueBtn.disabled = !confirmBox.checked; });

  const copyBtn = h("button", {
    class: "btn btn-outline", attrs: { type: "button" },
    on: { click: async () => {
      try { await navigator.clipboard.writeText(key); toast("تم نسخ المفتاح", "success"); }
      catch { toast("انسخه يدوياً أو صوّر الشاشة", "warning"); }
    } },
  }, "نسخ المفتاح");

  return h("div", {}, [
    h("h2", { style: { fontSize: "17px", margin: "0 0 6px", textAlign: inSheet ? "start" : "center" } }, "🔑 مفتاح استرجاع كلمة المرور"),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 12px", lineHeight: "1.7" } },
      "ده المفتاح الوحيد اللي يخليك تدخل التطبيق لو نسيت كلمة المرور. اكتبه على ورقة واحتفظ بيها في مكان آمن، أو صوّر الشاشة وابعتها لنفسك. مش هيظهر تاني."),
    h("div", { class: "recovery-key", attrs: { dir: "ltr" } }, key),
    h("div", { class: "banner warning" }, "أي حد معاه المفتاح ده يقدر يغيّر كلمة المرور — متشاركوش مع حد."),
    copyBtn,
    h("div", { class: "form-field checkbox-row", style: { margin: "14px 0" } }, [confirmBox, h("label", { attrs: { for: "rk-confirm" } }, "كتبت المفتاح وحفظته في مكان آمن")]),
    continueBtn,
  ]);
}

/** Used from the dashboard / settings for accounts that don't have a key yet (or want a new one). */
export function showRecoveryKeySheet({ requirePassword = true, onDone } = {}) {
  const err = h("div", { class: "banner error", style: { display: "none" } });
  const pw = h("input", { attrs: { type: "password", autocomplete: "current-password", placeholder: "كلمة المرور الحالية" } });

  const askPassword = h("div", {}, [
    h("h2", {}, "إنشاء مفتاح استرجاع"),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 12px" } }, "للتأكيد، اكتب كلمة المرور الحالية. لو كان عندك مفتاح قديم، هيتلغي ويتبدل بالجديد."),
    err,
    h("div", { class: "form-field" }, [pw]),
    h("button", { class: "btn btn-primary", attrs: { type: "button" }, on: { click: async (e) => {
      err.style.display = "none";
      e.target.disabled = true;
      try {
        if (!(await verifyCurrentPassword(pw.value))) { err.textContent = t("err_invalid_password"); err.style.display = "flex"; return; }
        await showKey();
      } finally { e.target.disabled = false; }
    } } }, "إنشاء المفتاح"),
  ]);

  async function showKey() {
    const key = await createRecoveryKey();
    openSheet(recoveryKeyContent(key, () => { closeSheet(); toast(t("saved_success"), "success"); onDone?.(); }, { inSheet: true }));
  }

  if (requirePassword) openSheet(askPassword);
  else showKey();
}

// ---------------------------------------------------------------
// First run: create the admin account
// ---------------------------------------------------------------
function setupForm(container, onSuccess) {
  const emailField = h("input", { attrs: { type: "email", required: true, autocomplete: "email" } });
  const pw1 = pwField("setup-pw1", "password", "new-password");
  const pw2 = pwField("setup-pw2", "confirm_password", "new-password");
  const errorBanner = h("div", { class: "banner error", style: { display: "none" } });
  const submitBtn = h("button", { class: "btn btn-primary", attrs: { type: "submit" } }, t("setup_btn"));

  function showErr(msg) { errorBanner.textContent = msg; errorBanner.style.display = "flex"; }

  const form = h("form", { class: "auth-card", on: { submit: async (e) => {
    e.preventDefault();
    errorBanner.style.display = "none";
    const email = emailField.value.trim();
    const p1 = pw1.input.value, p2 = pw2.input.value;
    if (!/^\S+@\S+\.\S+$/.test(email)) return showErr(t("err_invalid_email"));
    if (p1.length < 8) return showErr(t("weak_password"));
    if (p1 !== p2) return showErr(t("passwords_no_match"));

    submitBtn.disabled = true;
    try {
      const key = await setupAdmin(email, p1);
      // Show the recovery key BEFORE letting the user into the app.
      const enter = async () => { await beginSession(); onSuccess(); };
      mount(container, h("div", { class: "auth-wrap" }, h("div", { class: "auth-card" }, recoveryKeyContent(key, enter))));
    } catch (err) {
      console.error(err);
      showErr(t("err_generic"));
      submitBtn.disabled = false;
    }
  } } }, [
    logoBlock(),
    h("h1", { style: { fontSize: "17px", margin: "0 0 4px" } }, t("setup_title")),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 16px" } }, t("setup_desc")),
    errorBanner,
    h("div", { class: "form-field" }, [h("label", {}, t("email")), emailField,
      h("div", { style: { fontSize: "11.5px", color: "var(--c-text-muted)", marginTop: "4px" } }, "اكتب إيميل حقيقي تقدر تفتحه — هيوصلك عليه كود استرجاع كلمة المرور.")]),
    pw1.field,
    pw2.field,
    submitBtn,
  ]);
  return h("div", { class: "auth-wrap" }, form);
}

// ---------------------------------------------------------------
// Login
// ---------------------------------------------------------------
function loginForm(container, onSuccess) {
  const emailField = h("input", { attrs: { type: "email", required: true, autocomplete: "email" } });
  // الإيميل المسجّل بيتملى لوحده — الباسورد بس هو اللي بيتكتب، وده
  // بيحصل مرة واحدة وبعدها الدخول بيبقى مباشر على الجهاز ده.
  getRegisteredEmail().then((email) => { if (email && !emailField.value) emailField.value = email; }).catch(() => {});
  const pw = pwField("login-pw", "password", "current-password");
  const errorBanner = h("div", { class: "banner error", style: { display: "none" } });
  const submitBtn = h("button", { class: "btn btn-primary", attrs: { type: "submit" } }, [h("span", {}, t("login_btn"))]);

  function showErr(msg) { errorBanner.textContent = msg; errorBanner.style.display = "flex"; }

  const form = h("form", { class: "auth-card", on: { submit: async (e) => {
    e.preventDefault();
    errorBanner.style.display = "none";
    submitBtn.disabled = true;
    const spinner = h("span", { class: "spinner" });
    submitBtn.appendChild(spinner);
    try {
      const res = await login(emailField.value, pw.input.value);
      if (res.ok) { onSuccess(); return; }
      if (res.code === "locked") showErr(`${t("err_locked")} (${res.secondsLeft}s)`);
      else if (res.code === "unauthorized") showErr(t("err_unauthorized"));
      else showErr(t("err_invalid_password"));
    } catch {
      showErr(t("err_generic"));
    } finally {
      submitBtn.disabled = false;
      spinner.remove();
    }
  } } }, [
    logoBlock(),
    h("h1", { style: { fontSize: "17px", margin: "0 0 14px", textAlign: "center" } }, t("login_title")),
    errorBanner,
    h("div", { class: "form-field" }, [h("label", {}, t("email")), emailField]),
    pw.field,
    h("div", { style: { fontSize: "11.5px", color: "var(--c-text-muted)", margin: "0 0 10px", lineHeight: "1.7" } },
      "هتفضل مسجّل دخول على الجهاز ده، ومش هيطلب منك الإيميل والباسورد كل مرة."),
    submitBtn,
    h("button", { class: "btn btn-text", style: { width: "100%", marginTop: "6px" }, attrs: { type: "button" },
      on: { click: () => showForgot(container, onSuccess) } }, "نسيت كلمة المرور؟"),
  ]);
  return h("div", { class: "auth-wrap" }, form);
}

// ---------------------------------------------------------------
// Forgot password → recovery key
// ---------------------------------------------------------------
function keyResetForm(container, onSuccess, { emailAvailable = false } = {}) {
  const keyInput = h("input", { attrs: { type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX", dir: "ltr", required: true } });
  const pw1 = pwField("rec-pw1", "password", "new-password");
  const pw2 = pwField("rec-pw2", "confirm_password", "new-password");
  const errorBanner = h("div", { class: "banner error", style: { display: "none" } });
  const submitBtn = h("button", { class: "btn btn-primary", attrs: { type: "submit" } }, "تغيير كلمة المرور");
  function showErr(msg) { errorBanner.textContent = msg; errorBanner.style.display = "flex"; }

  const form = h("form", { class: "auth-card", on: { submit: async (e) => {
    e.preventDefault();
    errorBanner.style.display = "none";
    if (pw1.input.value.length < 8) return showErr(t("weak_password"));
    if (pw1.input.value !== pw2.input.value) return showErr(t("passwords_no_match"));
    submitBtn.disabled = true;
    try {
      const res = await resetPasswordWithRecoveryKey(keyInput.value, pw1.input.value);
      if (res.ok) {
        toast("تم تغيير كلمة المرور ✓", "success");
        mount(container, h("div", { class: "auth-wrap" }, h("div", { class: "auth-card" }, [
          h("div", { class: "banner success" }, "تم تغيير كلمة المرور. ده مفتاح الاسترجاع الجديد — المفتاح القديم اتلغى."),
          recoveryKeyContent(res.newKey, async () => { await beginSession(); onSuccess(); }),
        ])));
        return;
      }
      if (res.code === "locked") showErr(`${t("err_locked")} (${res.secondsLeft}s)`);
      else if (res.code === "no_key") showErr("مفيش مفتاح استرجاع متسجّل على الجهاز ده، فمقدرش أساعدك هنا.");
      else showErr("مفتاح الاسترجاع غير صحيح");
    } catch (err) {
      console.error(err);
      showErr(t("err_generic"));
    } finally { submitBtn.disabled = false; }
  } } }, [
    logoBlock(),
    h("h1", { style: { fontSize: "17px", margin: "0 0 4px", textAlign: "center" } }, "استرجاع كلمة المرور"),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 14px", textAlign: "center" } }, "اكتب مفتاح الاسترجاع اللي حفظته، وبعدها اختار كلمة مرور جديدة."),
    errorBanner,
    h("div", { class: "form-field" }, [h("label", {}, "مفتاح الاسترجاع"), keyInput]),
    pw1.field, pw2.field,
    submitBtn,
    emailAvailable ? h("button", { class: "btn btn-text", style: { width: "100%", marginTop: "6px" }, attrs: { type: "button" },
      on: { click: () => showForgot(container, onSuccess) } }, "أو استخدم كود الإيميل") : null,
    h("button", { class: "btn btn-text", style: { width: "100%", marginTop: "6px" }, attrs: { type: "button" },
      on: { click: () => mount(container, loginForm(container, onSuccess)) } }, "رجوع لتسجيل الدخول"),
  ]);
  return h("div", { class: "auth-wrap" }, form);
}

// ---------------------------------------------------------------
// Forgot password: choose email code (if enabled) or recovery key
// ---------------------------------------------------------------
async function showForgot(container, onSuccess) {
  if (!isEmailResetConfigured()) {
    mount(container, keyResetForm(container, onSuccess, { emailAvailable: false }));
    return;
  }
  const email = await getRegisteredEmail();
  mount(container, emailSendStep(container, onSuccess, email));
}

function authCard(children) { return h("div", { class: "auth-wrap" }, h("div", { class: "auth-card" }, [logoBlock(), ...children])); }

function emailSendStep(container, onSuccess, email, notice) {
  const err = h("div", { class: "banner error", style: { display: notice ? "flex" : "none" } }, notice || "");
  const sendBtn = h("button", { class: "btn btn-primary", attrs: { type: "button" } }, "إرسال الكود لإيميلي");
  sendBtn.addEventListener("click", async () => {
    err.style.display = "none"; sendBtn.disabled = true;
    const spinner = h("span", { class: "spinner" }); sendBtn.appendChild(spinner);
    const res = await requestCode(email);
    spinner.remove(); sendBtn.disabled = false;
    if (res && res.ok) { mount(container, emailCodeStep(container, onSuccess, email)); return; }
    err.textContent = describeError(res); err.style.display = "flex";
  });
  return authCard([
    h("h1", { style: { fontSize: "17px", margin: "0 0 6px", textAlign: "center" } }, "استرجاع كلمة المرور"),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 14px", textAlign: "center", lineHeight: "1.7" } },
      "هنبعت كود من 6 أرقام على الإيميل المسجّل:"),
    h("div", { class: "recovery-key", attrs: { dir: "ltr" }, style: { fontSize: "16px", letterSpacing: "0" } }, maskEmail(email)),
    err,
    sendBtn,
    h("button", { class: "btn btn-text", style: { width: "100%", marginTop: "6px" }, attrs: { type: "button" },
      on: { click: () => mount(container, keyResetForm(container, onSuccess, { emailAvailable: true })) } }, "عندي مفتاح الاسترجاع"),
    h("button", { class: "btn btn-text", style: { width: "100%" }, attrs: { type: "button" },
      on: { click: () => mount(container, loginForm(container, onSuccess)) } }, "رجوع لتسجيل الدخول"),
  ]);
}

function emailCodeStep(container, onSuccess, email) {
  const codeInput = h("input", { attrs: { type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 8, placeholder: "000000", dir: "ltr", required: true },
    style: { textAlign: "center", fontSize: "22px", letterSpacing: "6px" } });
  const err = h("div", { class: "banner error", style: { display: "none" } });
  const info = h("div", { class: "banner success" }, `اتبعت الكود على ${maskEmail(email)} — لو مش لاقيه شوف الـ Spam. صالح 10 دقايق.`);
  const verifyBtn = h("button", { class: "btn btn-primary", attrs: { type: "submit" } }, "تأكيد الكود");
  const resendBtn = h("button", { class: "btn btn-text", style: { width: "100%", marginTop: "6px" }, attrs: { type: "button", disabled: true } }, "");

  let left = RESEND_COOLDOWN_S;
  const tick = () => {
    resendBtn.textContent = left > 0 ? `إعادة إرسال الكود (${left})` : "إعادة إرسال الكود";
    resendBtn.disabled = left > 0;
  };
  tick();
  const timer = setInterval(() => {
    if (!resendBtn.isConnected) { clearInterval(timer); return; }
    if (left > 0) { left -= 1; tick(); }
  }, 1000);

  resendBtn.addEventListener("click", async () => {
    err.style.display = "none"; resendBtn.disabled = true;
    const res = await requestCode(email);
    if (res && res.ok) { left = RESEND_COOLDOWN_S; info.textContent = "اتبعت كود جديد."; codeInput.value = ""; tick(); return; }
    err.textContent = describeError(res); err.style.display = "flex"; left = 0; tick();
  });

  const form = h("form", { class: "auth-card", on: { submit: async (e) => {
    e.preventDefault();
    err.style.display = "none";
    const code = codeInput.value.replace(/\D/g, "");
    if (code.length !== 6) { err.textContent = "اكتب الكود المكوّن من 6 أرقام."; err.style.display = "flex"; return; }
    verifyBtn.disabled = true;
    const spinner = h("span", { class: "spinner" }); verifyBtn.appendChild(spinner);
    const res = await verifyCode(email, code);
    spinner.remove(); verifyBtn.disabled = false;
    if (res && res.ok) { clearInterval(timer); grantEmailReset(); mount(container, emailNewPasswordStep(container, onSuccess)); return; }
    err.textContent = describeError(res); err.style.display = "flex";
  } } }, [
    logoBlock(),
    h("h1", { style: { fontSize: "17px", margin: "0 0 10px", textAlign: "center" } }, "اكتب الكود"),
    info, err,
    h("div", { class: "form-field" }, [codeInput]),
    verifyBtn, resendBtn,
    h("button", { class: "btn btn-text", style: { width: "100%" }, attrs: { type: "button" },
      on: { click: () => { clearInterval(timer); mount(container, loginForm(container, onSuccess)); } } }, "رجوع لتسجيل الدخول"),
  ]);
  return h("div", { class: "auth-wrap" }, form);
}

function emailNewPasswordStep(container, onSuccess) {
  const pw1 = pwField("em-pw1", "password", "new-password");
  const pw2 = pwField("em-pw2", "confirm_password", "new-password");
  const err = h("div", { class: "banner error", style: { display: "none" } });
  const submitBtn = h("button", { class: "btn btn-primary", attrs: { type: "submit" } }, "حفظ كلمة المرور الجديدة");
  const fail = (m) => { err.textContent = m; err.style.display = "flex"; };

  const form = h("form", { class: "auth-card", on: { submit: async (e) => {
    e.preventDefault();
    err.style.display = "none";
    if (pw1.input.value.length < 8) return fail(t("weak_password"));
    if (pw1.input.value !== pw2.input.value) return fail(t("passwords_no_match"));
    submitBtn.disabled = true;
    try {
      const res = await resetPasswordAfterEmail(pw1.input.value);
      if (!res.ok) { fail("انتهت صلاحية التأكيد. ابدأ من الأول."); setTimeout(() => showForgot(container, onSuccess), 1500); return; }
      toast("تم تغيير كلمة المرور ✓", "success");
      mount(container, h("div", { class: "auth-wrap" }, h("div", { class: "auth-card" }, [
        h("div", { class: "banner success" }, "تم تغيير كلمة المرور. ده مفتاح استرجاع جديد — احتفظ بيه."),
        recoveryKeyContent(res.newKey, async () => { await beginSession(); onSuccess(); }),
      ])));
    } catch (e2) { console.error(e2); fail(t("err_generic")); submitBtn.disabled = false; }
  } } }, [
    logoBlock(),
    h("div", { class: "banner success" }, "✓ تم التأكد من الكود"),
    h("h1", { style: { fontSize: "17px", margin: "0 0 10px", textAlign: "center" } }, "اختار كلمة مرور جديدة"),
    err, pw1.field, pw2.field, submitBtn,
  ]);
  return h("div", { class: "auth-wrap" }, form);
}
