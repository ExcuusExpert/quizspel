const DEFAULT_ENDPOINT = "https://openapi.tuyaeu.com";
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function hmacSha256(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))).toUpperCase();
}

export function tuyaConfigured(env) {
  return Boolean(env.TUYA_CLIENT_ID && env.TUYA_CLIENT_SECRET && env.TUYA_DEVICE_ID);
}

async function signedRequest(env, path, { method = "GET", body = "", accessToken = "" } = {}) {
  const endpoint = (env.TUYA_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/$/, "");
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const contentHash = body ? await sha256(body) : EMPTY_SHA256;
  const stringToSign = `${method}\n${contentHash}\n\n${path}`;
  const signContent = accessToken
    ? `${env.TUYA_CLIENT_ID}${accessToken}${timestamp}${nonce}${stringToSign}`
    : `${env.TUYA_CLIENT_ID}${timestamp}${nonce}${stringToSign}`;
  const signature = await hmacSha256(env.TUYA_CLIENT_SECRET, signContent);
  const headers = {
    client_id: env.TUYA_CLIENT_ID,
    t: timestamp,
    nonce,
    sign_method: "HMAC-SHA256",
    sign: signature,
    "Content-Type": "application/json"
  };
  if (accessToken) headers.access_token = accessToken;
  const response = await fetch(`${endpoint}${path}`, {
    method,
    headers,
    body: body || undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(data.msg || `Tuya API gaf HTTP ${response.status}`);
  }
  return data;
}

async function getAccessToken(env, storage) {
  const cached = await storage.get("tuyaAccessToken");
  if (cached?.accessToken && cached.expiresAt > Date.now() + 60_000) return cached.accessToken;

  const response = await signedRequest(env, "/v1.0/token?grant_type=1");
  if (!response.success || !response.result?.access_token) {
    throw new Error(response.msg || "Tuya kon geen toegangstoken geven.");
  }
  const token = response.result.access_token;
  const expiresIn = Number(response.result.expire_time || 3600);
  await storage.put("tuyaAccessToken", {
    accessToken: token,
    expiresAt: Date.now() + expiresIn * 1000
  });
  return token;
}

export async function sendTuyaCommands(env, storage, commands) {
  if (!tuyaConfigured(env)) return { skipped: true, reason: "Tuya secrets/device-ID ontbreken" };
  const token = await getAccessToken(env, storage);
  const body = JSON.stringify({ commands });
  const deviceId = encodeURIComponent(env.TUYA_DEVICE_ID);
  const response = await signedRequest(env, `/v1.0/iot-03/devices/${deviceId}/commands`, {
    method: "POST",
    body,
    accessToken: token
  });
  if (response.result !== true) throw new Error(response.msg || "Tuya heeft het commando niet bevestigd.");
  return { ok: true };
}

function hsvHex(hue, saturation = 1000, value = 1000) {
  const part = (number) => Math.max(0, Math.min(65535, Math.round(number))).toString(16).padStart(4, "0");
  return `${part(hue)}${part(saturation)}${part(value)}`;
}

export function lightColorCommands(teamOrColor, brightness = 1000, env = {}) {
  const hue = teamOrColor === "red" ? 0
    : teamOrColor === "blue" ? 220
      : teamOrColor === "purple" ? 275
        : Number(teamOrColor);
  return [
    { code: env.TUYA_POWER_CODE || "switch_led", value: true },
    { code: env.TUYA_MODE_CODE || "work_mode", value: "colour" },
    { code: env.TUYA_COLOR_CODE || "colour_data", value: hsvHex(hue, 1000, brightness) }
  ];
}

export function lightOffCommands(env = {}) {
  return [{ code: env.TUYA_POWER_CODE || "switch_led", value: false }];
}

export function lightBlinkPowerCommand(on, env = {}) {
  return [{ code: env.TUYA_POWER_CODE || "switch_led", value: on }];
}
