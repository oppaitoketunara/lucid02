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

// バイト列を「ソルト16 ‖ IV12 ‖ 暗号文 ‖ タグ16」に封をする / 開ける
async function l2Seal(bytes, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await l2Key(pass, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: L2_AAD }, key, bytes));
  const buf = new Uint8Array(28 + ct.length);
  buf.set(salt, 0);
  buf.set(iv, 16);
  buf.set(ct, 28);
  return buf;
}

async function l2Open(raw, pass) {
  if (raw.length < 16 + 12 + 16) throw new Error("暗号文が短すぎます。途中で切れていないか確認してください");
  const key = await l2Key(pass, raw.slice(0, 16));
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(16, 28), additionalData: L2_AAD }, key, raw.slice(28)));
  } catch (e) {
    throw new Error("復号できません。パスフレーズが違うか、暗号文が壊れています");
  }
}

async function l2Encrypt(text, pass) {
  return L2_PREFIX + b64u(await l2Seal(ENC.encode(text), pass));
}

// 貼り付け時に混ざる空白・改行・見えない文字を除き、先頭の L は大文字小文字どちらでも受け付ける
function cleanCipher(cipher, prefix) {
  const t = cipher.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
  if (t.slice(0, prefix.length).toUpperCase() !== prefix) throw new Error("暗号文の形式が正しくありません");
  return t.slice(prefix.length);
}

async function l2Decrypt(cipher, pass) {
  const pt = await l2Open(unb64u(cleanCipher(cipher, L2_PREFIX)), pass);
  if (pt.length >= 4 && pt[0] === 0x4c && pt[1] === 0x49 && pt[2] === 0x4d && pt[3] === 0x47) throw new Error("これは画像の暗号文です");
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

// ---- 画像(L2P) ----
// 形式: 「L2P:」+ メッセージID(4文字) + "." + 何通目 + "." + 全部で何通 + "." + 暗号文全体の文字数 + "." + 暗号文の断片
// 暗号の中身: "LIMG" + MIMEの長さ(1バイト) + MIME + 画像のバイト列
const L2P_PREFIX = "L2P:";
const L2P_MIMES = ["image/jpeg", "image/gif", "image/png", "image/webp"];
const L2P_PART_CHARS = 7900;

function packImage(mime, bytes) {
  const m = ENC.encode(mime);
  const out = new Uint8Array(5 + m.length + bytes.length);
  out.set(ENC.encode("LIMG"), 0);
  out[4] = m.length;
  out.set(m, 5);
  out.set(bytes, 5 + m.length);
  return out;
}

function unpackImage(b) {
  if (b.length < 6 || DEC.decode(b.slice(0, 4)) !== "LIMG") throw new Error("画像の暗号文ではありません");
  const mime = DEC.decode(b.slice(5, 5 + b[4]));
  if (!L2P_MIMES.includes(mime)) throw new Error("対応していない画像形式です");
  return { mime, bytes: b.slice(5 + b[4]) };
}

function imageOverhead(mime) { return 28 + 16 + 5 + ENC.encode(mime).length; }
function imageBudget(parts, mime) { return Math.floor((parts * L2P_PART_CHARS * 6) / 8) - imageOverhead(mime) - 8; }

async function imgEncryptParts(bytes, mime, pass) {
  const body = b64u(await l2Seal(packImage(mime, bytes), pass));
  const id = b64u(crypto.getRandomValues(new Uint8Array(3)));
  const n = Math.ceil(body.length / L2P_PART_CHARS);
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(L2P_PREFIX + id + "." + (i + 1) + "." + n + "." + body.length + "." + body.slice(i * L2P_PART_CHARS, (i + 1) * L2P_PART_CHARS));
  return parts;
}

// 入力欄に貼られた断片を集める。足りなければ missing に入る
function collectImageParts(text) {
  const t = text.replace(/[\s​-‍﻿]+/g, "");
  let id = null, n = 0, total = 0;
  const got = new Map();
  // 「L2P:」で区切ってから1通ずつ読む(本文に「:」は含まれないので、区切りが本文の中に来ることはない)
  for (const seg of t.split(/l2p:/i).slice(1)) {
    const m = /^([A-Za-z0-9_-]{4})\.(\d{1,3})\.(\d{1,3})\.(\d{1,8})\.([A-Za-z0-9_-]+)/.exec(seg);
    if (!m) continue;
    if (id === null) { id = m[1]; n = +m[3]; total = +m[4]; }
    if (m[1] !== id || +m[3] !== n || +m[4] !== total) continue;
    const k = +m[2];
    // 断片の正しい長さは決まっているので、後ろに付いた余計な文字(時刻など)は切り捨てる
    const len = k < n ? L2P_PART_CHARS : total - (n - 1) * L2P_PART_CHARS;
    if (k >= 1 && k <= n && m[5].length >= len) got.set(k, m[5].slice(0, len));
  }
  if (id === null || n < 1 || total < 1) throw new Error("画像の暗号文の形式が正しくありません");
  const missing = [];
  for (let k = 1; k <= n; k++) if (!got.has(k)) missing.push(k);
  return { id, n, got, missing };
}

async function imgDecryptParts(text, pass) {
  const c = collectImageParts(text);
  if (c.missing.length) return { incomplete: true, n: c.n, have: c.n - c.missing.length, missing: c.missing };
  let body = "";
  for (let k = 1; k <= c.n; k++) body += c.got.get(k);
  return unpackImage(await l2Open(unb64u(body), pass));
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
