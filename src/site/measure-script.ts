/**
 * Statistics, adverts and a chat from outside services (ADR 0156): the
 * script a page links only while the owner has one of them on. It is the
 * site's own, served from its own address, and until the visitor agrees it
 * asks nothing of anybody.
 *
 * - The bar: Accept and Refuse alike, Choose for each purpose. The choice is
 *   kept in `localStorage` (`uhlaka-consent`) for 183 days, and asked again
 *   when the owner turns on a service it was not asked about. A browser that
 *   sends Global Privacy Control has refused, unless its visitor chose
 *   otherwise in Cookie settings, which the footer of every page has.
 *   Taking it back deletes the cookies the services set and reads the page
 *   again without them.
 * - Agreed: Google's tag (told of the choice first, as its consent mode asks)
 *   and Meta's pixel, with its automatic events off. Told: the page, a
 *   product seen or put in the cart, a form sent (its id), checkout begun, an
 *   order placed. Never anything a visitor typed.
 * - Never loaded on the site's own pages under `/_/` (cart, checkout, orders,
 *   accounts), behind a password or for members, or for someone signed in to
 *   the admin: the server says so (`data-measure-off`), and its content
 *   policy there allows no service either. What the checkout and an order
 *   have to tell (`data-measure-event`) is told by a page with nothing in it,
 *   `/_/measure`, in a hidden frame, so no service is given an order's
 *   address, which is its secret.
 * - A page reached from one of those is not told as where the visitor was.
 * - The chat: a button of the site's own. Crisp's is a frame from its own
 *   address, put on the page when the visitor presses Load, as a player is
 *   (ADR 0125); tawk.to's opens in a tab of its own.
 *
 * Without the script there is no bar, no chat, and nothing is measured.
 */
import { measures, type Site } from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';

export const MEASURE_SCRIPT_PATH = '/assets/measure.js';
/** The page with nothing in it from which the checkout and an order are told. */
export const MEASURE_FRAME_PATH = '/_/measure';

const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ON = ' data-measure="';
const OFF = ' data-measure-off="';

/** The line a page links it with, holding which services and the words in the page's language; '' while none is on. */
export function measureLine(site: Site): string {
  const s = site.services;
  if (!s) return '';
  const words = wordsFor(site.language);
  const said: Record<string, string> = {};
  if (measures(s)) Object.assign(said, { title: words.measureTitle, ask: words.measureAsk, yes: words.measureAccept, no: words.measureRefuse, choose: words.measureChoose, save: words.measureSave, stats: words.measureStats, ads: words.measureAds, settings: words.measureSettings });
  const chat = s.crisp ? 'Crisp' : s.tawk ? 'tawk.to' : '';
  if (chat) Object.assign(said, { chat: words.chatOpen, close: words.chatClose, load: words.embedLoad, open: words.embedOpen.replaceAll('{service}', chat), chatAsk: words.embedAsk.replaceAll('{service}', chat) });
  return `<script src="${MEASURE_SCRIPT_PATH}" defer${ON}${esc(JSON.stringify({ ...s, words: said }))}"></script>`;
}

