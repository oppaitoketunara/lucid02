window.addEventListener("error", function (e) { var d = document.getElementById("msg"); if (d) { d.className = "msg bad"; d.textContent = "エラー: " + (e.message || e); } });
window.addEventListener("unhandledrejection", function (e) { var d = document.getElementById("msg"); if (d) { d.className = "msg bad"; d.textContent = "エラー: " + ((e.reason && e.reason.message) || e.reason); } });
{

const $ = (id) => document.getElementById(id);
const pp = $("pp"), inp = $("in"), out = $("out"), msg = $("msg"), stamp = $("stamp"), go = $("go");
const say = (t, cls) => { msg.textContent = t; msg.className = "msg" + (cls ? " " + cls : ""); };
const mode = () => { const t = inp.value.trimStart(); return t.startsWith("L2:") ? "l2" : t.startsWith("L1:") ? "l1" : "enc"; };
const paintMode = () => {
  const m = mode();
  stamp.textContent = m === "enc" ? "暗号化します" : m === "l2" ? "復号します(L2)" : "復号します(L1・旧方式)";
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
  try {
    let r;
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
$("clear").addEventListener("click", () => { inp.value = ""; out.value = ""; say(""); paintMode(); inp.focus(); });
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
