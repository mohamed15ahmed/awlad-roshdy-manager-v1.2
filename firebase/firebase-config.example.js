// =========================================================
// firebase-config.example.js
//
// 1. Copy this file to `firebase-config.js` (same folder).
// 2. Fill in your own Firebase project's web app config
//    (Firebase Console → Project settings → Your apps → SDK setup).
// 3. NEVER commit firebase-config.js with real keys to a public repo.
//    Firebase web API keys are not "secret" in the traditional sense
//    (they identify the project, not authorize access on their own),
//    but access must still be locked down with the Security Rules in
//    firestore.rules and storage.rules — deploy and test those before
//    going live. Consider also enabling Firebase App Check to block
//    traffic from anything other than your real app.
// 4. This project ships with no bundler. To actually import the
//    Firebase modular SDK you'll need a build step (e.g. esbuild or
//    Vite) — see README.md, section "Enabling cloud sync (Firebase)".
// =========================================================

export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID",
};
