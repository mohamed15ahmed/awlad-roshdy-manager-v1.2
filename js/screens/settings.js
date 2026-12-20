import { h, mount, toast, bytesToSize, formatDateDisplay, ICONS } from "../utils.js";
import { t, getLanguage, setLanguage } from "../i18n.js";
import { getSetting, setSetting, estimateStorageUsage } from "../db.js";
import { logout, hasRecoveryKey, verifyCurrentPassword, getAutoLockMinutes, setAutoLockMinutes, changeEmail } from "../auth.js";
import { isEmailResetConfigured, pingService, maskEmail, describeError } from "../email-reset.js";
import { hashPassword } from "../security.js";
import { importBackup, getBackupStatus } from "../backup.js";
import { getCloudStatus, cloudSignIn, cloudSignUp, cloudUnlink, cloudPasswordReset, syncNow } from "../cloud.js";
import { openConfirmSheet, openSheet, closeSheet } from "./ui-helpers.js";
import { startBackupFlow } from "./backup-ui.js";
import { showRecoveryKeySheet } from "./auth.js";

export async function renderSettingsScreen(container, navigate, onLogout, renderShell, onAutoLockChanged) {
  const [admin, theme, storageEst, backup, recoveryOk, lockMin, persisted, cloud] = await Promise.all([
    getSetting("admin_account"), getSetting("theme", "light"), estimateStorageUsage(), getBackupStatus(),
    hasRecoveryKey(), getAutoLockMinutes(),
    (navigator.storage && navigator.storage.persisted) ? navigator.storage.persisted() : Promise.resolve(false),
    getCloudStatus(),
  ]);
  const redraw = () => renderSettingsScreen(container, navigate, onLogout, renderShell, onAutoLockChanged);

  // ---- import ----
  const importInput = h("input", { attrs: { type: "file", accept: ".zip,.json,application/zip,application/json", class: "sr-only" } });
  importInput.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const progress = h("p", { style: { fontSize: "13px", color: "var(--c-text-muted)" } }, "جاري قراءة النسخة الاحتياطية...");
    openSheet(h("div", {}, [h("h2", {}, "استيراد نسخة احتياطية"), progress]));
    try {
      const r = await importBackup(f);
      const lines = [
        `شركات جديدة: ${r.companiesAdded}، شركات اتحدّثت: ${r.companiesUpdated}`,
        `فواتير جديدة: ${r.invoicesAdded}، فواتير اتحدّثت: ${r.invoicesUpdated}`,
        `بدون تغيير (عندك نسخة أحدث أو مطابقة): ${r.unchanged}`,
      ];
      if (r.filesSkipped) lines.push(`ملفات اتخطّت لأنها غير صالحة: ${r.filesSkipped}`);
      if (r.invalid) lines.push(`سجلات غير صالحة اتجاهلت: ${r.invalid}`);
      openSheet(h("div", {}, [
        h("h2", {}, "تم الاستيراد ✓"),
        ...lines.map((l) => h("p", { style: { fontSize: "13px", margin: "0 0 6px" } }, l)),
        h("p", { style: { fontSize: "12px", color: "var(--c-text-muted)" } }, "الاستيراد بيدمج البيانات ومبيمسحش حاجة موجودة عندك."),
        h("button", { class: "btn btn-primary", attrs: { type: "button" }, style: { marginTop: "10px" }, on: { click: () => { closeSheet(); redraw(); } } }, "تمام"),
      ]));
    } catch (err) {
      closeSheet();
      toast(err.message || t("err_generic"), "error");
    }
  });

  // ---- pieces ----
  const backupStatusText = backup.lastBackup
    ? `آخر نسخة: ${formatDateDisplay(backup.lastBackup)}${backup.changesSince ? ` — ${backup.changesSince} تعديل جديد بعدها` : " — لا تعديلات جديدة"}`
    : "لم تُحفظ أي نسخة احتياطية بعد";

  const lockSelect = h("select", { style: { width: "auto", padding: "7px 10px" } }, [
    [0, "إيقاف"], [5, "5 دقائق"], [15, "15 دقيقة"], [30, "30 دقيقة"],
  ].map(([v, label]) => h("option", { attrs: { value: String(v), selected: Number(lockMin) === v ? true : null } }, label)));
  lockSelect.addEventListener("change", async () => { await setAutoLockMinutes(lockSelect.value); onAutoLockChanged?.(); toast(t("saved_success"), "success"); });

  const usagePct = storageEst.quota ? Math.min(100, Math.round((storageEst.usage / storageEst.quota) * 100)) : 0;


  // ---- cloud sync section ----
  function cloudSection() {
    if (!cloud.configured) {
      return h("div", { class: "settings-group" }, [
        h("h2", {}, "المزامنة السحابية (أكتر من موبايل)"),
        h("div", { class: "banner info" },
          "غير مفعّلة في النسخة دي. البيانات محفوظة على الجهاز ده بس، وكل موبايل له بياناته لوحده. " +
          "لتفعيلها: اعمل مشروع Firebase مجاني والصق بياناته في js/cloud-config.js — الخطوات بالعربي في ملف SETUP-CLOUD-AR.md. " +
          "بعدها اربط كل موبايل بنفس الإيميل والباسورد مرة واحدة، والبيانات هتتزامن لوحدها."),
      ]);
    }
    if (!cloud.linked) {
      return h("div", { class: "settings-group" }, [
        h("h2", {}, "المزامنة السحابية (أكتر من موبايل)"),
        h("div", { class: "banner warning" },
          "المزامنة مفعّلة لكن الجهاز ده لسه مش مربوط بحساب. اربطه مرة واحدة بس، وبعدها كل حاجة هتتزامن تلقائياً ومش هيطلب منك حاجة تاني."),
        h("button", { class: "btn btn-primary", attrs: { type: "button" },
          on: { click: () => openCloudLink(admin?.email, redraw) } }, "ربط هذا الجهاز بحساب المزامنة"),
        h("p", { class: "hint-text" },
          "على أول موبايل اختار «إنشاء الحساب»، وعلى أي موبايل تاني اختار «ربط الحساب» بنفس الإيميل والباسورد بالظبط."),
      ]);
    }
    const statusLines = [
      `مربوط بالحساب: ${cloud.email}`,
      cloud.lastSync ? `آخر مزامنة ناجحة: ${formatDateDisplay(cloud.lastSync)}` : "لسه ما حصلتش مزامنة ناجحة",
      cloud.pending ? `${cloud.pending} سجل لسه ما اتزامنش (هيتزامن لوحده لما النت يرجع)` : "كل البيانات متزامنة ✓",
    ];
    return h("div", { class: "settings-group" }, [
      h("h2", {}, "المزامنة السحابية (أكتر من موبايل)"),
      h("div", { class: cloud.lastError ? "banner warning" : "banner success" },
        cloud.lastError ? `آخر محاولة مزامنة فشلت: ${cloud.lastError}` : statusLines.join(" — ")),
      h("div", { class: "btn-row" }, [
        h("button", { class: "btn btn-primary", attrs: { type: "button" }, on: { click: async (e) => {
          e.target.disabled = true; e.target.textContent = "جارِ المزامنة...";
          const r = await syncNow();
          toast(r.ok ? `تمت المزامنة ✓ (اترفع ${r.pushed}، نزل ${r.pulled})` : `ما تمتش المزامنة: ${r.reason}`, r.ok ? "success" : "warning", 6000);
          redraw();
        } } }, "مزامنة الآن"),
        h("button", { class: "btn btn-outline", attrs: { type: "button" }, on: { click: async () => {
          const ok = await openConfirmSheet("فصل الجهاز ده عن حساب المزامنة؟ البيانات اللي على الجهاز هتفضل زي ما هي، بس مش هتتزامن لحد ما تربطه تاني.", { danger: false, confirmLabel: "فصل" });
          if (ok) { await cloudUnlink(); toast("تم فصل الجهاز عن المزامنة", "info"); redraw(); }
        } } }, "فصل الجهاز"),
      ]),
      h("p", { class: "hint-text" }, statusLines.join(" · ")),
    ]);
  }

  // ---- install-to-home-screen section ----
  function installSection() {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
    if (standalone) {
      return h("div", { class: "settings-group" }, [
        h("h2", {}, "تثبيت التطبيق"),
        h("div", { class: "banner success" }, "التطبيق مثبّت على الشاشة الرئيسية ✓ — افتحه من الأيقونة على طول."),
      ]);
    }
    const btn = h("button", { class: "btn btn-primary", attrs: { type: "button" }, on: { click: async () => {
      const promptEvent = window.__installPrompt;
      if (promptEvent) {
        promptEvent.prompt();
        const choice = await promptEvent.userChoice.catch(() => null);
        if (choice?.outcome === "accepted") { window.__installPrompt = null; toast("تم تثبيت التطبيق ✓", "success"); redraw(); }
      } else {
        toast("من قائمة المتصفح (⋮) اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية». على آيفون: زر المشاركة ← «إضافة إلى الشاشة الرئيسية».", "info", 9000);
      }
    } } }, "تثبيت التطبيق على الشاشة الرئيسية");
    return h("div", { class: "settings-group" }, [
      h("h2", {}, "تثبيت التطبيق"),
      btn,
      h("p", { class: "hint-text" },
        "التثبيت بيخليه يفتح زي أي تطبيق عادي من أيقونته، وبيحمي البيانات من المسح التلقائي. افتحه دايماً من نفس اللينك/الأيقونة — البيانات مربوطة باللينك."),
    ]);
  }

  const node = h("div", {}, [
    h("div", { class: "screen-title-bar" }, [h("h1", {}, t("settings_title"))]),

    // ---- BACKUP (most important section) ----
    h("div", { class: "settings-group" }, [
      h("h2", {}, "النسخ الاحتياطي"),
      h("div", { class: backup.needsBackup ? "banner warning" : "banner info" }, backupStatusText),
      h("button", { class: "btn btn-primary", attrs: { type: "button" }, style: { marginBottom: "8px" },
        on: { click: () => startBackupFlow({ onDone: redraw }) } }, "حفظ نسخة احتياطية كاملة (مع الصور)"),
      h("div", { class: "btn-row" }, [
        h("button", { class: "btn btn-outline", attrs: { type: "button" }, on: { click: () => startBackupFlow({ includeFiles: false, onDone: redraw }) } }, "بيانات فقط (أخف)"),
        h("button", { class: "btn btn-outline", attrs: { type: "button" }, on: { click: () => importInput.click() } }, t("import_backup")),
      ]),
      importInput,
      h("p", { class: "hint-text" }, "النسخة ملف ZIP عادي فيه صور فواتيرك الأصلية. احفظها على Google Drive أو ابعتها لنفسك — مش على نفس الموبايل."),
    ]),

    // ---- ACCOUNT ----
    h("div", { class: "settings-group" }, [
      h("h2", {}, t("account")),
      h("div", { class: "settings-row", style: { cursor: "pointer" }, on: { click: () => openChangeEmail(admin, redraw) } }, [
        h("div", {}, [h("div", {}, t("email")), h("div", { class: "sub" }, "اضغط لتغيير الإيميل")]),
        h("span", { style: { color: "var(--c-text-muted)", direction: "ltr" } }, admin?.email || "—"),
      ]),
      h("div", { class: "settings-row", style: { cursor: "pointer" }, on: { click: openChangePassword } }, [h("span", {}, t("change_password")), chevron()]),
      h("div", { class: "settings-row", style: { cursor: "pointer" }, on: { click: () => showRecoveryKeySheet({ requirePassword: true, onDone: redraw }) } }, [
        h("div", {}, [h("div", {}, "مفتاح استرجاع كلمة المرور"), h("div", { class: "sub" }, recoveryOk ? "✓ مفعّل — اضغط لإنشاء مفتاح جديد" : "⚠ غير مفعّل — اضغط للإنشاء")]),
        chevron(),
      ]),
      h("div", { class: "settings-row", style: { cursor: "pointer", color: "var(--c-error)" }, on: { click: async () => {
        const ok = await openConfirmSheet("تسجيل الخروج؟ هتحتاج تكتب الإيميل والباسورد تاني عشان تدخل. لو عايز تدخل على طول كل مرة، ما تسجّلش خروج.", { danger: false, confirmLabel: t("logout") });
        if (ok) { await logout(); onLogout(); }
      } } }, [h("span", {}, t("logout")), chevron()]),
    ]),

    // ---- EMAIL RESET ----
    h("div", { class: "settings-group" }, [
      h("h2", {}, "استرجاع كلمة المرور بالإيميل"),
      isEmailResetConfigured()
        ? h("div", {}, [
            h("div", { class: "banner success" }, `مفعّل — الكود هيتبعت على ${maskEmail(admin?.email)}`),
            h("button", { class: "btn btn-outline", attrs: { type: "button" }, on: { click: async (e) => {
              e.target.disabled = true;
              const r = await pingService();
              e.target.disabled = false;
              if (r && r.ok && r.configured) toast("✓ الخدمة شغالة ومظبوطة", "success");
              else if (r && r.ok) toast("الخدمة شغالة لكن مفيش إيميل مضاف في ALLOWED_EMAILS", "warning");
              else toast(describeError(r), "error");
            } } }, "فحص الخدمة"),
          ])
        : h("div", { class: "banner info" }, "غير مفعّل. لو نسيت كلمة المرور هتحتاج مفتاح الاسترجاع. التفعيل: ملف email-reset/SETUP-AR.md"),
    ]),

    // ---- SECURITY ----
    h("div", { class: "settings-group" }, [
      h("h2", {}, t("security")),
      h("div", { class: "settings-row" }, [h("div", {}, [h("div", {}, "قفل تلقائي بعد عدم الاستخدام"), h("div", { class: "sub" }, "بيطلب كلمة المرور تاني")]), lockSelect]),
    ]),

    // ---- APPEARANCE ----
    h("div", { class: "settings-group" }, [
      h("h2", {}, t("appearance") + " / " + t("language")),
      toggleRow(t("dark_mode"), theme === "dark", async (val) => {
        const next = val ? "dark" : "light";
        await setSetting("theme", next);
        document.documentElement.dataset.theme = next === "dark" ? "dark" : "";
      }),
      toggleRow(t("language") + " (English)", getLanguage() === "en", async (val) => { await setLanguage(val ? "en" : "ar"); renderShell(); }),
    ]),

    // ---- STORAGE ----
    h("div", { class: "settings-group" }, [
      h("h2", {}, t("storage")),
      h("div", { class: "settings-row", style: { flexDirection: "column", alignItems: "stretch", gap: "8px" } }, [
        h("div", { style: { display: "flex", justifyContent: "space-between" } }, [
          h("span", {}, "المساحة المستخدمة"),
          h("span", { style: { color: "var(--c-text-muted)" } }, `${bytesToSize(storageEst.usage)}${storageEst.quota ? ` من ${bytesToSize(storageEst.quota)}` : ""}`),
        ]),
        storageEst.quota ? h("div", { class: "progress-bar" }, [h("div", { style: { width: Math.max(2, usagePct) + "%", background: usagePct > 80 ? "var(--c-error)" : "var(--c-primary)" } })]) : null,
      ]),
      h("div", { class: "settings-row" }, [
        h("div", {}, [h("div", {}, "حماية البيانات من المسح التلقائي"), h("div", { class: "sub" }, persisted ? "✓ مفعّلة" : "غير مفعّلة — ثبّت التطبيق على الشاشة الرئيسية")]),
        persisted ? null : h("button", { class: "link-btn", attrs: { type: "button" }, on: { click: async () => {
          const ok = navigator.storage?.persist ? await navigator.storage.persist() : false;
          await setSetting("storage_persisted", ok);
          toast(ok ? "تم تفعيل الحماية ✓" : "المتصفح رفض الطلب. ثبّت التطبيق على الشاشة الرئيسية وجرب تاني.", ok ? "success" : "warning");
          redraw();
        } } }, "تفعيل"),
      ]),
      h("div", { class: "settings-row", style: { cursor: "pointer" }, on: { click: async () => {
        const ok = await openConfirmSheet("هيتمسح كاش ملفات التطبيق المؤقتة فقط (مش بياناتك ولا فواتيرك). متابعة؟", { danger: false, confirmLabel: t("clear_cache") });
        if (!ok) return;
        if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); }
        toast(t("saved_success"), "success");
      } } }, [h("span", {}, t("clear_cache")), chevron()]),
    ]),

    cloudSection(),
    installSection(),

    h("div", { class: "settings-group" }, [
      h("div", { class: "settings-row", style: { cursor: "pointer" }, on: { click: () => navigate("#/about") } }, [h("span", {}, t("about_title")), chevron()]),
      h("div", { class: "settings-row", style: { cursor: "pointer" }, on: { click: () => navigate("#/trash") } }, [h("span", {}, t("trash_title")), chevron()]),
    ]),
  ]);

  mount(container, node);
}

