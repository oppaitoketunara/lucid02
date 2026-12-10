window.addEventListener("error", function (e) { var d = document.getElementById("msg"); if (d) { d.className = "msg bad"; d.textContent = "エラー: " + (e.message || e); } });
window.addEventListener("unhandledrejection", function (e) { var d = document.getElementById("msg"); if (d) { d.className = "msg bad"; d.textContent = "エラー: " + ((e.reason && e.reason.message) || e.reason); } });
{

const $ = (id) => document.getElementById(id);
const pp = $("pp"), inp = $("in"), out = $("out"), msg = $("msg"), stamp = $("stamp"), go = $("go");
const syncRes = () => { $("resbox").hidden = !(out.value || !$("parts").hidden || !$("imgbox").hidden); };
// 触覚フィードバック: 振動に対応した端末(主にAndroid)だけ。iPhoneのSafariはWebからの振動を許していない
const haptic = (kind) => { try { if (navigator.vibrate) navigator.vibrate(kind === "bad" ? [25, 40, 25] : kind === "ok" ? 15 : 8); } catch (e) {} };
const sayIn = (el, t, cls) => { el.textContent = t; el.className = "msg" + (cls ? " " + cls : ""); if (cls === "ok" || cls === "bad") haptic(cls); };
const say = (t, cls) => { sayIn(msg, t, cls); setTimeout(syncRes); };
// 処理中のボタン: 中に回転表示を出して押せなくする(二度押し防止)
const busy = (btn, on) => { if (!btn) return; btn.disabled = on; btn.classList.toggle("busy", on); };
// パスフレーズが必要な時: たたんだ欄を開いて入力欄へ
const sheet = $("ppsheet");
const openSheet = () => { if (!sheet.open) { sheet.style.transform = ""; sheet.showModal(); } };
const closeSheet = () => { if (sheet.open) sheet.close(); };
const needPass = () => { openSheet(); pp.focus(); };
const mode = () => {
  if (textHasHidden(inp.value)) return "htext";
  if (isImageCipher(inp.value)) return "img";
  const m = /^[\s\u200b-\u200d\ufeff]*[lL]([12]):/.exec(inp.value); return m ? "l" + m[1] : "enc";
};
const paintMode = () => {
  const m = mode();
  stamp.textContent = m === "enc" ? "暗号化します" : m === "htext" ? "隠し文章を取り出します" : m === "img" ? "復号します" : m === "l2" ? "復号します(L2)" : "復号します(L1・旧方式)";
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
  const sum = $("ppsum");
  if (!v) { $("fp").textContent = "照合コード:パスフレーズを入れると表示されます"; sum.textContent = "パスフレーズを設定"; $("ppfp").textContent = "タップして設定"; $("ppopen").classList.remove("set"); return; }
  sum.textContent = "パスフレーズ設定済み"; $("ppfp").textContent = "照合コード 計算中…"; $("ppopen").classList.add("set");
  $("fp").textContent = "照合コード:計算中…";
  const seq = ++fpSeq;
  fpTimer = setTimeout(async () => {
    try { const f = await fingerprint(v); if (seq === fpSeq) { const el = $("fp"), b = document.createElement("b"); el.textContent = "照合コード:"; b.textContent = f; el.append(b, "(相手の画面と同じなら一致)"); $("ppfp").textContent = "照合コード " + f; } }
    catch (e) { $("fp").textContent = "照合コードを計算できませんでした"; }
  }, 400);
};
const run = async () => {
  const text = inp.value, m = mode();
  if (!text) { say("入力が空です", "bad"); return; }
  if (m !== "l1" && !pp.value) { say("先にパスフレーズを入れてください", "bad"); needPass(); return; }
  busy(go, true); say("処理中…", "busy");
  hideImage(); hideParts();
  try {
    let r;
    if (m === "htext") {
      const secret = await textExtract(inp.value, pp.value);
      out.value = secret; say("隠し文章を取り出しました", "ok");
      return;
    }
    if (m === "img") {
      const res = await imgDecryptParts(text, pp.value);
      out.value = "";
      if (res.incomplete) say(res.have + "/" + res.n + "通 受け取り済み。足りないのは " + res.missing.join("・") + " 通目です。入力欄に続けて貼り付けてから、もう一度「変換」を押してください", "bad");
      else if (res.mime.startsWith("text/")) { out.value = await packedToText(res.mime, res.bytes); say("復号しました", "ok"); }
      else { showImage(res.mime, res.bytes, "復号した画像"); say("画像を復号しました。長押しか「画像を保存」で保存できます", "ok"); }
      return;
    }
    if (m === "enc") {
      if (textHasPayload(text)) { say("隠し文章が入っていますが、末尾の「。」が無いため取り出しません。送られてきた文に「。」が残っているか確認してください", "bad"); return; }
      // 今の方式(L2)と、圧縮+漢字の方式(L2K)の両方を作り、短い方を出す。長すぎればL2Kで何通かに分ける
      const l2 = await l2Encrypt(text, pp.value);
      const parts = await longTextEncryptParts(text, pp.value);
      const kLen = parts.reduce((n, p) => n + p.length, 0);
      if (parts.length === 1 && l2.length <= kLen) {
        if ((await l2Decrypt(l2, pp.value)) !== text) throw new Error("検証に失敗しました。もう一度試してください");
        r = l2;
      } else {
        const back = await imgDecryptParts(parts.join("\n"), pp.value);
        if (back.incomplete || (await packedToText(back.mime, back.bytes)) !== text) throw new Error("検証に失敗しました。もう一度試してください");
        if (parts.length > 1) { out.value = ""; renderParts(parts); say("長い文章を" + parts.length + "通に分けて暗号化しました(一致を確認済み)。1通ずつコピーして送ってください", "ok"); return; }
        r = parts[0];
      }
      say("暗号化しました(原文との一致を確認済み)", "ok");
    } else if (m === "l2") { r = await l2Decrypt(text.trim(), pp.value); say("復号しました", "ok"); }
    else { r = l1Decrypt(text.trim()); say("L1を復号しました", "ok"); }
    out.value = r;
  } catch (e) { out.value = ""; say(e.message || "処理できませんでした", "bad"); }
  finally { busy(go, false); }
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
$("clear").addEventListener("click", () => { inp.value = ""; out.value = ""; hideImage(); hideParts(); say(""); syncRes(); paintMode(); inp.focus(); });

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
  if (file) handleImage(file);
});
// 入力欄に画像を貼り付け・ドロップした時は、文章ではなく画像として暗号化する
const imageFrom = (dt) => {
  if (!dt) return null;
  for (const f of dt.files || []) if (f.type.startsWith("image/")) return f;
  for (const it of dt.items || []) if (it.kind === "file" && it.type.startsWith("image/")) { const f = it.getAsFile(); if (f) return f; }
  return null;
};
inp.addEventListener("paste", (e) => { const f = imageFrom(e.clipboardData); if (f) { e.preventDefault(); handleImage(f); } });
inp.addEventListener("dragover", (e) => { if (e.dataTransfer && [...(e.dataTransfer.items || [])].some((i) => i.kind === "file")) e.preventDefault(); });
inp.addEventListener("drop", (e) => { const f = imageFrom(e.dataTransfer); if (f) { e.preventDefault(); handleImage(f); } });
// 貼り付けて変換: クリップボードに画像があれば画像として、文字なら入力欄に入れて変換まで進める
$("pastego").addEventListener("click", async () => { busy($("pastego"), true); try { await pasteGo(); } finally { busy($("pastego"), false); } });
async function pasteGo() {
  let text = "";
  try {
    if (navigator.clipboard && navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) {
        const it = item.types.find((x) => x.startsWith("image/"));
        if (it) { await handleImage(await item.getType(it)); return; }
        if (item.types.includes("text/plain")) { text = await (await item.getType("text/plain")).text(); break; }
      }
    } else if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText();
    else throw new Error("no clipboard");
  } catch (e) { say("貼り付けできませんでした。入力欄を長押しして貼り付けてから「変換」を押してください", "bad"); inp.focus(); return; }
  if (!text) { say("コピーされた文字や画像がありません", "bad"); return; }
  inp.value = text; paintMode(); await run();
}
// 画像を読み込んだ時: 裏に隠し画像があれば取り出す。無ければ今まで通り文章方式で暗号化する
async function handleImage(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (hasHidden(bytes)) { await revealHidden(bytes); return; }
  } catch (e) { /* 読めなければ通常処理へ */ }
  encryptImage(file);
}
async function revealHidden(bytes) {
  hideImage(); hideParts(); out.value = "";
  if (!pp.value) { say("隠し画像が入っています。パスフレーズを入れてから、もう一度開いてください", "bad"); needPass(); return; }
  say("隠し画像を取り出し中…", "busy");
  try {
    const r = await stegoExtract(bytes, pp.value);
    if (!r) { say("隠し画像が見つかりませんでした", "bad"); return; }
    showImage(r.mime, r.bytes, "隠されていた画像");
    say("隠し画像を取り出しました。長押しか「画像を保存」で保存できます", "ok");
  } catch (e) { say("取り出せません。パスフレーズが違うか、送信中に画像が圧縮された可能性があります(写真ではなくファイルで送ってもらってください)", "bad"); }
}
async function encryptImage(file) {
  if (!pp.value) { say("先にパスフレーズを入れてください", "bad"); needPass(); return; }
  const maxParts = +$("size").value;
  hideImage(); hideParts(); out.value = ""; say("画像を準備中…", "busy");
  try {
    let bytes, mime, note = "";
    if (file.type === "image/gif" && file.size <= imageBudget(maxParts, "image/gif")) {
      bytes = new Uint8Array(await file.arrayBuffer()); mime = "image/gif"; note = "GIFは動くまま";
    } else {
      const r = await compressToBudget(file, imageBudget(maxParts, "image/webp"));
      bytes = r.bytes; mime = r.mime; note = r.w + "×" + r.h;
      if (file.type === "image/gif") note += "・GIFが大きいので静止画にしました";
    }
    say("暗号化中…", "busy");
    const parts = await imgEncryptParts(bytes, mime, pp.value);
    const back = await imgDecryptParts(parts.join("\n"), pp.value);
    if (back.incomplete || back.bytes.length !== bytes.length || back.bytes.some((v, i) => v !== bytes[i])) throw new Error("検証に失敗しました。もう一度試してください");
    showImage(mime, bytes, "送る画像・" + note);
    if (parts.length === 1) { out.value = parts[0]; say("画像を暗号化しました(1通・原文との一致を確認済み)。結果をコピーして送ってください", "ok"); }
    else { renderParts(parts); say("画像を" + parts.length + "通に分けて暗号化しました(一致を確認済み)。1通ずつコピーして送ってください", "ok"); }
  } catch (err) { say(err.message || "画像を処理できませんでした", "bad"); }
}
// ---- 画像に隠して送る ----
let coverFile = null, secretFile = null, stBlob = null, stUrl = null, stName = null;
const stSay = (t, cls) => sayIn($("stmsg"), t, cls);
// 表の画像を、普通の写真に見えるJPEGにする(トレーリングデータ方式のため表は必ずJPEG)
async function compressPlain(file, maxSide, q) {
  const im = await loadImg(file);
  const W = im.naturalWidth, H = im.naturalHeight, side = Math.max(W, H);
  if (!side) throw new Error("表の画像の大きさが読み取れません");
  const lv = pyramid(im);
  const d = Math.min(side, maxSide);
  const w = Math.max(1, Math.round((W * d) / side)), h = Math.max(1, Math.round((H * d) / side));
  const b = await encode(resized(lv, w, h), "image/jpeg", q);
  return { bytes: new Uint8Array(await b.arrayBuffer()), w, h, mime: "image/jpeg" };
}
$("cover").addEventListener("change", (e) => { coverFile = e.target.files[0] || null; e.target.value = ""; $("coverinfo").textContent = coverFile ? "表:" + coverFile.name + " " : ""; buildHidden(); });
$("secret").addEventListener("change", (e) => { secretFile = e.target.files[0] || null; e.target.value = ""; $("secretinfo").textContent = secretFile ? "裏:" + secretFile.name : ""; buildHidden(); });
async function buildHidden() {
  if (!coverFile || !secretFile) return;
  if (!pp.value) { stSay("先にパスフレーズを入れてください", "bad"); needPass(); return; }
  if (stUrl) { URL.revokeObjectURL(stUrl); stUrl = null; }
  $("stbox").hidden = true; $("strow").hidden = true; stBlob = null; stSay("画像を準備中…", "busy");
  try {
    const cov = await compressPlain(coverFile, 1600, 0.82);
    const sec = await compressToBudget(secretFile, 600 * 1024);
    stSay("隠しています…", "busy");
    const file = await stegoEmbed(cov.bytes, sec.mime, sec.bytes, pp.value);
    const back = await stegoExtract(file, pp.value);
    if (!back || back.bytes.length !== sec.bytes.length || back.bytes.some((v, i) => v !== sec.bytes[i])) throw new Error("検証に失敗しました。もう一度試してください");
    stBlob = new Blob([file], { type: "image/jpeg" });
    stName = "IMG_" + Math.floor(1000 + Math.random() * 9000) + "_" + String(Date.now()).slice(-4) + ".jpg";
    stUrl = URL.createObjectURL(stBlob);
    $("stimg").src = stUrl;
    $("stinfo").textContent = "表 " + cov.w + "×" + cov.h + " / 裏 " + sec.w + "×" + sec.h + " / ファイル " + kb(file.length);
    $("stsave").href = stUrl; $("stsave").download = stName;
    $("stbox").hidden = false; $("strow").hidden = false;
    stSay("できました(一致を確認済み)。『送る』で共有、または『保存』してからファイル送信してください", "ok");
  } catch (err) { stSay(err.message || "作れませんでした", "bad"); }
}
$("stshare").addEventListener("click", async () => {
  if (!stBlob) { stSay("先に表と裏の画像を選んでください", "bad"); return; }
  const f = new File([stBlob], stName || "IMG.jpg", { type: "image/jpeg" });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f] }); stSay("共有メニューを開きました。LINEやTeamsを選んでください", "ok"); }
    catch (e) { if (e.name !== "AbortError") stSay("共有できませんでした。『保存』してからファイル送信で送ってください", "bad"); }
  } else { stSay("このブラウザは直接共有に対応していません。『保存』してからLINE・Teamsのファイル送信で送ってください", "bad"); }
});

