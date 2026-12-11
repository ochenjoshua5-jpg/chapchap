// HACK
// expo-modules-core tries to require('crypto') in uuid.web.js
// and while it tries to detect web crypto before doing so, our
// build fails when it tries to do this require. We use a babel
// and tsconfig alias to direct it here.
// Native entry points install a secure getRandomValues polyfill first; on web,
// globalThis.crypto is provided by the browser. Avoid a bare global reference
// so importing this shim is safe in runtimes without Web Crypto.
export default globalThis.crypto