function chevron() {
  return h("span", { trustedHtml: ICONS.chevron, class: "rtl-flip", style: { color: "var(--c-text-muted)" } });
}

function toggleRow(label, checked, onChange) {
  const input = h("input", { attrs: { type: "checkbox", checked: checked || null } });
  input.addEventListener("change", (e) => onChange(e.target.checked));
  return h("div", { class: "settings-row" }, [h("span", {}, label), h("label", { class: "switch" }, [input, h("span", { class: "track" })])]);
}

function openChangeEmail(admin, redraw) {
  const email = h("input", { attrs: { type: "email", placeholder: "الإيميل الجديد", autocomplete: "email", dir: "ltr" } });
  const pw = h("input", { attrs: { type: "password", placeholder: "كلمة المرور الحالية", autocomplete: "current-password" } });
  const err = h("div", { class: "banner error", style: { display: "none" } });
  openSheet(h("div", {}, [
    h("h2", {}, "تغيير الإيميل المسجّل"),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 12px", lineHeight: "1.7" } },
      isEmailResetConfigured()
        ? "ده الإيميل اللي بيوصله كود الاسترجاع. لازم تضيفه كمان في ALLOWED_EMAILS جوه سكريبت Google، وإلا الكود مش هيتبعت."
        : "ده الإيميل اللي بتسجّل بيه الدخول."),
    err,
    h("div", { class: "form-field" }, [email]),
    h("div", { class: "form-field" }, [pw]),
    h("button", { class: "btn btn-primary", attrs: { type: "button" }, on: { click: async () => {
      err.style.display = "none";
      const r = await changeEmail(email.value, pw.value);
      if (!r.ok) { err.textContent = r.code === "bad_password" ? t("err_invalid_password") : t("err_invalid_email"); err.style.display = "flex"; return; }
      closeSheet(); toast(t("saved_success"), "success"); redraw();
    } } }, t("save")),
  ]));
}