$("copy").addEventListener("click", async () => {
  if (!out.value) { say("コピーする結果がありません", "bad"); return; }
  try { await navigator.clipboard.writeText(out.value); say("コピーしました", "ok"); }
  catch (e) { out.focus(); out.select(); out.setSelectionRange(0, out.value.length); say("自動コピーできませんでした。選択済みなので手動でコピーしてください", "bad"); }
});
$("remember").addEventListener("change", () => { syncStore(); haptic("tick"); if ($("remember").checked) say("このスマホに記憶しました。会社PCや共用の端末では使わないでください", "ok"); });
{ const saved = store.get(); if (saved) { pp.value = saved; $("remember").checked = true; paintPass(); } }
// タブ切り替え(最後に開いたタブを覚える)
const TABS = ["cv", "ht", "st", "fl"];
const showTab = (id) => {
  for (const t of TABS) { $(t).hidden = t !== id; $("tab-" + t).setAttribute("aria-selected", String(t === id)); }
  $("cvopt").hidden = id !== "cv";
  try { localStorage.setItem("lucid02-tab", id); } catch (e) {}
};
for (const t of TABS) $("tab-" + t).addEventListener("click", () => { if ($(t).hidden) { showTab(t); haptic("tick"); window.scrollTo(0, 0); } });
// ---- シート ----
$("ppopen").addEventListener("click", () => { openSheet(); if (!pp.value) pp.focus(); });
$("ppdone").addEventListener("click", closeSheet);
// 背景(シートの外)を押したら閉じる
// シート共通: 背景(シートの外)を押すか、上の取っ手を下に引くと閉じる(入力は即時に反映されるので、閉じて失うものはない)
function sheetGestures(dlg, grab) {
  dlg.addEventListener("click", (e) => { const r = dlg.getBoundingClientRect(); if (e.clientY < r.top) dlg.close(); });
  let y0 = null, dy = 0;
  grab.addEventListener("pointerdown", (e) => { if (e.target.closest("button,input")) return; y0 = e.clientY; dy = 0; grab.setPointerCapture(e.pointerId); dlg.style.transition = "none"; });
  grab.addEventListener("pointermove", (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); dlg.style.transform = "translateY(" + dy + "px)"; });
  const end = () => { if (y0 === null) return; y0 = null; dlg.style.transition = ""; if (dy > 90) dlg.close(); else dlg.style.transform = ""; };
  grab.addEventListener("pointerup", end); grab.addEventListener("pointercancel", end);
}
sheetGestures(sheet, $("ppgrab"));

