// Passkey (WebAuthn) calls. The server speaks base64url, the browser API speaks buffers.
import { fetchWithTimeout } from "../api/client";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export const passkeySupported =
  typeof window !== "undefined" && window.PublicKeyCredential !== undefined;

function toBase64url(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function toBuffer(b64url) {
  const binary = atob(b64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer;
}

async function post(path, body) {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "The server did not respond. Try again.");
  return json;
}

const withBuffers = (creds) => (creds || []).map((c) => ({ ...c, id: toBuffer(c.id) }));

async function create(optionsPath, finishPath, body) {
  const options = await post(optionsPath, body);
  const cred = await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: toBuffer(options.challenge),
      user: { ...options.user, id: toBuffer(options.user.id) },
      excludeCredentials: withBuffers(options.excludeCredentials),
    },
  });
  return post(finishPath, {
    id: cred.id,
    rawId: toBase64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: toBase64url(cred.response.clientDataJSON),
      attestationObject: toBase64url(cred.response.attestationObject),
      transports: cred.response.getTransports?.() ?? [],
    },
  });
}

export const signUp = (username) =>
  create("/api/webauthn/signup-options", "/api/webauthn/signup", { username });

export const addPasskey = () =>
  create("/api/webauthn/register-options", "/api/webauthn/register", {});

export async function signIn() {
  const options = await post("/api/webauthn/auth-options", {});
  const cred = await navigator.credentials.get({
    publicKey: {
      ...options,
      challenge: toBuffer(options.challenge),
      allowCredentials: withBuffers(options.allowCredentials),
    },
  });
  const r = cred.response;
  return post("/api/webauthn/auth", {
    id: cred.id,
    rawId: toBase64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: toBase64url(r.clientDataJSON),
      authenticatorData: toBase64url(r.authenticatorData),
      signature: toBase64url(r.signature),
      userHandle: r.userHandle ? toBase64url(r.userHandle) : null,
    },
  });
}

// Works only when the server runs with DEMO_LOGIN=true.
export const demoSignIn = (username) => post("/api/login", { username });

export function passkeyError(err) {
  return err.name === "NotAllowedError" ? "Passkey prompt closed. Nothing was changed." : err.message;
}