function openChangePassword() {
  const curr = h("input", { attrs: { type: "password", placeholder: "كلمة المرور الحالية", autocomplete: "current-password" } });
  const next1 = h("input", { attrs: { type: "password", placeholder: "كلمة المرور الجديدة", autocomplete: "new-password" } });
  const next2 = h("input", { attrs: { type: "password", placeholder: t("confirm_password"), autocomplete: "new-password" } });
  const err = h("div", { class: "banner error", style: { display: "none" } });
  const fail = (m) => { err.textContent = m; err.style.display = "flex"; };
  openSheet(h("div", {}, [
    h("h2", {}, t("change_password")),
    err,
    h("div", { class: "form-field" }, [curr]),
    h("div", { class: "form-field" }, [next1]),
    h("div", { class: "form-field" }, [next2]),
    h("button", { class: "btn btn-primary", attrs: { type: "button" }, on: { click: async () => {
      err.style.display = "none";
      if (!(await verifyCurrentPassword(curr.value))) return fail(t("err_invalid_password"));
      if (next1.value.length < 8) return fail(t("weak_password"));
      if (next1.value !== next2.value) return fail(t("passwords_no_match"));
      const admin = await getSetting("admin_account");
      const { hash, salt, iterations } = await hashPassword(next1.value);
      await setSetting("admin_account", { ...admin, hash, salt, iterations }); // keeps the recovery key
      closeSheet();
      toast(t("saved_success"), "success");
    } } }, t("save")),
  ]));
}

