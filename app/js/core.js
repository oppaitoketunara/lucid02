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

// ---- 画像 ----
// 暗号の中身: "LIMG" + MIMEの長さ(1バイト) + MIME + 画像のバイト列
// 送る形式(L2K): 「L2K:」+ ID(4文字) + "." + 何通目 + "." + 全通数 + "." + 封をしたデータのバイト数 + "." + 漢字の断片
//   漢字1文字に14ビットを詰める(U+4E00〜U+8DFF の16384字。Unicode 1.1 からある統合漢字だけで、正規化で変わらない)。
//   英数字(Base64)の約2.3倍の情報を1文字に入れられるので、同じ文字数でより大きい画像を送れる。
// 旧形式(L2P): Base64 で 7,900 字ずつ。受け取りだけ対応。
const L2K_PREFIX = "L2K:";
const L2K_PART_CHARS = 7000;
const L2P_PART_CHARS = 7900;
const IMG_MIMES = ["image/jpeg", "image/gif", "image/png", "image/webp"];
// 長い文章も同じ漢字方式で送る。圧縮できるブラウザでは圧縮してから入れる
const TEXT_Z = "text/x-lucid-deflate", TEXT_RAW = "text/plain";
const PACK_MIMES = [...IMG_MIMES, TEXT_Z, TEXT_RAW];
const KANJI0 = 0x4e00;
const INVISIBLE = /[\s\u200b-\u200d\u2060\ufeff]+/g;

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
  if (!PACK_MIMES.includes(mime)) throw new Error("対応していない形式です");
  return { mime, bytes: b.slice(5 + b[4]) };
}

function kanjiEncode(bytes) {
  let out = "", acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b; bits += 8;
    while (bits >= 14) { bits -= 14; out += String.fromCharCode(KANJI0 + ((acc >> bits) & 0x3fff)); }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) out += String.fromCharCode(KANJI0 + ((acc << (14 - bits)) & 0x3fff));
  return out;
}

function kanjiDecode(str, nbytes) {
  const out = new Uint8Array(nbytes);
  let acc = 0, bits = 0, o = 0;
  for (let i = 0; i < str.length && o < nbytes; i++) {
    const v = str.charCodeAt(i) - KANJI0;
    if (v < 0 || v > 0x3fff) throw new Error("暗号文に関係ない文字が混ざっています");
    acc = ((acc << 14) | v) & 0x3fffff; bits += 14;
    while (bits >= 8 && o < nbytes) { bits -= 8; out[o++] = (acc >> bits) & 0xff; }
  }
  if (o < nbytes) throw new Error("暗号文が途中で切れています");
  return out;
}

const kanjiChars = (nbytes) => Math.ceil((nbytes * 8) / 14);
function imageOverhead(mime) { return 28 + 16 + 5 + ENC.encode(mime).length; }
function imageBudget(parts, mime) { return Math.floor((parts * L2K_PART_CHARS * 14) / 8) - imageOverhead(mime) - 8; }

async function imgEncryptParts(bytes, mime, pass) {
  const sealed = await l2Seal(packImage(mime, bytes), pass);
  const body = kanjiEncode(sealed);
  const id = b64u(crypto.getRandomValues(new Uint8Array(3)));
  const n = Math.ceil(body.length / L2K_PART_CHARS);
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(L2K_PREFIX + id + "." + (i + 1) + "." + n + "." + sealed.length + "." + body.slice(i * L2K_PART_CHARS, (i + 1) * L2K_PART_CHARS));
  return parts;
}

const isImageCipher = (text) => /l2[kp]:[A-Za-z0-9_-]{4}\.\d/i.test(text.replace(INVISIBLE, ""));

// 入力欄に貼られた断片を集める。足りなければ missing に入る
function collectImageParts(text) {
  const t = text.replace(INVISIBLE, "");
  const kind = /l2k:/i.test(t) ? "k" : "p";
  const partChars = kind === "k" ? L2K_PART_CHARS : L2P_PART_CHARS;
  const bodyRe = kind === "k" ? "[\\u4e00-\\u8dff]+" : "[A-Za-z0-9_-]+";
  const re = new RegExp("^([A-Za-z0-9_-]{4})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,8})\\.(" + bodyRe + ")");
  let id = null, n = 0, total = 0;
  const got = new Map();
  // 「L2K:」(旧形式は「L2P:」)で区切ってから1通ずつ読む
  for (const seg of t.split(kind === "k" ? /l2k:/i : /l2p:/i).slice(1)) {
    const m = re.exec(seg);
    if (!m) continue;
    if (id === null) { id = m[1]; n = +m[3]; total = +m[4]; }
    if (m[1] !== id || +m[3] !== n || +m[4] !== total) continue;
    const k = +m[2];
    const all = kind === "k" ? kanjiChars(total) : total;
    // 断片の正しい長さは決まっているので、後ろに付いた余計な文字(時刻・「既読」など)は切り捨てる
    const len = k < n ? partChars : all - (n - 1) * partChars;
    if (k >= 1 && k <= n && m[5].length >= len) got.set(k, m[5].slice(0, len));
  }
  if (id === null || n < 1 || total < 1) throw new Error("画像の暗号文の形式が正しくありません");
  const missing = [];
  for (let k = 1; k <= n; k++) if (!got.has(k)) missing.push(k);
  return { kind, id, n, total, got, missing };
}

