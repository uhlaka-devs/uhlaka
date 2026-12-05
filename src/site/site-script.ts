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
 */
export const SITE_SCRIPT_PATH = '/assets/site.js';

export const SITE_SCRIPT = `(()=>{const go=()=>{for(const el of document.querySelectorAll(".countdown[data-until]")){const end=Date.parse(el.dataset.until||"");if(!Number.isFinite(end))continue;const units=(el.dataset.units||"days|hours|minutes").split("|");let timer=0;const tick=()=>{const left=Math.ceil((end-Date.now())/60000);if(left<=0){clearInterval(timer);if(el.dataset.end==="text"&&el.dataset.ended){el.textContent=el.dataset.ended;el.classList.add("countdown-ended")}else{const b=el.closest(".b");if(b)b.hidden=true}return}const parts=[Math.floor(left/1440),Math.floor(left%1440/60),left%60];el.replaceChildren(...parts.map((n,i)=>{const s=document.createElement("span");s.className="countdown-part";const strong=document.createElement("strong");strong.textContent=String(n);s.append(strong," ",units[i]||"");return s}));el.setAttribute("role","timer")};tick();timer=setInterval(tick,15000)}};const pop=()=>{const all=[...document.querySelectorAll(".popup[data-popup]")];if(!all.length||!HTMLElement.prototype.hasOwnProperty("popover"))return;let ls=null;try{ls=localStorage}catch{}const get=k=>{try{return JSON.parse(ls.getItem(k)||"null")}catch{return null}};const put=(k,v)=>{try{ls.setItem(k,JSON.stringify(v))}catch{}};const now=Date.now(),days={"7d":7,"30d":30};let done=false;for(const el of all){const key="uhlaka-popup:"+el.id,often=el.dataset.often||"visit";let back=null;el.addEventListener("beforetoggle",e=>{if(e.newState==="open")back=document.activeElement});el.addEventListener("toggle",e=>{if(e.newState==="open"){done=true;if(often!=="always")put(key,{at:Date.now()});el.focus({preventScroll:true})}else if(back&&back.isConnected&&(el.contains(document.activeElement)||document.activeElement===document.body))back.focus({preventScroll:true})});const when=el.dataset.popup;if(when==="button")continue;const seen=often==="always"?null:get(key);if(seen&&typeof seen.at==="number"){if(often==="visit"){if(now-seen.at<18e5){put(key,{at:now});continue}}else if(now-seen.at<(days[often]||0)*864e5)continue}const open=()=>{if(done||document.querySelector(":popover-open"))return;done=true;try{el.showPopover()}catch{}};if(when==="now")open();else if(when==="5s"||when==="15s")setTimeout(open,parseInt(when,10)*1e3);else if(when==="half"){const on=()=>{const max=document.documentElement.scrollHeight-innerHeight;if(max>0&&scrollY>=max/2){removeEventListener("scroll",on);open()}};addEventListener("scroll",on,{passive:true})}else if(when==="leave"&&matchMedia("(min-width:48rem) and (hover:hover)").matches)document.addEventListener("mouseout",e=>{if(!e.relatedTarget&&e.clientY<=0)open()})}};const go2=()=>{go();pop()};document.readyState==="loading"?addEventListener("DOMContentLoaded",go2):go2()})();
`;

/** Whether a page's body holds something that needs the script. */
export const needsSiteScript = (body: string): boolean => body.includes('class="countdown"') || body.includes(' data-popup="');
