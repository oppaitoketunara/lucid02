window.addEventListener("error", function (e) { var d = document.getElementById("msg"); if (d) { d.className = "msg bad"; d.textContent = "エラー: " + (e.message || e); } });
window.addEventListener("unhandledrejection", function (e) { var d = document.getElementById("msg"); if (d) { d.className = "msg bad"; d.textContent = "エラー: " + ((e.reason && e.reason.message) || e.reason); } });
{

const $ = (id) => document.getElementById(id);
const pp = $("pp"), inp = $("in"), out = $("out"), msg = $("msg"), stamp = $("stamp"), go = $("go");
const say = (t, cls) => { msg.textContent = t; msg.className = "msg" + (cls ? " " + cls : ""); };
const mode = () => {
  if (isImageCipher(inp.value)) return "img";
  const m = /^[\s\u200b-\u200d\ufeff]*[lL]([12]):/.exec(inp.value); return m ? "l" + m[1] : "enc";
};
const paintMode = () => {
  const m = mode();
  stamp.textContent = m === "enc" ? "暗号化します" : m === "img" ? "画像を復号します" : m === "l2" ? "復号します(L2)" : "復号します(L1・旧方式)";
  stamp.className = "stamp" + (m === "enc" ? "" : " dec");
};
let fpTimer = null, fpSeq = 0;
const store = { get(){ try { return localStorage.getItem("lucid02-pp"); } catch (e) { return null; } },
  set(v){ try { localStorage.setItem("lucid02-pp", v); return true; } catch (e) { return false; } },
  del(){ try { localStorage.removeItem("lucid02-pp"); } catch (e) {} } };
const syncStore = () => { if ($("remember").checked) { if (!store.set(pp.value)) say("この環境では記憶できません。毎回入力してください", "bad"); } else store.del(); };
const paintPass = () => {
  const v = pp.value; syncStore();
  $("ppwarn").hidden = !v || v.length >= 12;
  clearTimeout(fpTimer);
  if (!v) { $("fp").textContent = "照合コード:パスフレーズを入れると表示されます"; return; }
  $("fp").textContent = "照合コード:計算中…";
  const seq = ++fpSeq;
  fpTimer = setTimeout(async () => {
    try { const f = await fingerprint(v); if (seq === fpSeq) { const el = $("fp"), b = document.createElement("b"); el.textContent = "照合コード:"; b.textContent = f; el.append(b, "(相手の画面と同じなら一致)"); } }
    catch (e) { $("fp").textContent = "照合コードを計算できませんでした"; }
  }, 400);
};
const run = async () => {
  const text = inp.value, m = mode();
  if (!text) { say("入力が空です", "bad"); return; }
  if (m !== "l1" && !pp.value) { say("先にパスフレーズを入れてください", "bad"); pp.focus(); return; }
  go.disabled = true; say("処理中…");
  hideImage(); hideParts();
  try {
    let r;
    if (m === "img") {
      const res = await imgDecryptParts(text, pp.value);
      out.value = "";
      if (res.incomplete) say(res.have + "/" + res.n + "通 受け取り済み。足りないのは " + res.missing.join("・") + " 通目です。入力欄に続けて貼り付けてから、もう一度「変換」を押してください", "bad");
      else { showImage(res.mime, res.bytes, "復号した画像"); say("画像を復号しました。長押しか「画像を保存」で保存できます", "ok"); }
      return;
    }
    if (m === "enc") {
      r = await l2Encrypt(text, pp.value);
      if ((await l2Decrypt(r, pp.value)) !== text) throw new Error("検証に失敗しました。もう一度試してください");
      say("暗号化しました(原文との一致を確認済み)", "ok");
    } else if (m === "l2") { r = await l2Decrypt(text.trim(), pp.value); say("復号しました", "ok"); }
    else { r = l1Decrypt(text.trim()); say("L1を復号しました", "ok"); }
    out.value = r;
  } catch (e) { out.value = ""; say(e.message || "処理できませんでした", "bad"); }
  finally { go.disabled = false; }
};
inp.addEventListener("input", paintMode);
pp.addEventListener("input", paintPass);
go.addEventListener("click", run);
inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); } });
$("show").addEventListener("click", () => {
  const on = pp.type === "password"; pp.type = on ? "text" : "password";
  $("show").textContent = on ? "隠す" : "表示"; $("show").setAttribute("aria-pressed", String(on));
});
$("gen").addEventListener("click", () => {
  pp.value = genPassphrase(); pp.type = "text"; $("show").textContent = "隠す"; $("show").setAttribute("aria-pressed", "true");
  paintPass(); say("パスフレーズを生成しました。相手には対面かLINEで伝えてください", "ok");
});
$("clear").addEventListener("click", () => { inp.value = ""; out.value = ""; say(""); hideImage(); hideParts(); paintMode(); inp.focus(); });