// ---- 定型文(表の文) ----
const tpl = $("tplsheet");
sheetGestures(tpl, $("tplgrab"));
// 2段階: 1段目はジャンル一覧、タップでそのジャンルの文の一覧へ。検索中だけ全ジャンルから探す
let tplCat = null;
const CHEV = '<svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>';
const useTpl = (t) => { $("htcover").value = t; recentTpl.add(t); haptic("tick"); tpl.close(); htSay(""); };
const tplItem = (t) => { const b = document.createElement("button"); b.type = "button"; b.textContent = t; b.addEventListener("click", () => useTpl(t)); return b; };
function renderTpl() {
  const list = $("tpllist"), q = $("tplq").value.trim();
  list.textContent = "";
  $("tplback").hidden = tplCat === null;
  $("tplq").hidden = tplCat !== null;
  $("tplsheet-h").textContent = tplCat === null ? "定型文" : TEMPLATES[tplCat].cat;
  if (tplCat !== null) {
    const g = document.createElement("div"); g.className = "tplgrp mt";
    for (const t of TEMPLATES[tplCat].items) g.append(tplItem(t));
    list.append(g);
  } else if (q) {
    let shown = 0;
    for (const c of TEMPLATES) {
      const items = c.items.filter((t) => t.includes(q));
      if (!items.length) continue;
      const h = document.createElement("div"); h.className = "tplsec"; h.textContent = c.cat;
      const g = document.createElement("div"); g.className = "tplgrp";
      for (const t of items) { g.append(tplItem(t)); shown++; }
      list.append(h, g);
    }
    if (!shown) { const p = document.createElement("p"); p.className = "tplempty"; p.textContent = "見つかりませんでした"; list.append(p); }
  } else {
    const g = document.createElement("div"); g.className = "tplgrp";
    TEMPLATES.forEach((c, i) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "tplcat";
      const name = document.createElement("span"); name.textContent = c.cat;
      const n = document.createElement("span"); n.className = "n"; n.textContent = c.items.length;
      b.append(name, n); b.insertAdjacentHTML("beforeend", CHEV);
      b.addEventListener("click", () => { tplCat = i; renderTpl(); $("tpllist").parentElement.scrollTop = 0; tpl.scrollTop = 0; });
      g.append(b);
    });
    list.append(g);
  }
}
const tplBack = () => { if (tplCat === null) return; tplCat = null; renderTpl(); tpl.scrollTop = 0; };
$("tplopen").addEventListener("click", () => { tplCat = null; $("tplq").value = ""; renderTpl(); tpl.style.transform = ""; tpl.showModal(); tpl.scrollTop = 0; });
$("tpldone").addEventListener("click", () => tpl.close());
$("tplback").addEventListener("click", tplBack);
$("tplq").addEventListener("input", renderTpl);
// おまかせ: 100個からランダムに1つ。最近使った15個は避ける(同じ文が続いて目立つのを防ぐ)
const ALL_TPL = TEMPLATES.flatMap((c) => c.items);
const recentTpl = { get() { try { return JSON.parse(localStorage.getItem("lucid02-tplrecent") || "[]"); } catch (e) { return []; } },
  add(t) { try { localStorage.setItem("lucid02-tplrecent", JSON.stringify([t, ...this.get().filter((x) => x !== t)].slice(0, 15))); } catch (e) {} } };
