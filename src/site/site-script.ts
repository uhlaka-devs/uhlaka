/**
 * The site's own small script (ADR 0107 d2, d4): the only other script a
 * public page may carry, beside the dark-mode switch's. It is written here,
 * served from the site's own address, and linked only by a page that holds
 * something that cannot work without it: a countdown or a pop-up. Every other
 * page has no script. It sends nothing anywhere.
 *
 * A countdown: the page says when it ends in words; this turns that into the
 * days, hours and minutes left, and at the end hides the block or says its
 * line.
 *
 * A pop-up (ADR 0107 d4) is the browser's own popover, so a button opens it,
 * and Escape or a click outside closes it, without this. This opens it by its
 * "when" (`data-popup`), at most one by itself on a page, moves the focus into
 * it and back, and keeps "how often" (`data-often`) in `localStorage` only,
 * and only once the visitor has seen it: never a cookie. A visit is a run of
 * pages with less than 30 minutes between them.
 *
 * A form (ADR 0107 d5): a field shown on a condition (`data-when`, `data-is`)
 * is hidden and turned off, so it is neither checked nor sent, until the
 * field it waits for holds its value; a form in steps (`data-steps`) shows one
 * step at a time, with Back, Next and where the visitor is, and checks a
 * step before the next; a file field says at once when there are too many
 * files or one is too large. Without this the form is one long form, and the
 * server checks the same.
 *
 * The cart's count (ADR 0117 d4): beside the cart in the header, the number of
 * things in it, read from the cookie `uhlaka_items` the shop sets (a number,
 * nothing else), so the page is the same for every visitor. Without this the
 * cart is there without its number. The same for what is new where a visitor
 * signed in follows (ADR 0120 d5): the bell in the header shows, with its
 * number, only while the cookie `uhlaka_notices` holds one.
 *
 * Another service's player (ADR 0125 d1): a card stands in its place, with
 * its address (`data-embed-src`, made by the site, never typed by the
 * author); this shows the card's Load button and, when it is pressed, puts
 * the player there, the same frame the site draws when the owner chose to
 * load players at once. It keeps nothing: the next page asks again.
 *
 * The buyer's currency (ADR 0134 d3): a page draws each price in every
 * currency the shop sells in, the language's shown; this shows the one in the
 * cookie `uhlaka_currency` (a code, set by `/_/currency`), changes the words
 * of a product's combinations, and marks it in the switcher. Without this the
 * page shows its language's currency, and the cart the buyer's.
 */
export const SITE_SCRIPT_PATH = '/assets/site.js';

