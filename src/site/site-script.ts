/**
 * The site's own small script (ADR 0107 d2, d4): the only other script a
 * public page may carry, beside the dark-mode switch's. It is written here,
 * served from the site's own address, and linked only by a page that holds
 * something that cannot work without it: today a countdown. Every other page
 * has no script.
 *
 * A countdown: the page says when it ends in words; this turns that into the
 * days, hours and minutes left, and at the end hides the block or says its
 * line. It reads and writes nothing else, and sends nothing anywhere.
 */
export const SITE_SCRIPT_PATH = '/assets/site.js';

export const SITE_SCRIPT = `(()=>{const go=()=>{for(const el of document.querySelectorAll(".countdown[data-until]")){const end=Date.parse(el.dataset.until||"");if(!Number.isFinite(end))continue;const units=(el.dataset.units||"days|hours|minutes").split("|");let timer=0;const tick=()=>{const left=Math.ceil((end-Date.now())/60000);if(left<=0){clearInterval(timer);if(el.dataset.end==="text"&&el.dataset.ended){el.textContent=el.dataset.ended;el.classList.add("countdown-ended")}else{const b=el.closest(".b");if(b)b.hidden=true}return}const parts=[Math.floor(left/1440),Math.floor(left%1440/60),left%60];el.replaceChildren(...parts.map((n,i)=>{const s=document.createElement("span");s.className="countdown-part";const strong=document.createElement("strong");strong.textContent=String(n);s.append(strong," ",units[i]||"");return s}));el.setAttribute("role","timer")};tick();timer=setInterval(tick,15000)}};document.readyState==="loading"?addEventListener("DOMContentLoaded",go):go()})();
`;

/** Whether a page's body holds something that needs the script. */
export const needsSiteScript = (body: string): boolean => body.includes('class="countdown"');