async function imgDecryptParts(text, pass) {
  const c = collectImageParts(text);
  if (c.missing.length) return { incomplete: true, n: c.n, have: c.n - c.missing.length, missing: c.missing };
  let body = "";
  for (let k = 1; k <= c.n; k++) body += c.got.get(k);
  const raw = c.kind === "k" ? kanjiDecode(body, c.total) : unb64u(body);
  return unpackImage(await l2Open(raw, pass));
}

// ---- 写真に隠す(ステガノ) ----
// 出力: 表(カバー)のJPEGバイト列 + マジック(8バイト) + 封をした「裏の画像」。
// 普通のビューアは JPEG の終端(FFD9)で止まるので、開くと表の写真だけが見える。
// LUCID はマジックを探して、その後ろの暗号データを復号し、裏の画像を取り出す。
// 送った写真のバイトがそのまま届いた時だけ、裏が取り出せる(作り直されると表だけ残る)。
const STEG_MAGIC = new Uint8Array([0x89, 0x4c, 0x55, 0x43, 0x53, 0x54, 0x47, 0x01]);

function findMagic(buf) {
  outer: for (let i = buf.length - STEG_MAGIC.length; i >= 0; i--) {
    for (let j = 0; j < STEG_MAGIC.length; j++) if (buf[i + j] !== STEG_MAGIC[j]) continue outer;
    return i;
  }
  return -1;
}

async function stegoEmbed(coverBytes, hiddenMime, hiddenBytes, pass) {
  const sealed = await l2Seal(packImage(hiddenMime, hiddenBytes), pass);
  const out = new Uint8Array(coverBytes.length + STEG_MAGIC.length + sealed.length);
  out.set(coverBytes, 0);
  out.set(STEG_MAGIC, coverBytes.length);
  out.set(sealed, coverBytes.length + STEG_MAGIC.length);
  return out;
}

function hasHidden(buf) { return findMagic(buf) >= 0; }

async function stegoExtract(fileBytes, pass) {
  const i = findMagic(fileBytes);
  if (i < 0) return null;
  const raw = fileBytes.slice(i + STEG_MAGIC.length);
  return unpackImage(await l2Open(raw, pass));
}

// ---- 文章に文章を隠す ----
// 暗号化した裏の文章を「異体字セレクタ」という見えない文字の並びにして、表の文章の後ろにくっつける。
// 1バイト = 見えない文字1つ。表の文章しか画面には出ない。送受信やコピーで見えない文字が
// 消えなければ、受け取り側で裏を取り出せる(ここが通るかは送るアプリ次第)。
const VS_A = 0xfe00, VS_B = 0xe0100; // U+FE00..FE0F と U+E0100..E01EF の計256個を1バイトに対応
const byteToVS = (b) => String.fromCodePoint(b < 16 ? VS_A + b : VS_B + (b - 16));
const cpToByte = (cp) => (cp >= VS_A && cp <= VS_A + 15) ? cp - VS_A : (cp >= VS_B && cp <= VS_B + 239) ? cp - VS_B + 16 : -1;
const TEXT_MAGIC = STEG_MAGIC; // 画像隠しと同じ8バイトの目印

function collectVSBytes(text) {
  const out = [];
  for (const ch of text) { const b = cpToByte(ch.codePointAt(0)); if (b >= 0) out.push(b); }
  return new Uint8Array(out);
}

// 表示用: 見えない文字(異体字セレクタ)を取り除いた、表の文章だけを返す
function stripVS(text) {
  let out = "";
  for (const ch of text) if (cpToByte(ch.codePointAt(0)) < 0) out += ch;
  return out;
}

const TEXT_MARK = "。"; // 隠し文の目印。見える文の末尾に付ける
// 見えない文字を除いた本文が「。」で終わるか
const textHasMark = (text) => stripVS(text).replace(/\s+$/, "").endsWith(TEXT_MARK);
// 隠し文の中身(目印は見ない)が入っているか
function textHasPayload(text) {
  const u = collectVSBytes(text);
  return u.length >= TEXT_MAGIC.length && findMagic(u) >= 0;
}
// 取り出しの対象: 中身があり、かつ末尾に目印があるものだけ
const textHasHidden = (text) => textHasPayload(text) && textHasMark(text);

