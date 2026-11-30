// Lazy Firebase AI Logic initialisation.
//
// Importing this module never throws and never loads the Firebase SDK. The SDK is only
// imported (dynamically) the first time getFirebaseAI() is called with a complete config, so
// builds and users without Firebase variables are unaffected.

const ENV_KEYS = {
  apiKey: "VITE_FIREBASE_API_KEY",
  authDomain: "VITE_FIREBASE_AUTH_DOMAIN",
  projectId: "VITE_FIREBASE_PROJECT_ID",
  storageBucket: "VITE_FIREBASE_STORAGE_BUCKET",
  messagingSenderId: "VITE_FIREBASE_MESSAGING_SENDER_ID",
  appId: "VITE_FIREBASE_APP_ID",
};
export const REQUIRED_KEYS = ["apiKey", "projectId", "appId"];

// App Check (required by Firebase AI Logic). Modes:
//   "recaptcha": a reCAPTCHA provider with VITE_FIREBASE_APPCHECK_SITE_KEY (use this for any deployed build);
//   "debug":     a debug token, honoured ONLY on localhost. A debug token baked into a public bundle would let
//                anyone bypass App Check, so it is ignored everywhere else;
//   "none":      App Check is not initialised and cloud calls will be rejected once App Check is enforced.
// VITE_FIREBASE_APPCHECK_DEBUG is "true" (the SDK prints a token to the console to register) or a token string.
// Never commit a debug token or put one in .env.example.
const APPCHECK_ENV = {
  siteKey: "VITE_FIREBASE_APPCHECK_SITE_KEY",
  debug: "VITE_FIREBASE_APPCHECK_DEBUG",
  provider: "VITE_FIREBASE_APPCHECK_PROVIDER", // "enterprise" (default) or "v3"
};

const isLocalHost = (host) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

export function readAppCheckConfig(env = import.meta.env, host = globalThis.location?.hostname) {
  const val = (k) => (typeof env?.[APPCHECK_ENV[k]] === "string" ? env[APPCHECK_ENV[k]].trim() : "");
  const siteKey = val("siteKey");
  const debug = val("debug");
  const provider = val("provider").toLowerCase() === "v3" ? "v3" : "enterprise";
  if (debug && isLocalHost(host)) return { mode: "debug", provider, siteKey, debugToken: debug === "true" ? true : debug };
  if (siteKey) return { mode: "recaptcha", provider, siteKey };
  return { mode: "none", provider };
}

async function initAppCheck(app, cfg) {
  if (cfg.mode === "none") {
    console.warn("[hoovik] App Check is not configured: Firebase AI Logic cloud calls will be rejected once App Check is enforced.");
    return "none";
  }
  const sdk = await import("firebase/app-check");
  if (cfg.mode === "debug") globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = cfg.debugToken;
  const Provider = cfg.provider === "v3" ? sdk.ReCaptchaV3Provider : sdk.ReCaptchaEnterpriseProvider;
  try {
    // In debug mode the SDK uses the debug token and never loads reCAPTCHA, but still needs a provider object.
    sdk.initializeAppCheck(app, { provider: new Provider(cfg.siteKey || "debug-no-site-key"), isTokenAutoRefreshEnabled: true });
  } catch (e) {
    if (!/already-initialized/i.test(String(e?.code ?? e?.message ?? ""))) throw e;
  }
  return cfg.mode;
}

export function readFirebaseConfig(env = import.meta.env) {
  const config = {};
  for (const [key, envName] of Object.entries(ENV_KEYS)) {
    const v = env?.[envName];
    if (typeof v === "string" && v.trim()) config[key] = v.trim();
  }
  const missing = REQUIRED_KEYS.filter((k) => !config[k]);
  return { configured: missing.length === 0, missing, config };
}

export function isFirebaseConfigured(env = import.meta.env) {
  return readFirebaseConfig(env).configured;
}

let aiPromise = null;

/**
 * Resolves to { status: "not-configured" | "ready" | "error", ai, appCheck?, error? }. Never throws.
 * appCheck is "recaptcha", "debug" or "none".
 * The AI instance is created once and reused; a failed initialisation can be retried.
 */
export async function getFirebaseAI(env = import.meta.env, host = globalThis.location?.hostname) {
  const { configured, config } = readFirebaseConfig(env);
  if (!configured) return { status: "not-configured", ai: null };
  if (!aiPromise) {
    aiPromise = (async () => {
      const [{ initializeApp, getApps, getApp }, { getAI, GoogleAIBackend }] = await Promise.all([
        import("firebase/app"),
        import("firebase/ai"),
      ]);
      const app = getApps().length ? getApp() : initializeApp(config);
      // App Check first, so the very first AI Logic request already carries a token.
      const appCheck = await initAppCheck(app, readAppCheckConfig(env, host));
      return { ai: getAI(app, { backend: new GoogleAIBackend() }), appCheck };
    })();
  }
  try {
    const { ai, appCheck } = await aiPromise;
    return { status: "ready", ai, appCheck };
  } catch (error) {
    aiPromise = null;
    return { status: "error", ai: null, error };
  }
}

export function resetFirebaseForTests() {
  aiPromise = null;
}
