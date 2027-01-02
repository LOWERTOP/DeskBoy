// 内置喂食物件图：精致扁平贴纸风（奶油橙蓝、深棕描边、渐变+高光+投影），
// 透明底矢量 SVG，大尺寸不糊。桌宠画布与桌面全屏 fx 层共用同一套。
const svg = inner => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${inner}</svg>`);
const S = 'stroke="#4a2c1a" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"';
const SHADOW = '<ellipse cx="60" cy="106" rx="34" ry="7" fill="#4a2c1a" opacity="0.16"/>';
const HI = '<ellipse cx="42" cy="34" rx="14" ry="7" fill="#ffffff" opacity="0.55" transform="rotate(-24 42 34)"/>';

export const FEED_BUILTIN_SVG = {
  cake: svg(`${SHADOW}
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd9a0"/><stop offset="1" stop-color="#f0a35e"/></linearGradient></defs>
    <path d="M20 62 L100 62 L92 102 L28 102 Z" fill="url(#g)" ${S}/>
    <path d="M27 82 L93 82 L90 94 L30 94 Z" fill="#e4572e" opacity="0.85"/>
    <path d="M20 62 Q32 44 46 60 Q58 42 72 59 Q88 44 100 62 L100 72 Q88 62 76 72 Q62 60 50 72 Q34 60 20 72 Z" fill="#fff6e8" ${S}/>
    <circle cx="38" cy="54" r="3" fill="#8ecae6"/><circle cx="62" cy="50" r="3" fill="#e4572e"/><circle cx="82" cy="55" r="3" fill="#7fc8bc"/>
    <circle cx="60" cy="36" r="14" fill="#d93b2b" ${S}/>
    <ellipse cx="54" cy="30" rx="5" ry="3.4" fill="#ffffff" opacity="0.75" transform="rotate(-24 54 30)"/>
    <path d="M60 23 Q66 10 80 8" fill="none" ${S}/>
    <path d="M72 10 Q84 4 90 12 Q80 18 72 10 Z" fill="#5da85f" ${S}/>`),
  bone: svg(`${SHADOW}
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset="1" stop-color="#f0dcbc"/></linearGradient></defs>
    <path d="M36 42 a16 16 0 1 1 15-20 a16 16 0 1 1 17 10 L84 48 a16 16 0 1 1 10 17 a16 16 0 1 1-20 15 L58 64 a16 16 0 1 1-17-10 a16 16 0 1 1-5-12 Z" fill="url(#g)" ${S}/>
    <path d="M48 44 L74 70" stroke="#e3c898" stroke-width="7" stroke-linecap="round" opacity="0.8"/>
    ${HI}`),
  jelly: svg(`${SHADOW}
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a8e0d2"/><stop offset="1" stop-color="#4fae9d"/></linearGradient></defs>
    <ellipse cx="60" cy="98" rx="42" ry="9" fill="#f2e3c6" ${S}/>
    <path d="M26 96 Q18 46 60 42 Q102 46 94 96 Z" fill="url(#g)" ${S}/>
    <path d="M40 66 q8-10 16 0 M64 78 q8-10 16 0 M44 84 q6-8 12 0" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" opacity="0.85"/>
    <circle cx="46" cy="72" r="4" fill="#ffffff" opacity="0.5"/><circle cx="76" cy="60" r="3" fill="#ffffff" opacity="0.5"/>
    <circle cx="60" cy="30" r="11" fill="#d93b2b" ${S}/>
    <ellipse cx="55" cy="25" rx="4" ry="2.6" fill="#ffffff" opacity="0.75" transform="rotate(-24 55 25)"/>
    <path d="M60 20 Q65 10 76 8" fill="none" ${S}/>${HI}`),
  chips: svg(`${SHADOW}
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc46b"/><stop offset="1" stop-color="#ef8f2e"/></linearGradient></defs>
    <path d="M34 16 L86 16 L94 104 L26 104 Z" fill="url(#g)" ${S}/>
    <path d="M34 16 L86 16 L88 36 L32 36 Z" fill="#e4572e" ${S}/>
    <path d="M38 22 l6 8 M54 22 l6 8 M70 22 l6 8" stroke="#fff3e0" stroke-width="4" stroke-linecap="round"/>
    <circle cx="60" cy="70" r="21" fill="#fff6e8" ${S}/>
    <path d="M44 70 q16-15 32 0 q-16 15-32 0 Z" fill="#f6c177" ${S}/>
    <circle cx="53" cy="66" r="2.6" fill="#4a2c1a"/><circle cx="67" cy="66" r="2.6" fill="#4a2c1a"/>
    <path d="M53 76 q7 5 14 0" fill="none" stroke="#4a2c1a" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M36 44 L32 96" stroke="#ffffff" stroke-width="6" stroke-linecap="round" opacity="0.35"/>`),
  chocolate: svg(`${SHADOW}
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#96613a"/><stop offset="1" stop-color="#5f3a1f"/></linearGradient></defs>
    <rect x="30" y="14" width="60" height="88" rx="9" fill="url(#g)" ${S}/>
    <path d="M30 43 L90 43 M30 72 L90 72 M60 14 L60 102" stroke="#4a2c1a" stroke-width="4"/>
    <rect x="37" y="21" width="16" height="15" rx="4" fill="#ffffff" opacity="0.18"/>
    <rect x="67" y="50" width="16" height="15" rx="4" fill="#ffffff" opacity="0.14"/>
    <path d="M30 84 L90 68 L90 102 L30 102 Z" fill="#e4572e" ${S}/>
    <path d="M30 84 L90 68 L90 78 L30 94 Z" fill="#f2a541"/>
    <circle cx="60" cy="90" r="8" fill="#fff6e8" ${S}/>
    <path d="M55 90 q5-5 10 0 q-5 5-10 0" fill="#f6c177"/>`),
  gum: svg(`${SHADOW}
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bfe3f5"/><stop offset="1" stop-color="#5da9cf"/></linearGradient></defs>
    <rect x="22" y="38" width="76" height="44" rx="13" fill="url(#g)" ${S}/>
    <path d="M22 53 L98 53 M22 68 L98 68" stroke="#ffffff" stroke-width="5" opacity="0.8"/>
    <circle cx="44" cy="60" r="9" fill="#fff6e8" ${S}/>
    <circle cx="70" cy="60" r="9" fill="#ffd9e8" ${S}/>
    <ellipse cx="41" cy="56" rx="3" ry="2" fill="#ffffff"/>
    <path d="M34 30 q6-10 14-4 M58 28 q8-8 15-1" fill="none" stroke="#8ecae6" stroke-width="5" stroke-linecap="round"/>
    ${HI}`),
  lollipop: svg(`${SHADOW}
    <defs><radialGradient id="g" cx="0.38" cy="0.34" r="0.85"><stop offset="0" stop-color="#ff9d7a"/><stop offset="1" stop-color="#d93b2b"/></radialGradient></defs>
    <path d="M60 64 L60 110" stroke="#f2e3c6" stroke-width="11" stroke-linecap="round"/>
    <path d="M60 64 L60 110" stroke="#4a2c1a" stroke-width="11" stroke-linecap="round" opacity="0.12"/>
    <circle cx="60" cy="44" r="34" fill="url(#g)" ${S}/>
    <path d="M60 44 m-21 0 a21 21 0 1 1 21 21 a14 14 0 1 0-14-14 a8 8 0 1 1 8 8" fill="none" stroke="#fff6e8" stroke-width="7" stroke-linecap="round"/>
    <ellipse cx="45" cy="28" rx="11" ry="6" fill="#ffffff" opacity="0.6" transform="rotate(-26 45 28)"/>
    <path d="M84 66 l10 12 l-16 2 Z" fill="#f2a541" ${S}/>`),
};