// ---------------------------------------------------------------
// ربط الجهاز بحساب المزامنة (مرة واحدة بس لكل جهاز)
// ---------------------------------------------------------------
function openCloudLink(prefillEmail, redraw) {
  const email = h("input", { attrs: { type: "email", placeholder: "الإيميل", autocomplete: "email", dir: "ltr", value: prefillEmail || "" } });
  const pw = h("input", { attrs: { type: "password", placeholder: "كلمة مرور حساب المزامنة", autocomplete: "current-password" } });
  const err = h("div", { class: "banner error", style: { display: "none" } });
  const fail = (m) => { err.textContent = m; err.style.display = "flex"; };

  async function act(mode, btn) {
    err.style.display = "none";
    if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) return fail("اكتب إيميل صحيح.");
    if (pw.value.length < 6) return fail("كلمة المرور لازم 6 حروف على الأقل (ويُفضّل 8+).");
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = "جارِ الربط...";
    try {
      if (mode === "signup") await cloudSignUp(email.value, pw.value);
      else await cloudSignIn(email.value, pw.value);
      closeSheet();
      toast("تم ربط الجهاز ✓ — جارِ أول مزامنة...", "success", 6000);
      const r = await syncNow();
      toast(r.ok ? `أول مزامنة تمت ✓ (اترفع ${r.pushed}، نزل ${r.pulled})` : `الربط تم، بس المزامنة لسه: ${r.reason}`, r.ok ? "success" : "warning", 7000);
      redraw();
    } catch (e) {
      fail(e.message || "حصلت مشكلة. تأكد من الإنترنت وحاول تاني.");
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  const signInBtn = h("button", { class: "btn btn-primary", attrs: { type: "button" } }, "ربط الحساب (عندي حساب بالفعل)");
  signInBtn.addEventListener("click", () => act("signin", signInBtn));
  const signUpBtn = h("button", { class: "btn btn-outline", attrs: { type: "button" }, style: { marginTop: "8px" } }, "إنشاء الحساب السحابي (أول موبايل بس)");
  signUpBtn.addEventListener("click", () => act("signup", signUpBtn));

  openSheet(h("div", {}, [
    h("h2", {}, "ربط حساب المزامنة"),
    h("p", { style: { fontSize: "12.5px", color: "var(--c-text-muted)", margin: "0 0 12px", lineHeight: "1.8" } },
      "ده حساب المزامنة اللي بيخلي كل الموبايلات تشوف نفس الشركات والفواتير. " +
      "على أول موبايل: «إنشاء الحساب». على أي موبايل تاني: «ربط الحساب» بنفس الإيميل والباسورد بالظبط. " +
      "الربط بيحصل مرة واحدة بس لكل جهاز، وبعدها المزامنة تلقائية."),
    err,
    h("div", { class: "form-field" }, [h("label", {}, "البريد الإلكتروني"), email]),
    h("div", { class: "form-field" }, [h("label", {}, "كلمة المرور"), pw]),
    signInBtn,
    signUpBtn,
    h("button", { class: "btn btn-text", style: { width: "100%", marginTop: "6px" }, attrs: { type: "button" },
      on: { click: async () => {
        if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) return fail("اكتب الإيميل الأول، وبعدين اضغط هنا.");
        try { await cloudPasswordReset(email.value); toast("اتبعت إيميل استرجاع كلمة المرور — شوف الـ Inbox والـ Spam.", "success", 7000); }
        catch (e) { fail(e.message); }
      } } }, "نسيت باسورد حساب المزامنة؟"),
  ]));
}