// ---- 画像 ----
let imgUrl = null;
const EXT = { "image/jpeg": "jpg", "image/gif": "gif", "image/png": "png", "image/webp": "webp" };
const kb = (n) => (n / 1024).toFixed(n < 10240 ? 1 : 0) + "KB";
function hideImage() { $("imgbox").hidden = true; if (imgUrl) { URL.revokeObjectURL(imgUrl); imgUrl = null; } }
function hideParts() { $("parts").hidden = true; $("parts").textContent = ""; }
function showImage(mime, bytes, label) {
  hideImage();
  imgUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
  $("img").src = imgUrl; $("img").alt = label;
  $("save").href = imgUrl; $("save").download = "lucid-" + Date.now() + "." + (EXT[mime] || "img");
  $("imginfo").textContent = label + "(" + kb(bytes.length) + ")";
  $("imgbox").hidden = false;
}
function loadImg(file) {
  return new Promise((ok, ng) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); ok(im); };
    im.onerror = () => { URL.revokeObjectURL(u); ng(new Error("この画像は読み込めません(形式に対応していない可能性があります)")); };
    im.src = u;
  });
}
// 書き出し形式: WebP が作れるブラウザなら WebP(同じ容量でJPEGよりきれい)、作れなければ JPEG
let outType = null;
async function pickType() {
  if (outType) return outType;
  const c = document.createElement("canvas"); c.width = c.height = 8;
  const b = await new Promise((ok) => c.toBlob(ok, "image/webp", 0.8));
  return (outType = b && b.type === "image/webp" ? "image/webp" : "image/jpeg");
}
const encode = (cv, type, q) => new Promise((ok, ng) => cv.toBlob((b) => b ? ok(b) : ng(new Error("画像の変換に失敗しました")), type, q));
// 大きく縮める時は、半分ずつ縮めた画像(ピラミッド)から描いて、ギザギザ(エイリアス)を防ぐ
function pyramid(im) {
  const lv = [{ src: im, w: im.naturalWidth, h: im.naturalHeight }];
  while (lv[lv.length - 1].w > 600) {
    const p = lv[lv.length - 1], c = document.createElement("canvas");
    c.width = Math.round(p.w / 2); c.height = Math.round(p.h / 2);
    const x = c.getContext("2d"); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
    x.drawImage(p.src, 0, 0, c.width, c.height); lv.push({ src: c, w: c.width, h: c.height });
  }
  return lv;
}
function resized(lv, w, h) {
  let p = lv[0];
  for (const l of lv) if (l.w >= w && l.h >= h) p = l;
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const cx = cv.getContext("2d"); cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = "high";
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, w, h); cx.drawImage(p.src, 0, 0, w, h);
  return cv;
}
// 予算(バイト)に収まる中で一番大きく、ただし画質は一定以上を保つ(低画質のブロックノイズより、少し小さい方が見やすい)。
// 位置情報などのメタデータはここで消える
async function compressToBudget(file, budget) {
  const im = await loadImg(file);
  const W = im.naturalWidth, H = im.naturalHeight, side = Math.max(W, H);
  if (!side) throw new Error("画像の大きさが読み取れません");
  const type = await pickType();
  const qs = type === "image/webp" ? [0.82, 0.74, 0.66] : [0.86, 0.78, 0.7, 0.64];
  const lv = pyramid(im);
  let d = Math.min(side, 2048);
  for (let tries = 0; tries < 14 && d >= 120; tries++) {
    const w = Math.max(1, Math.round((W * d) / side)), h = Math.max(1, Math.round((H * d) / side));
    const cv = resized(lv, w, h);
    let last = null;
    for (const q of qs) {
      const b = await encode(cv, type, q);
      if (b.size <= budget) return { bytes: new Uint8Array(await b.arrayBuffer()), w, h, mime: type };
      last = b;
    }
    // 一番低い画質でも大きすぎた時は、容量の比から次に試す大きさを見積もる
    d = Math.floor(d * Math.min(0.92, Math.sqrt(budget / last.size) * 0.97));
  }
  throw new Error("この通数には収まりませんでした。通数を増やして試してください");
}
function renderParts(parts) {
  const box = $("parts"); box.textContent = "";
  parts.forEach((p, i) => {
    const row = document.createElement("div"); row.className = "part";
    const label = document.createElement("span"); label.textContent = (i + 1) + "/" + parts.length + "通目(" + p.length + "字)";
    const b = document.createElement("button"); b.type = "button"; b.textContent = "コピー";
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(p); row.classList.add("done"); say((i + 1) + "通目をコピーしました。送ったら次の通へ", "ok"); }
      catch (e) { out.value = p; out.focus(); out.select(); out.setSelectionRange(0, p.length); say("自動コピーできませんでした。結果欄に" + (i + 1) + "通目を入れて選択したので、手動でコピーしてください", "bad"); }
    });
    row.append(label, b); box.append(row);
  });
  box.hidden = false;
}
$("pick").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (file) encryptImage(file);
});
// 入力欄に画像を貼り付け・ドロップした時は、文章ではなく画像として暗号化する
const imageFrom = (dt) => {
  if (!dt) return null;
  for (const f of dt.files || []) if (f.type.startsWith("image/")) return f;
  for (const it of dt.items || []) if (it.kind === "file" && it.type.startsWith("image/")) { const f = it.getAsFile(); if (f) return f; }
  return null;
};
inp.addEventListener("paste", (e) => { const f = imageFrom(e.clipboardData); if (f) { e.preventDefault(); encryptImage(f); } });
inp.addEventListener("dragover", (e) => { if (e.dataTransfer && [...(e.dataTransfer.items || [])].some((i) => i.kind === "file")) e.preventDefault(); });
inp.addEventListener("drop", (e) => { const f = imageFrom(e.dataTransfer); if (f) { e.preventDefault(); encryptImage(f); } });
$("pasteimg").addEventListener("click", async () => {
  if (!navigator.clipboard || !navigator.clipboard.read) { say("このブラウザでは、ボタンからの貼り付けができません。入力欄に直接貼るか「画像を選ぶ」を使ってください", "bad"); return; }
  try {
    for (const item of await navigator.clipboard.read()) {
      const t = item.types.find((x) => x.startsWith("image/"));
      if (t) { await encryptImage(await item.getType(t)); return; }
    }
    say("コピーされた画像が見つかりません。先に画像をコピーしてください", "bad");
  } catch (err) { say("クリップボードを読めませんでした。入力欄に直接貼るか「画像を選ぶ」を使ってください", "bad"); }
});
async function encryptImage(file) {
  if (!pp.value) { say("先にパスフレーズを入れてください", "bad"); pp.focus(); return; }
  const maxParts = +$("size").value;
  hideImage(); hideParts(); out.value = ""; say("画像を準備中…");
  try {
    let bytes, mime, note = "";
    if (file.type === "image/gif" && file.size <= imageBudget(maxParts, "image/gif")) {
      bytes = new Uint8Array(await file.arrayBuffer()); mime = "image/gif"; note = "GIFは動くまま";
    } else {
      const r = await compressToBudget(file, imageBudget(maxParts, "image/webp"));
      bytes = r.bytes; mime = r.mime; note = r.w + "×" + r.h;
      if (file.type === "image/gif") note += "・GIFが大きいので静止画にしました";
    }
    say("暗号化中…");
    const parts = await imgEncryptParts(bytes, mime, pp.value);
    const back = await imgDecryptParts(parts.join("\n"), pp.value);
    if (back.incomplete || back.bytes.length !== bytes.length || back.bytes.some((v, i) => v !== bytes[i])) throw new Error("検証に失敗しました。もう一度試してください");
    showImage(mime, bytes, "送る画像・" + note);
    if (parts.length === 1) { out.value = parts[0]; say("画像を暗号化しました(1通・原文との一致を確認済み)。結果をコピーして送ってください", "ok"); }
    else { renderParts(parts); say("画像を" + parts.length + "通に分けて暗号化しました(一致を確認済み)。1通ずつコピーして送ってください", "ok"); }
  } catch (err) { say(err.message || "画像を処理できませんでした", "bad"); }
}
$("copy").addEventListener("click", async () => {
  if (!out.value) { say("コピーする結果がありません", "bad"); return; }
  try { await navigator.clipboard.writeText(out.value); say("コピーしました", "ok"); }
  catch (e) { out.focus(); out.select(); out.setSelectionRange(0, out.value.length); say("自動コピーできませんでした。選択済みなので手動でコピーしてください", "bad"); }
});
$("remember").addEventListener("change", () => { syncStore(); if ($("remember").checked) say("このスマホに記憶しました。会社PCや共用の端末では使わないでください", "ok"); });
{ const saved = store.get(); if (saved) { pp.value = saved; $("remember").checked = true; paintPass(); } }
paintMode();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
const env = "診断: 安全な接続=" + (window.isSecureContext ? "はい" : "いいえ") + " / 暗号機能=" + (window.crypto && crypto.subtle ? "あり" : "なし") + " / " + navigator.userAgent.replace(/^Mozilla\/5\.0 /, "");
$("diag").textContent = env;
if (!(window.crypto && crypto.subtle)) { say("このブラウザ環境では暗号機能(Web Crypto)が使えません。下の診断の内容を教えてください", "bad"); go.disabled = true; $("gen").disabled = !(window.crypto && crypto.getRandomValues); }
}
