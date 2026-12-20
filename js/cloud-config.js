// =========================================================
// cloud-config.js — إعدادات المزامنة السحابية (Firebase)
//
// عشان تفعّل المزامنة بين أكتر من موبايل:
//   1) اعمل مشروع Firebase مجاني (الخطوات بالعربي في SETUP-CLOUD-AR.md)
//   2) الصق بيانات مشروعك هنا مكان القيم الفاضية
//   3) ارفع النسخة دي على GitHub Pages زي ما هي
//
// ملحوظة أمان مهمة: قيم Firebase دي (apiKey وغيرها) مش "سرّية" — هي
// بتعرف التطبيق بالمشروع بس، ومش بتدي أي حد صلاحية لوحدها. الحماية
// الحقيقية هي قواعد الأمان في firebase/firestore.rules و
// firebase/storage.rules (لازم تنشرها في مشروعك) + تسجيل الدخول
// بالإيميل والباسورد. من غير القواعد دي ما تفعّلش المزامنة أبداً.
//
// سيبها فاضية = التطبيق يشتغل محلي على الجهاز بس (زي v1.2 بالظبط).
// =========================================================

export const CLOUD_CONFIG = {
  apiKey: "AIzaSyCOH3MyvOpSKaU1bFnLRapZo_D4MBvnXqA",
  authDomain: "awlad-roshdy-95fbb.firebaseapp.com",
  projectId: "awlad-roshdy-95fbb",
  storageBucket: "",
  messagingSenderId: "851467708752",
  appId: "1:851467708752:web:972deb76319fa409f4e455",
};

export function isCloudConfigured() {
  const c = CLOUD_CONFIG;
  return Boolean(
    c.apiKey && c.projectId &&
    !c.apiKey.startsWith("YOUR_") && !c.projectId.startsWith("YOUR_")
  );
}

// مكان صور الفواتير:
// - لو storageBucket مليان: Firebase Storage (محتاج خطة Blaze،
//   بس الحصة المجانية جواها تكفي محل بسهولة).
// - لو فاضي: الصور بتتخزن جوه Firestore نفسه (خطة Spark المجانية
//   من غير كارت، بس مساحتها الإجمالية 1GB).
export function cloudFileMode() {
  return CLOUD_CONFIG.storageBucket ? "storage" : "firestore";
}