$("tplrand").addEventListener("click", () => {
  const recent = new Set(recentTpl.get());
  const pool = ALL_TPL.filter((t) => !recent.has(t) && t !== $("htcover").value);
  const src = pool.length ? pool : ALL_TPL;
  const t = src[crypto.getRandomValues(new Uint32Array(1))[0] % src.length];
  $("htcover").value = t; recentTpl.add(t); haptic("tick"); htSay("");
});
// 左端から右へなぞると1段戻る
{ let x0 = null, y0 = 0;
  tpl.addEventListener("pointerdown", (e) => { const r = tpl.getBoundingClientRect(); x0 = (tplCat !== null && e.clientX - r.left < 28) ? e.clientX : null; y0 = e.clientY; });
  tpl.addEventListener("pointerup", (e) => { if (x0 !== null && e.clientX - x0 > 60 && Math.abs(e.clientY - y0) < 50) tplBack(); x0 = null; });
  tpl.addEventListener("pointercancel", () => { x0 = null; }); }
// ---- 画像の通数(セグメント) ----
for (const b of $("sizeseg").querySelectorAll("button")) b.addEventListener("click", () => {
  for (const x of $("sizeseg").querySelectorAll("button")) x.setAttribute("aria-checked", String(x === b));
  $("size").value = b.dataset.v; haptic("tick");
  try { localStorage.setItem("lucid02-size", b.dataset.v); } catch (e) {}
});
{ let v = null; try { v = localStorage.getItem("lucid02-size"); } catch (e) {} const b = v && $("sizeseg").querySelector('button[data-v="' + v + '"]'); if (b) b.click(); }
// ---- キーボードが出ている間は下のタブバーを隠し、入力欄が隠れないようにする ----
document.addEventListener("focusin", (e) => { if (e.target.matches("input:not([type=checkbox]):not([type=file]),textarea")) { document.body.classList.add("kb"); setTimeout(() => e.target.scrollIntoView({ block: "center", behavior: "smooth" }), 300); } });
document.addEventListener("focusout", () => setTimeout(() => { if (!document.activeElement || !document.activeElement.matches("input,textarea")) document.body.classList.remove("kb"); }, 100));
{ let t = null; try { t = localStorage.getItem("lucid02-tab"); } catch (e) {} showTab(TABS.includes(t) ? t : "cv"); }
paintMode();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
// ---- 文章に隠して送る ----
const htSay = (t, cls) => sayIn($("htmsg"), t, cls);
$("htmake").addEventListener("click", async () => {
  const cover = $("htcover").value, secret = $("htsecret").value;
  if (!secret) { htSay("裏の文章を入れてください", "bad"); return; }
  if (!pp.value) { htSay("先にパスフレーズを入れてください", "bad"); needPass(); return; }
  htSay("作成中…", "busy"); $("htout").value = ""; $("htres").hidden = true; busy($("htmake"), true);
  try {
    const packed = await textEmbed(cover, secret, pp.value);
    if ((await textExtract(packed, pp.value)) !== secret) throw new Error("検証に失敗しました。もう一度試してください");
    $("htout").value = packed; $("htres").hidden = false;
    htSay("できました(一致を確認済み)。『コピー』して貼り付けてください。見た目は表の文章と同じです", "ok");
  } catch (err) { htSay(err.message || "作れませんでした", "bad"); }
  finally { busy($("htmake"), false); }
});
$("htcopy").addEventListener("click", async () => {
  if (!$("htout").value) { htSay("先に『作る』を押してください", "bad"); return; }
  try { await navigator.clipboard.writeText($("htout").value); htSay("コピーしました", "ok"); }
  catch (e) { $("htout").focus(); $("htout").select(); $("htout").setSelectionRange(0, $("htout").value.length); htSay("自動コピーできませんでした。選択済みなので手動でコピーしてください", "bad"); }
});
// ---- ファイルをまるごと暗号化 ----
let flBlob = null, flUrl = null, flName = null;
const flSay = (t, cls) => sayIn($("flmsg"), t, cls);
$("flpick").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) handleFile(f); });
function finishFile() {
  if (flUrl) { URL.revokeObjectURL(flUrl); flUrl = null; }
  flUrl = URL.createObjectURL(flBlob);
  $("flsave").href = flUrl; $("flsave").download = flName;
  $("flrow").hidden = false;
}
async function handleFile(file) {
  if (!pp.value) { flSay("先にパスフレーズを入れてください", "bad"); needPass(); return; }
  if (flUrl) { URL.revokeObjectURL(flUrl); flUrl = null; }
  flBlob = null; $("flrow").hidden = true;
  $("flinfo").textContent = file.name + "(" + kb(file.size) + ")";
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isLucidFile(bytes)) {
      flSay("復号中…", "busy");
      const r = await fileDecrypt(bytes, pp.value);
      flBlob = new Blob([r.bytes], { type: r.mime });
      flName = r.name || ("lucid-" + Date.now());
      finishFile();
      flSay("復号しました:" + flName + "。『送る』か『保存』で取り出せます", "ok");
    } else {
      flSay("暗号化中…(大きいファイルは少し待ってください)", "busy");
      const enc = await fileEncrypt(file.name, file.type, bytes, pp.value);
      const back = await fileDecrypt(enc, pp.value);
      if (back.name !== file.name || back.bytes.length !== bytes.length || back.bytes.some((v, i) => v !== bytes[i])) throw new Error("検証に失敗しました。もう一度試してください");
      flBlob = new Blob([enc], { type: "application/octet-stream" });
      flName = "LUCID_" + String(Date.now()).slice(-8) + ".lucid";
      finishFile();
      flSay("暗号化しました(元に戻ることを確認済み)。『送る』でそのまま送れます。相手はこのアプリの『ファイル』に入れれば元に戻ります", "ok");
    }
  } catch (err) { flSay(err.message || "処理できませんでした", "bad"); }
}
$("flshare").addEventListener("click", async () => {
  if (!flBlob) { flSay("先にファイルを選んでください", "bad"); return; }
  const f = new File([flBlob], flName, { type: flBlob.type || "application/octet-stream" });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f] }); flSay("共有メニューを開きました。LINEやTeamsを選んでください", "ok"); }
    catch (e) { if (e.name !== "AbortError") flSay("共有できませんでした。『保存』してからファイル送信で送ってください", "bad"); }
  } else { flSay("このブラウザは直接共有に対応していません。『保存』してからLINE・Teamsのファイル送信で送ってください", "bad"); }
});

const env = "版 " + (document.body.dataset.v || "?") + " / 診断: 安全な接続=" + (window.isSecureContext ? "はい" : "いいえ") + " / 暗号機能=" + (window.crypto && crypto.subtle ? "あり" : "なし") + " / " + navigator.userAgent.replace(/^Mozilla\/5\.0 /, "");
$("diag").textContent = env;
if (!(window.crypto && crypto.subtle)) { say("このブラウザ環境では暗号機能(Web Crypto)が使えません。下の診断の内容を教えてください", "bad"); go.disabled = true; $("gen").disabled = !(window.crypto && crypto.getRandomValues); }
}
