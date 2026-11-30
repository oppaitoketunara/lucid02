const L2_PREFIX = "L2:";
const L1_PREFIX = "L1:";
const L1_KEY = 20;
const L2_ITER = 600000;
const L2_AAD = new TextEncoder().encode("LUCID-02");
const ENC = new TextEncoder();
const DEC = new TextDecoder("utf-8", { fatal: true });

function b64u(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64u(str) {
  if (!/^[A-Za-z0-9_-]+$/.test(str) || str.length % 4 === 1) throw new Error("暗号文の形式が正しくありません");
  const p = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(p);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function l2Key(pass, salt) {
  const base = await crypto.subtle.importKey("raw", ENC.encode(pass.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: L2_ITER, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function l2Encrypt(text, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await l2Key(pass, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: L2_AAD }, key, ENC.encode(text)));
  const buf = new Uint8Array(28 + ct.length);
  buf.set(salt, 0);
  buf.set(iv, 16);
  buf.set(ct, 28);
  return L2_PREFIX + b64u(buf);
}

// 貼り付け時に混ざる空白・改行・見えない文字を除き、先頭の L は大文字小文字どちらでも受け付ける
function cleanCipher(cipher, prefix) {
  const t = cipher.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
  if (t.slice(0, prefix.length).toUpperCase() !== prefix) throw new Error("暗号文の形式が正しくありません");
  return t.slice(prefix.length);
}

async function l2Decrypt(cipher, pass) {
  const raw = unb64u(cleanCipher(cipher, L2_PREFIX));
  if (raw.length < 16 + 12 + 16) throw new Error("暗号文が短すぎます。途中で切れていないか確認してください");
  const key = await l2Key(pass, raw.slice(0, 16));
  let pt;
  try {
    pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(16, 28), additionalData: L2_AAD }, key, raw.slice(28));
  } catch (e) {
    throw new Error("復号できません。パスフレーズが違うか、暗号文が壊れています");
  }
  return DEC.decode(pt);
}

function l1Shift(s, k) {
  let o = "";
  for (const c of s) {
    const n = c.charCodeAt(0);
    if (n >= 65 && n <= 90) o += String.fromCharCode(((n - 65 + k + 26) % 26) + 65);
    else if (n >= 97 && n <= 122) o += String.fromCharCode(((n - 97 + k + 26) % 26) + 97);
    else o += c;
  }
  return o;
}

function l1Decrypt(cipher) {
  const body = l1Shift([...cleanCipher(cipher, L1_PREFIX)].reverse().join(""), -L1_KEY);
  try {
    return DEC.decode(unb64u(body));
  } catch (e) {
    throw new Error("L1の暗号文として読めません");
  }
}

async function fingerprint(pass) {
  const key = await crypto.subtle.importKey("raw", ENC.encode(pass.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: ENC.encode("LUCID-02 fingerprint"), iterations: L2_ITER, hash: "SHA-256" }, key, 32));
  const words = ["あか", "あお", "きい", "みどり", "しろ", "くろ", "もも", "そら", "うみ", "やま", "かわ", "もり", "ほし", "つき", "かぜ", "ゆき"];
  return [...bits].map((b) => words[b >> 4] + words[b & 15]).join("・");
}

function genPassphrase() {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(24));
  let s = "";
  for (let i = 0; i < 24; i++) s += (i && i % 4 === 0 ? "-" : "") + a[r[i] % 32];
  return s;
}
