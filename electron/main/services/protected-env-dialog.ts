import { mainLocale, mainT } from "../i18n";

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Página da janela que recebe uma credencial. Fica fora do renderer de
 * propósito: janela isolada, sem rede (CSP) e sem preload. O contrato com
 * quem abre é só este: o título vira "submit" ou "cancel" e o valor está em
 * #secret.
 */
export function secretDialogHtml(name: string, light: boolean): string {
  const text = (key: string) => escape(mainT(`access.secretDialog.${key}`));
  return `<!doctype html><html lang="${mainLocale()}" data-theme="${light ? "light" : "dark"}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${text("window")}</title>
<style>
:root{--bg:#1b1b1c;--raise:#29292b;--line:rgb(255 255 255/.13);--text:#fff;--muted:#a2a2a8;--main:#fff;--on:#141414;--focus:#7d79ff;--stage:#312e7e;color-scheme:dark}
[data-theme=light]{--bg:#fff;--raise:#f2f2f4;--line:rgb(20 20 20/.14);--text:#18181b;--muted:#66666d;--main:#18181b;--on:#fff;--focus:#5855e5;--stage:#dedcff;color-scheme:light}
*{box-sizing:border-box}
body{display:grid;height:100vh;grid-template-columns:184px 1fr;margin:0;overflow:hidden;background:var(--bg);color:var(--text);font:14px/1.5 Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;user-select:none;-webkit-app-region:drag}
button,input{font:inherit;-webkit-app-region:no-drag}
aside{display:grid;place-items:center;background:var(--stage)}
aside svg{width:146px;overflow:visible;animation:drop .7s cubic-bezier(.3,1.4,.5,1) both}
.body{transform-origin:50% 100%;transform-box:fill-box;animation:breathe 2.8s ease-in-out infinite}
.eyes{transform-origin:center;transform-box:fill-box;transition:transform .28s cubic-bezier(.3,1.4,.5,1);animation:blink 4.6s linear infinite}
.hand{transform-box:fill-box;transform-origin:50% 100%;transition:transform .34s cubic-bezier(.3,1.4,.5,1)}
.left{transform:translate(-14px,62px)}.right{transform:translate(14px,62px)}
.typing .hand{transform:none}
.open .left{transform:translate(-14px,62px)}
.lock{transform-box:fill-box;transform-origin:center;animation:drop .6s .25s cubic-bezier(.3,1.4,.5,1) both}
.shackle{transition:transform .3s cubic-bezier(.3,1.4,.5,1);transform:translateY(-9px)}
.ready .shackle{transform:none}
main{display:flex;min-width:0;flex-direction:column;padding:26px 28px 24px}
h1{margin:0;font-size:21px;font-weight:700;letter-spacing:-.018em;line-height:1.2}
main>p{margin:7px 0 0;color:var(--muted)}
label{display:block;overflow:hidden;margin:20px 0 7px;font:600 13px/1.4 "Cascadia Code",Consolas,ui-monospace,monospace;text-overflow:ellipsis;white-space:nowrap}
.field{position:relative}
input{width:100%;height:46px;border:1px solid var(--line);border-radius:13px;outline:0;background:var(--raise);padding:0 50px 0 15px;color:var(--text);font-family:"Cascadia Code",Consolas,ui-monospace,monospace;user-select:text}
input:focus{border-color:var(--focus);box-shadow:0 0 0 3px color-mix(in srgb,var(--focus) 30%,transparent)}
input::-ms-reveal{display:none}
#peek{position:absolute;inset:6px 6px auto auto;display:grid;width:34px;height:34px;place-items:center;border:0;border-radius:9px;background:none;color:var(--muted);cursor:pointer}
#peek:hover{background:var(--line);color:var(--text)}
#peek svg{width:18px;height:18px}#peek .slash{transition:opacity .15s}#peek[aria-pressed=true] .slash{opacity:0}
footer{display:flex;justify-content:flex-end;gap:8px;margin-top:auto}
footer button{height:40px;border:0;border-radius:12px;padding:0 18px;font-weight:600;cursor:pointer;transition:transform .12s,opacity .16s}
footer button:active{transform:scale(.97)}
#cancel{background:none;color:var(--muted)}#cancel:hover{background:var(--raise);color:var(--text)}
#save{background:var(--main);color:var(--on)}#save:disabled{opacity:.38;cursor:default}
button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
@keyframes drop{from{opacity:0;transform:translateY(-34px) scale(.8)}}
@keyframes breathe{50%{transform:scale(1.025,.975)}}
@keyframes blink{0%,94%,100%{scale:1 1}97%{scale:1 .1}}
</style>
<aside aria-hidden="true"><svg viewBox="-110 -112 220 224" id="agent">
<defs><linearGradient id="g" x1="0" y1="0" x2=".3" y2="1"><stop stop-color="#8f8cff"/><stop offset="1" stop-color="#5855e5"/></linearGradient></defs>
<g class="body"><rect x="-78" y="-82" width="156" height="150" rx="52" fill="url(#g)"/>
<g class="eyes"><rect x="-36" y="-34" width="20" height="40" rx="10"/><rect x="16" y="-34" width="20" height="40" rx="10"/></g></g>
<g class="hand left"><circle cx="-27" cy="-12" r="27" fill="#6e6bf0" stroke="#4642c4" stroke-width="4"/></g>
<g class="hand right"><circle cx="27" cy="-12" r="27" fill="#6e6bf0" stroke="#4642c4" stroke-width="4"/></g>
<g class="lock"><path class="shackle" d="M-15 62V46a15 15 0 0 1 30 0v16" fill="none" stroke="#f4f1ff" stroke-width="9" stroke-linecap="round"/><rect x="-27" y="58" width="54" height="42" rx="13" fill="#ffc94d"/><circle cx="0" cy="79" r="6" fill="#7a4d00"/></g>
</svg></aside>
<main><h1>${text("title")}</h1><p>${text("privacy")}</p>
<form id="form" style="display:contents">
<label for="secret" title="${escape(name)}">${escape(name)}</label>
<div class="field"><input id="secret" type="password" autocomplete="off" spellcheck="false" autofocus required placeholder="${text("placeholder")}">
<button type="button" id="peek" aria-label="${text("reveal")}" title="${text("reveal")}" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 4l16 16"/></svg></button></div>
<footer><button type="button" id="cancel">${text("cancel")}</button><button type="submit" id="save" disabled>${text("save")}</button></footer>
</form></main>
<script>
const $=id=>document.getElementById(id),input=$('secret'),agent=$('agent'),peek=$('peek');
const draw=()=>{const has=input.value.length>0;$('save').disabled=!has;agent.setAttribute('class',(has?'typing ready':'')+(has&&input.type==='text'?' open':''))};
input.oninput=draw;
peek.onclick=()=>{const show=input.type==='password';input.type=show?'text':'password';peek.setAttribute('aria-pressed',show);draw();input.focus()};
$('form').onsubmit=e=>{e.preventDefault();if(input.value){$('save').disabled=true;document.title='submit'}};
$('cancel').onclick=()=>{document.title='cancel'};
addEventListener('keydown',e=>{if(e.key==='Escape')document.title='cancel'});
input.focus();
</script></html>`;
}