async function textEmbed(coverText, secretText, pass) {
  const sealed = await l2Seal(ENC.encode(secretText), pass);
  const payload = new Uint8Array(TEXT_MAGIC.length + sealed.length);
  payload.set(TEXT_MAGIC, 0);
  payload.set(sealed, TEXT_MAGIC.length);
  let hidden = "";
  for (const b of payload) hidden += byteToVS(b);
  let packed = coverText + hidden;
  if (!textHasMark(packed)) packed += TEXT_MARK;
  return packed;
}

async function textExtract(text, pass) {
  if (!textHasMark(text)) throw new Error("末尾に「。」がないため取り出しません");
  const u = collectVSBytes(text);
  const at = findMagic(u);
  if (at < 0) throw new Error("隠し文章が見つかりません(送受信の途中で消えた可能性があります)");
  const pt = await l2Open(u.slice(at + TEXT_MAGIC.length), pass);
  return DEC.decode(pt);
}

// ---- 長文(圧縮して漢字方式で送る) ----
const canZip = typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";
const zipBytes = async (u8, mode) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(mode === "c" ? new CompressionStream("deflate-raw") : new DecompressionStream("deflate-raw"))).arrayBuffer());
async function longTextEncryptParts(text, pass) {
  const raw = ENC.encode(text);
  return canZip ? imgEncryptParts(await zipBytes(raw, "c"), TEXT_Z, pass) : imgEncryptParts(raw, TEXT_RAW, pass);
}
async function packedToText(mime, bytes) {
  if (mime === TEXT_RAW) return DEC.decode(bytes);
  if (!canZip) throw new Error("このブラウザは圧縮した文章を開けません。新しいSafariかChromeで開いてください");
  return DEC.decode(await zipBytes(bytes, "d"));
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

// ---- ファイルをまるごと暗号化 ----
// 出力ファイル: マジック(8バイト) + 封をした「名前 ‖ 種類 ‖ 中身」。拡張子は .lucid。
// 元のファイル名は封の中に入るので、外から見える .lucid のファイル名には出ない。
// 送受信で1バイトも変わらなければ元のファイルに戻る(そのままファイル送信すれば変わらない)。
const LF_MAGIC = new Uint8Array([0x89, 0x4c, 0x55, 0x43, 0x46, 0x49, 0x4c, 0x01]); // 0x89 L U C F I L 0x01

// 中身: "LFIL" + 名前の長さ(2バイト) + 名前(UTF-8) + 種類の長さ(1バイト) + 種類 + ファイルのバイト列
function packFile(name, mime, bytes) {
  const n = ENC.encode(name), m = ENC.encode(mime);
  if (n.length > 65535) throw new Error("ファイル名が長すぎます");
  if (m.length > 255) throw new Error("ファイルの種類の文字列が長すぎます");
  const out = new Uint8Array(7 + n.length + m.length + bytes.length);
  out.set(ENC.encode("LFIL"), 0);
  out[4] = n.length >> 8; out[5] = n.length & 0xff;
  out.set(n, 6);
  out[6 + n.length] = m.length;
  out.set(m, 7 + n.length);
  out.set(bytes, 7 + n.length + m.length);
  return out;
}

function unpackFile(b) {
  if (b.length < 7 || DEC.decode(b.slice(0, 4)) !== "LFIL") throw new Error("ファイルの中身を読み取れません");
  const nl = (b[4] << 8) | b[5];
  const ml = b[6 + nl];
  const name = DEC.decode(b.slice(6, 6 + nl));
  const mime = DEC.decode(b.slice(7 + nl, 7 + nl + ml));
  return { name, mime: mime || "application/octet-stream", bytes: b.slice(7 + nl + ml) };
}

const isLucidFile = (bytes) => bytes.length >= LF_MAGIC.length + 28 && LF_MAGIC.every((v, i) => bytes[i] === v);

async function fileEncrypt(name, mime, bytes, pass) {
  const sealed = await l2Seal(packFile(name, mime || "application/octet-stream", bytes), pass);
  const out = new Uint8Array(LF_MAGIC.length + sealed.length);
  out.set(LF_MAGIC, 0);
  out.set(sealed, LF_MAGIC.length);
  return out;
}

async function fileDecrypt(bytes, pass) {
  if (!isLucidFile(bytes)) throw new Error("これはLUCIDで暗号化したファイル(.lucid)ではありません");
  return unpackFile(await l2Open(bytes.slice(LF_MAGIC.length), pass));
}
