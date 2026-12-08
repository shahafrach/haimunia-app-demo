// BOX-LOG · Studio F · shared art: bar, plates, symbol, reactions, illustrations.
// Every drawing reads colors from CSS tokens through currentColor / var(), never literals.
const ART = (() => {
  const C = { plate:'var(--color-plate)', edge:'var(--color-plate-edge)', steel:'var(--color-steel)', steel2:'var(--color-steel-2)', ink:'currentColor', line:'var(--color-line)' };
  // bar geometry (viewBox 0 0 360 176): axis y=86, floor y=164
  const AX = 86, MID = 180;
  const dy = (x, b) => b * ((x - MID) / MID) ** 2;
  const ang = (x, b) => Math.atan(2 * b * (x - MID) / (MID * MID)) * 180 / Math.PI;
  function plate(xc, b, opts = {}) {
    const y = AX + dy(xc, b), a = ang(xc, b);
    const cls = opts.cls ? ` class="${opts.cls}"` : '';
    if (opts.ghost) return `<g${cls} transform="translate(${xc} ${y}) rotate(${a})"><rect x="-8" y="-74" width="16" height="148" rx="3" fill="none" stroke="${C.line}" stroke-width="1.5" stroke-dasharray="5 5"/></g>`;
    return `<g${cls} transform="translate(${xc} ${y}) rotate(${a})"><g class="pl">
      <rect x="-9" y="-76" width="18" height="152" rx="3.5" fill="${C.plate}" stroke="${C.edge}" stroke-width="2.5"/>
      <rect x="-5" y="-68" width="10" height="136" rx="2" fill="none" stroke="${C.edge}" stroke-opacity=".35" stroke-width="1.5"/>
      <rect x="-3.5" y="-10" width="7" height="20" rx="1" fill="${C.steel}" stroke="${C.edge}" stroke-width="1"/></g></g>`;
  }
  function bar({ n = 0, max = 3, bend = 0, lift = 0, shadow = true, newIdx = -1, label = '' } = {}) {
    const pts = []; for (let x = 0; x <= 360; x += 10) pts.push(`${x},${(AX + dy(x, bend)).toFixed(2)}`);
    const knurl = []; for (let x = 112; x <= 248; x += 4) knurl.push(`<line x1="${x}" y1="${(AX - 2.5 + dy(x, bend)).toFixed(2)}" x2="${x + 3}" y2="${(AX + 2.5 + dy(x, bend)).toFixed(2)}"/>`);
    let plates = '';
    for (let i = 0; i < max; i++) {
      const L = 74 - i * 21, R = 286 + i * 21;
      const ghost = i >= n, cls = i === newIdx ? 'new' : '';
      plates += plate(L, bend, { ghost, cls }) + plate(R, bend, { ghost, cls });
    }
    const coll = [84, 276].map(x => `<rect x="${x - 4}" y="${AX - 13 + dy(x, bend)}" width="8" height="26" rx="2" fill="${C.steel}" stroke="${C.edge}" stroke-width="1.5" transform="rotate(${ang(x, bend)} ${x} ${AX + dy(x, bend)})"/>`).join('');
    const sh = shadow ? `<ellipse cx="180" cy="168" rx="${170 - lift * 1.2}" ry="${6 - lift * .05}" fill="black" opacity="${.45 - lift * .004}"/>` : '';
    return `<svg viewBox="0 -20 360 196" class="bar-svg" role="img" aria-label="${label}">${sh}<g transform="translate(0 ${-lift})">
      <polyline points="${pts.join(' ')}" fill="none" stroke="${C.edge}" stroke-width="8.5" stroke-linecap="round"/>
      <polyline points="${pts.join(' ')}" fill="none" stroke="${C.steel}" stroke-width="5.5" stroke-linecap="round"/>
      <g stroke="${C.steel2}" stroke-width="1">${knurl.join('')}</g>${coll}${plates}</g></svg>`;
  }
  // Symbol: a tally of five. Four plates, and the bar that strikes through them.
  function symbol({ size = 40, accent = true, title = 'BOX-LOG' } = {}) {
    return `<svg viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="${title}">
      <rect x="1" y="1" width="62" height="62" rx="6" fill="currentColor"/>
      <g fill="var(--sym-bg, var(--color-bg))">
        <rect x="12" y="19" width="7" height="26" rx="1.5"/><rect x="21" y="13" width="7" height="38" rx="1.5"/>
        <rect x="36" y="13" width="7" height="38" rx="1.5" ${accent ? 'fill="var(--color-accent)"' : ''}/><rect x="45" y="19" width="7" height="26" rx="1.5"/>
      </g>
      <rect x="4" y="29" width="56" height="6" rx="1.5" fill="var(--sym-bg, var(--color-bg))" stroke="currentColor" stroke-width="2.2" transform="rotate(-16 32 32)"/>
    </svg>`;
  }
  function wordmark({ h = 28 } = {}) {
    return `<span class="wm" style="--wm-h:${h}px" role="img" aria-label="BOX-LOG"><span>BOX</span><i aria-hidden="true"></i><span>LOG</span></span>`;
  }
  // hand-drawn reactions: one hand, one marker, same 3px wobble
  const R = 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"';
  const REACT = {
    chalk: `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path ${R} d="M10.5 20.5c-3.2.3-5.6-1.8-5.3-4.6.3-2.4 2.6-3.6 4.4-3.2.4-3 3.1-4.9 6-4.4 2.3.4 3.8 2.1 4.2 4 2.4-.6 4.9 1.1 5 3.6.2 2.8-2 4.7-4.6 4.5"/><path ${R} d="M12.8 24.6l-.6 2.3M16.6 23.2l.1 3.6M20.4 24.4l.9 2.2M7.6 9.2l-1.8-1.9M25.8 9.8l1.9-1.7M16.4 4.8l.1-2.2"/></svg>`,
    plate: `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path ${R} d="M16.2 3.6c7 .2 12.3 5.6 12.1 12.6-.2 6.9-5.8 12.1-12.6 11.9C8.8 27.9 3.6 22.3 3.8 15.6 4 8.6 9.4 3.4 16.2 3.6z"/><path ${R} d="M16 9.4c3.7 0 6.6 2.9 6.6 6.6 0 3.7-3 6.5-6.7 6.5-3.6-.1-6.4-3-6.4-6.6.1-3.6 2.9-6.5 6.5-6.5z"/><path ${R} d="M15.9 14.4c.9 0 1.6.7 1.6 1.6s-.7 1.6-1.6 1.6-1.6-.8-1.6-1.6.7-1.6 1.6-1.6z"/></svg>`,
    bell: `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path ${R} d="M11.6 11.2c-.3-3.1 1.6-5.6 4.5-5.7 2.9-.1 4.9 2.2 4.6 5.4"/><path ${R} d="M9.4 12.6c4.6-1.6 8.8-1.7 13.3.1 2.7 1.6 4 4.8 3.6 8-.4 3.6-2.6 6.2-6.2 6.7-2.6.3-5.3.3-7.9-.1-3.5-.6-5.8-3.4-6-6.9-.2-3.3 1-6.2 3.2-7.8z"/><path ${R} d="M13.2 19.2h5.4"/></svg>`,
  };
  const ILL = {
    kettlebell: `<svg viewBox="0 0 120 120" role="img" aria-label="קטלבל"><ellipse cx="60" cy="112" rx="40" ry="4" fill="black" opacity=".35"/><path d="M38 52c-6-30 50-30 44 0" fill="none" stroke="var(--color-steel)" stroke-width="10" stroke-linecap="round"/><path d="M38 52c-6-30 50-30 44 0" fill="none" stroke="var(--color-plate-edge)" stroke-width="2" stroke-linecap="round" opacity=".5"/><path d="M28 80c0-20 14-32 32-32s32 12 32 32c0 12-6 22-12 28H40c-6-6-12-16-12-28z" fill="var(--color-plate)" stroke="var(--color-plate-edge)" stroke-width="3"/><text x="60" y="88" text-anchor="middle" font-family="Karantina" font-weight="700" font-size="26" fill="var(--color-plate-edge)">24</text></svg>`,
    rest: `<svg viewBox="0 0 360 176" role="img" aria-label="יום מנוחה: המוט על המתקן"><g stroke="var(--color-line)" stroke-width="3" fill="none"><path d="M60 176V40M300 176V40"/><path d="M52 70h18v-14M308 70h-18v-14" stroke-width="4" stroke="var(--color-steel-2)"/></g><line x1="20" y1="62" x2="340" y2="62" stroke="var(--color-plate-edge)" stroke-width="8.5" stroke-linecap="round"/><line x1="20" y1="62" x2="340" y2="62" stroke="var(--color-steel)" stroke-width="5.5" stroke-linecap="round"/><text x="180" y="136" text-anchor="middle" font-family="Marker" font-size="50" fill="currentColor">מנוחה</text><path d="M110 150c46-5 94-6 140-1" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>`,
  };
  return { bar, symbol, wordmark, REACT, ILL, plate };
})();