/** The services a page as it is built says are on: what its content policy may allow. Null: none. */
export function servicesOf(html: string): Record<string, unknown> | null {
  const found = /<script src="\/assets\/measure\.js" defer data-measure="([^"]*)">/.exec(html)?.[1];
  if (!found) return null;
  try {
    return JSON.parse(found.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A page on which no service is loaded, whatever was agreed: it keeps Cookie settings only. */
export const measuredNot = (html: string): string => html.replace(`<script src="${MEASURE_SCRIPT_PATH}" defer${ON}`, `<script src="${MEASURE_SCRIPT_PATH}" defer${OFF}`);

/** Only the line, for `/_/measure`; '' when the page has none that is on. */
export const lineOf = (html: string): string => /<script src="\/assets\/measure\.js" defer data-measure="[^"]*"><\/script>/.exec(html)?.[0] ?? '';

/** What a page of the shop has to tell: names and amounts of products, never whose. */
export interface MeasureEvent {
  event: 'begin_checkout' | 'purchase';
  /** An order's number, so that it is told once. */
  id?: string;
  value: number;
  currency: string;
  items: { id: string; name: string; price: number; quantity: number }[];
}
export const measureMark = (event: MeasureEvent): string => `<div hidden data-measure-event="${esc(JSON.stringify(event))}"></div>`;

export const MEASURE_SCRIPT = `(()=>{
const d=document,tag=d.currentScript;if(!tag)return;
const off=tag.dataset.measure===undefined;
let c;try{c=JSON.parse(tag.dataset.measure||tag.dataset.measureOff)}catch{return}
const w=c.words,framed=location.pathname==="/_/measure",under=location.pathname.startsWith("/_/");
const has=!!(c.analytics||c.ads||c.meta),hasAds=!!(c.ads||c.meta),KEY="uhlaka-consent";
const which=[c.analytics&&"Google Analytics",c.ads&&"Google Ads",c.meta&&"Meta"].filter(Boolean);
let ls=null;try{ls=localStorage}catch{}
const get=k=>{try{return JSON.parse(ls.getItem(k)||"null")}catch{return null}};
const put=(k,v)=>{try{ls.setItem(k,JSON.stringify(v))}catch{}};
let now=null;
const chosen=()=>{if(now)return now;const v=get(KEY);return v&&typeof v.at==="number"&&Date.now()-v.at<183*864e5&&Array.isArray(v.asked)&&which.every(s=>v.asked.includes(s))?v:null};
let started=false;const quiet=()=>off||(under&&!framed)||!!d.getElementById("uhlaka-bar");
const add=src=>{const s=d.createElement("script");s.async=true;s.src=src;d.head.append(s)};
let g=null,f=null;
const start=v=>{
 if(started||quiet()||!(v.stats||v.ads))return;started=true;
 try{if(d.referrer&&new URL(d.referrer).origin===location.origin&&new URL(d.referrer).pathname.startsWith("/_/"))Object.defineProperty(d,"referrer",{configurable:true,get:()=>location.origin+"/"})}catch{}
 const stats=!!(v.stats&&c.analytics),ads=!!(v.ads&&c.ads);
 if(stats||ads){
  window.dataLayer=window.dataLayer||[];g=function(){window.dataLayer.push(arguments)};window.gtag=g;
  const yes=x=>x?"granted":"denied";
  g("consent","default",{analytics_storage:yes(v.stats),ad_storage:yes(v.ads),ad_user_data:yes(v.ads),ad_personalization:yes(v.ads)});
  g("js",new Date());
  if(stats)g("config",c.analytics,{send_page_view:!framed,allow_google_signals:!!v.ads,allow_ad_personalization_signals:!!v.ads});
  if(ads)g("config",c.ads,{send_page_view:!framed,allow_enhanced_conversions:false});
  add("https://www.googletagmanager.com/gtag/js?id="+(stats?c.analytics:c.ads));
 }
 if(v.ads&&c.meta){
  f=window.fbq=function(){f.callMethod?f.callMethod.apply(f,arguments):f.queue.push(arguments)};
  if(!window._fbq)window._fbq=f;f.push=f;f.loaded=true;f.version="2.0";f.queue=[];
  f("set","autoConfig",false,c.meta);f("init",c.meta);if(!framed)f("track","PageView");
  add("https://connect.facebook.net/en_US/fbevents.js");
 }
 events();
};
const META={view_item:"ViewContent",add_to_cart:"AddToCart",begin_checkout:"InitiateCheckout",purchase:"Purchase",generate_lead:"Lead"};
const tell=e=>{
 const v=chosen()||{},money=typeof e.value==="number"?{value:e.value,currency:e.currency}:{};
 if(g&&v.stats&&c.analytics)g("event",e.event,{send_to:c.analytics,...money,...(e.id?{transaction_id:e.id}:{}),...(e.form?{form_id:e.form}:{}),...(e.items?{items:e.items.map(i=>({item_id:i.id,item_name:i.name,price:i.price,quantity:i.quantity}))}:{})});
 if(g&&v.ads&&c.ads&&c.adsLabel&&e.event==="purchase")g("event","conversion",{send_to:c.ads+"/"+c.adsLabel,...money,transaction_id:e.id});
 if(f)f("track",META[e.event],{...money,...(e.items?{content_type:"product",content_ids:e.items.map(i=>i.id)}:{})},e.id?{eventID:"order-"+e.id}:{});
};
const told=id=>{const l=get("uhlaka-told")||[];if(l.includes(id))return true;put("uhlaka-told",[...l,id].slice(-20));return false};
const product=form=>{
 let worth={};try{worth=JSON.parse(form.dataset.worth||"{}")}catch{}
 const k=(/(?:^|; )uhlaka_currency=([A-Z]{3})(?:;|$)/.exec(d.cookie)||[])[1],shown=form.querySelector(".buy-price [data-currency]:not([hidden])");
 const currency=k&&k in worth?k:shown&&shown.dataset.currency in worth?shown.dataset.currency:Object.keys(worth)[0];
 const h=d.querySelector('meta[property="og:title"]'),n=form.elements.quantity?Number(form.elements.quantity.value)||1:1;
 const item=q=>({id:form.dataset.product||"",name:h?h.content:"",price:(worth[currency]||0)/100,quantity:q});
 const said=(event,q)=>({event,...(currency?{value:Math.round(worth[currency]*q)/100,currency}:{}),items:[item(q)]});
 return{seen:()=>said("view_item",1),added:()=>said("add_to_cart",n)};
};
const events=()=>{
 if(framed){try{const m=parent.document.querySelector("[data-measure-event]");const e=JSON.parse(m.dataset.measureEvent);if(!e.id||!told(e.id))tell(e)}catch{}return}
 const buy=d.querySelector("form.buy[data-product]");if(buy)tell(product(buy).seen());
 lead();
};
let sent=null;try{sent=JSON.parse(sessionStorage.getItem("uhlaka-form")||"null");sessionStorage.removeItem("uhlaka-form")}catch{}
const lead=()=>{if(!sent)return;const one=sent;sent=null;if(location.hash==="#f-"+one.id+"-sent"||(one.from!==location.pathname&&!/-failed$/.test(location.hash)))tell({event:"generate_lead",form:one.name})};
d.addEventListener("submit",e=>{
 const form=e.target;if(!started||e.defaultPrevented||!(form instanceof HTMLFormElement))return;
 if(form.matches("form.buy[data-product]"))tell(product(form).added());
 else if(form.dataset.form&&form.elements.form)try{sessionStorage.setItem("uhlaka-form",JSON.stringify({id:form.elements.form.value,name:form.dataset.form,from:location.pathname}))}catch{}
});
if(framed){const v=has&&chosen();if(v)start(v);return}
const el=(name,attrs,...inside)=>{const e=d.createElement(name);for(const k in attrs)k==="onclick"?e.addEventListener("click",attrs[k]):e.setAttribute(k,attrs[k]);e.append(...inside);return e};
const css=".uh-ask,.uh-chat{position:fixed;z-index:30;box-sizing:border-box;padding:var(--t-space-md);background:var(--t-color-background);color:var(--t-color-text);border:1px solid var(--t-color-border);border-radius:var(--t-radius-md);box-shadow:0 6px 30px rgb(0 0 0/.25)}.uh-ask{inset-inline:max(1rem,calc(50vw - 24rem));bottom:1rem;max-height:calc(100vh - 2rem);overflow:auto}.uh-ask p,.uh-chat p{margin:0 0 var(--t-space-sm)}.uh-ask label{display:flex;gap:.6em;align-items:baseline;margin-bottom:var(--t-space-xs)}.uh-do{display:flex;flex-wrap:wrap;gap:var(--t-space-sm);align-items:center}.uh-text{padding:.3em 0;border:0;background:none;color:inherit;font:inherit;text-decoration:underline;cursor:pointer}.uh-chat-open{position:fixed;z-index:25;inset-inline-end:1rem;bottom:1rem}.uh-chat-open.uh-up{bottom:5rem}.uh-chat{z-index:26;inset-inline-end:1rem;bottom:1rem;width:min(23rem,calc(100vw - 2rem));height:min(36rem,calc(100vh - 2rem));display:flex;flex-direction:column}.uh-chat[hidden]{display:none}.uh-chat iframe{flex:1;width:100%;border:0}.uh-chat .uh-text{align-self:flex-end}@media print{.uh-ask,.uh-chat,.uh-chat-open{display:none}}";
const forget=()=>{
 const names=d.cookie.split("; ").map(x=>x.split("=")[0]).filter(n=>/^_(ga|gid|gat|gcl|gac|fb)/.test(n)),parts=location.hostname.split(".");
 for(const n of names){d.cookie=n+"=; Max-Age=0; Path=/";for(let i=0;i<parts.length-1;i++)d.cookie=n+"=; Max-Age=0; Path=/; Domain="+parts.slice(i).join(".")}
 try{for(const k of Object.keys(ls))if(/^_(gcl|fb|ga)/.test(k))ls.removeItem(k)}catch{}
};
let bar=null;
const close=()=>{if(bar)bar.remove();bar=null};
const choose=(stats,ads)=>{const was=started;now={at:Date.now(),asked:which,stats,ads};put(KEY,now);close();if(was||!(stats||ads))forget();if(was)location.reload();else{start(now);tellOnce()}};
const ask=focus=>{
 close();const v=chosen()||{};
 const box=(name,on)=>{const i=el("input",{type:"checkbox","data-measure-choice":name});i.checked=!!on;return i};
 const stats=box("stats",v.stats),ads=box("ads",v.ads);
 const list=el("div",{hidden:""},...(c.analytics?[el("label",{},stats,w.stats)]:[]),...(hasAds?[el("label",{},ads,w.ads)]:[]),el("p",{class:"uh-do"},el("button",{type:"button",class:"button","data-measure-save":"",onclick:()=>choose(stats.checked,ads.checked)},w.save)));
 const more=el("button",{type:"button",class:"uh-text","aria-expanded":"false","data-measure-choose":"",onclick:()=>{list.hidden=!list.hidden;more.setAttribute("aria-expanded",String(!list.hidden))}},w.choose);
 bar=el("section",{class:"uh-ask","aria-label":w.title,tabindex:"-1","data-measure-ask":""},
  el("p",{},w.ask.replace("{services}",which.join(", "))),
  el("p",{class:"uh-do"},el("button",{type:"button",class:"button","data-measure-yes":"",onclick:()=>choose(!!c.analytics,hasAds)},w.yes),el("button",{type:"button",class:"button","data-measure-no":"",onclick:()=>choose(false,false)},w.no),more),list);
 const skip=d.querySelector("body>.skip-link");if(skip)skip.after(bar);else d.body.prepend(bar);
 if(focus)bar.focus();
};
let toldHere=false;
const tellOnce=()=>{
 const v=chosen();if(toldHere||!under||!v||!(v.stats||v.ads)||!d.querySelector("[data-measure-event]"))return;toldHere=true;
 d.body.append(el("iframe",{src:"/_/measure",hidden:"",title:"","aria-hidden":"true",tabindex:"-1"}));
};
const chat=()=>{
 d.head.append(el("style",{},".site-footer{padding-bottom:5rem}"));
 const up=d.querySelector(".site-footer .to-top"),place=up&&getComputedStyle(up).position==="fixed"?" uh-up":"";
 if(c.tawk){d.body.append(el("a",{class:"button uh-chat-open"+place,href:"https://tawk.to/chat/"+c.tawk,target:"_blank",rel:"noopener noreferrer","data-chat-open":""},w.chat));return}
 const src="https://go.crisp.chat/chat/embed/?website_id="+c.crisp;let panel=null;
 const open=el("button",{type:"button",class:"button uh-chat-open"+place,"aria-expanded":"false","data-chat-open":"",onclick:()=>{
  if(!panel){
   const inside=el("div",{},el("p",{},w.chatAsk),el("p",{class:"uh-do"},el("button",{type:"button",class:"button","data-chat-load":"",onclick:()=>{const fr=el("iframe",{src,title:w.chat,referrerpolicy:"origin",sandbox:"allow-scripts allow-same-origin allow-forms allow-popups"});inside.replaceWith(fr);fr.focus()}},w.load),el("a",{href:src,target:"_blank",rel:"noopener noreferrer"},w.open)));
   panel=el("section",{class:"uh-chat","aria-label":w.chat,tabindex:"-1","data-chat":""},el("button",{type:"button",class:"uh-text","data-chat-close":"",onclick:()=>{panel.hidden=true;open.setAttribute("aria-expanded","false");open.focus()}},w.close),inside);
   panel.addEventListener("keydown",e=>{if(e.key==="Escape")panel.querySelector("[data-chat-close]").click()});
   open.after(panel);
  }
  panel.hidden=false;open.setAttribute("aria-expanded","true");panel.focus();
 }},w.chat);
 d.body.append(open);
};
const go=()=>{
 d.head.append(el("style",{},css));
 if(has){
  const place=d.querySelector(".site-footer>.site-in")||d.body;
  place.append(el("button",{type:"button",class:"uh-text","data-measure-settings":"",onclick:()=>ask(true)},w.settings));
  const v=chosen();
  if(v){start(v);tellOnce()}
  else if(!quiet()&&navigator.globalPrivacyControl!==true)ask(false);
 }
 if((c.crisp||c.tawk)&&!quiet())chat();
};
d.readyState==="loading"?d.addEventListener("DOMContentLoaded",go):go();
})();
`;