export const SITE_SCRIPT = `(()=>{const ck=()=>document.cookie;const go=()=>{for(const el of document.querySelectorAll(".countdown[data-until]")){const end=Date.parse(el.dataset.until||"");if(!Number.isFinite(end))continue;const units=(el.dataset.units||"days|hours|minutes").split("|");let timer=0;const tick=()=>{const left=Math.ceil((end-Date.now())/60000);if(left<=0){clearInterval(timer);if(el.dataset.end==="text"&&el.dataset.ended){el.textContent=el.dataset.ended;el.classList.add("countdown-ended")}else{const b=el.closest(".b");if(b)b.hidden=true}return}const parts=[Math.floor(left/1440),Math.floor(left%1440/60),left%60];el.replaceChildren(...parts.map((n,i)=>{const s=document.createElement("span");s.className="countdown-part";const strong=document.createElement("strong");strong.textContent=String(n);s.append(strong," ",units[i]||"");return s}));el.setAttribute("role","timer")};tick();timer=setInterval(tick,15000)}};const pop=()=>{const all=[...document.querySelectorAll(".popup[data-popup]")];if(!all.length||!HTMLElement.prototype.hasOwnProperty("popover"))return;let ls=null;try{ls=localStorage}catch{}const get=k=>{try{return JSON.parse(ls.getItem(k)||"null")}catch{return null}};const put=(k,v)=>{try{ls.setItem(k,JSON.stringify(v))}catch{}};const now=Date.now(),days={"7d":7,"30d":30};let done=false;for(const el of all){const key="uhlaka-popup:"+el.id,often=el.dataset.often||"visit";let back=null;el.addEventListener("beforetoggle",e=>{if(e.newState==="open")back=document.activeElement});el.addEventListener("toggle",e=>{if(e.newState==="open"){done=true;if(often!=="always")put(key,{at:Date.now()});el.focus({preventScroll:true})}else if(back&&back.isConnected&&(el.contains(document.activeElement)||document.activeElement===document.body))back.focus({preventScroll:true})});const when=el.dataset.popup;if(when==="button")continue;const seen=often==="always"?null:get(key);if(seen&&typeof seen.at==="number"){if(often==="visit"){if(now-seen.at<18e5){put(key,{at:now});continue}}else if(now-seen.at<(days[often]||0)*864e5)continue}const open=()=>{if(done||document.querySelector(":popover-open"))return;done=true;try{el.showPopover()}catch{}};if(when==="now")open();else if(when==="5s"||when==="15s")setTimeout(open,parseInt(when,10)*1e3);else if(when==="half"){const on=()=>{const max=document.documentElement.scrollHeight-innerHeight;if(max>0&&scrollY>=max/2){removeEventListener("scroll",on);open()}};addEventListener("scroll",on,{passive:true})}else if(when==="leave"&&matchMedia("(min-width:48rem) and (hover:hover)").matches)document.addEventListener("mouseout",e=>{if(!e.relatedTarget&&e.clientY<=0)open()})}};const forms=()=>{for(const form of document.querySelectorAll("form.form")){const conds=[...form.querySelectorAll("[data-when]")];const controls=el=>[...el.querySelectorAll("input,select,textarea")];const valuesOf=name=>[...form.elements].filter(e=>e.name===name&&!e.disabled&&(e.type==="checkbox"||e.type==="radio"?e.checked:true)).map(e=>String(e.value||"").trim()).filter(Boolean);const update=()=>{for(const c of conds){const v=valuesOf(c.dataset.when);const on=c.dataset.is?v.includes(c.dataset.is):v.length>0;c.hidden=!on;for(const el of controls(c)){el.disabled=!on;if(c.dataset.required==="1"&&el.type!=="checkbox")el.required=on}}};if(conds.length){form.addEventListener("input",update);form.addEventListener("change",update);update()}for(const el of form.querySelectorAll("input[type=file][data-most]")){el.addEventListener("change",()=>{const most=Number(el.dataset.most)||1,max=Number(el.dataset.max)||0,list=[...(el.files||[])];el.setCustomValidity(list.length>most?el.dataset.tooMany||"":max&&list.some(f=>f.size>max)?el.dataset.tooLarge||"":"");if(!el.checkValidity())el.reportValidity()})}const steps=[...form.querySelectorAll(".form-step")];if(!form.dataset.steps||steps.length<2)continue;const end=[form.querySelector(".form-consent"),form.querySelector(".form-submit")].filter(Boolean);const nav=document.createElement("p");nav.className="form-step-nav";const count=document.createElement("span");count.className="form-step-count";count.setAttribute("aria-live","polite");const back=document.createElement("button");back.type="button";back.className="button quiet";back.textContent=form.dataset.back||"Back";const next=document.createElement("button");next.type="button";next.className="button";next.textContent=form.dataset.next||"Next";nav.append(count,back,next);steps[steps.length-1].after(nav);let at=0;const show=(i,focus)=>{at=i;steps.forEach((s,j)=>{s.hidden=j!==i});for(const e of end)e.hidden=i!==steps.length-1;back.hidden=i===0;next.hidden=i===steps.length-1;count.textContent=(form.dataset.stepOf||"{n} / {total}").replace("{n}",String(i+1)).replace("{total}",String(steps.length));if(focus){const first=controls(steps[i]).find(e=>!e.disabled);if(first)first.focus()}};next.addEventListener("click",()=>{for(const el of controls(steps[at]))if(!el.disabled&&!el.checkValidity()){el.reportValidity();return}show(at+1,true)});back.addEventListener("click",()=>show(at-1,true));form.addEventListener("invalid",e=>{const i=steps.findIndex(s=>s.contains(e.target));if(i>=0&&i!==at)show(i,false)},true);show(0,false)}};const cart=()=>{const k=ck(),n=Number((/(?:^|; )uhlaka_items=([0-9]{1,3})/.exec(k)||[])[1]||0);for(const el of document.querySelectorAll("[data-cart-count]")){el.textContent=n>0?String(n):"";el.hidden=!(n>0)}const m=Number((/(?:^|; )uhlaka_notices=([0-9]{1,2})/.exec(k)||[])[1]||0);for(const el of document.querySelectorAll("[data-notices-link]")){const c=el.querySelector("[data-notice-count]");if(c)c.textContent=m>0?String(m):"";el.hidden=!(m>0)}};const embeds=()=>{for(const el of document.querySelectorAll(".embed-ask[data-embed-src]")){const b=el.querySelector("[data-embed-load]");if(!b)continue;b.hidden=false;b.addEventListener("click",()=>{const f=document.createElement("iframe");f.src=el.dataset.embedSrc||"";f.title=el.dataset.embedTitle||"";f.referrerPolicy="strict-origin-when-cross-origin";f.setAttribute("sandbox","allow-scripts allow-same-origin allow-popups allow-presentation");f.allow="autoplay; encrypted-media; fullscreen; picture-in-picture";f.allowFullscreen=true;el.replaceChildren(f);el.classList.remove("embed-ask");el.removeAttribute("data-embed-src");f.focus()},{once:true})}};const money=()=>{const c=(/(?:^|; )uhlaka_currency=([A-Z]{3})(?:;|$)/.exec(ck())||[])[1];if(!c||!document.querySelector('[data-currency="'+c+'"],[data-currency-to="'+c+'"]'))return;for(const el of document.querySelectorAll("[data-currency]"))el.hidden=el.dataset.currency!==c;for(const el of document.querySelectorAll("option[data-money]")){try{const m=JSON.parse(el.dataset.money||"{}");if(typeof m[c]==="string")el.textContent=m[c]}catch{}}for(const el of document.querySelectorAll("[data-currency-to]")){if(el.dataset.currencyTo===c)el.setAttribute("aria-current","true");else el.removeAttribute("aria-current")}};const go2=()=>{go();pop();forms();cart();money();embeds()};addEventListener("pageshow",e=>{if(e.persisted){cart();money()}});document.readyState==="loading"?addEventListener("DOMContentLoaded",go2):go2()})();
`;

/** Whether a page's body holds something that needs the script. */
export const needsSiteScript = (body: string): boolean =>
  body.includes('class="countdown"') || body.includes(' data-popup="') || body.includes(' data-steps="') || body.includes(' data-when="') || body.includes(' data-most="') || body.includes(' data-cart-count') || body.includes(' data-notices-link') || body.includes(' data-embed-src="') || body.includes(' data-currency-to="') || body.includes(' data-currency="');
