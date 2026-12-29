// The look: a leafy branch above the title.

// Point on a cubic curve, t from 0 to 1.
const cubic = (p, t) => [0, 1].map((i) => (1 - t) ** 3 * p[0][i] + 3 * (1 - t) ** 2 * t * p[1][i] + 3 * (1 - t) * t * t * p[2][i] + t ** 3 * p[3][i]);

// Half-width of the blade along the midrib, t from stalk (0) to tip (1), blade length 1.
const TONES = 4;
const BEECH = { width: (t) => 0.27 * Math.sin(Math.PI * t ** 0.85) ** 0.85, bend: 0.06, veins: 6 };
const n = (value) => Math.round(value * 100) / 100;

// Markup of one leaf lying along the x axis, stalk at the origin.
function branchLeaf(length, tone, bendSign) {
  const { width, bend, veins } = BEECH;
  const spine = (t) => bend * bendSign * Math.sin(Math.PI * t);
  const along = (t, y) => `${n(t * length)} ${n(y * length)}`;
  const steps = 34;
  const ts = Array.from({ length: steps + 1 }, (_, i) => i / steps);
  const rib = ts.toReversed().map((t) => along(t, spine(t))).join('L');
  const half = (sign) => `M${ts.map((t) => along(t, spine(t) + sign * width(t))).join('L')}L${rib}z`;
  let lines = '';
  for (let i = 0; i < veins; i++) {
    const t = 0.1 + (i / veins) * 0.72;
    const end = Math.min(0.97, t + 0.15);
    for (const sign of [-1, 1]) {
      lines += `M${along(t, spine(t))}Q${along(t + 0.09, spine(t) + sign * width(end) * 0.35)} ${along(end, spine(end) + sign * width(end) * 0.82)}`;
    }
  }
  const stroke = Math.max(0.5, length * 0.016);
  const vein = `fill="none" stroke="var(--t${tone}v)" stroke-linecap="round"`;
  return `<path d="M${along(-0.17, -0.03 * bendSign)}Q${along(-0.08, 0)} 0 0" fill="none" stroke="var(--t${tone}d)" stroke-width="${n(stroke * 2)}" stroke-linecap="round"/>
    <path d="${half(-1)}" fill="url(#f1-${tone}-light)"/><path d="${half(1)}" fill="url(#f1-${tone}-dark)"/>
    <path d="${lines}" ${vein} stroke-width="${n(stroke * 0.7)}" opacity=".6"/>
    <path d="M${ts.slice(0, -1).map((t) => along(t, spine(t))).join('L')}" ${vein} stroke-width="${n(stroke * 1.3)}" opacity=".9"/>`;
}

const gradients = () => Array.from({ length: TONES }, (_, i) => i + 1).map((tone) =>
  [['light', 'a', 'b'], ['dark', 'c', 'd']].map(([side, from, to]) =>
    `<linearGradient id="f1-${tone}-${side}" x1="0" y1="0" x2=".7" y2="1"><stop style="stop-color:var(--t${tone}${from})"/><stop offset="1" style="stop-color:var(--t${tone}${to})"/></linearGradient>`).join('')).join('');

const MAIN = [[312, -14], [246, 22], [150, 4], [34, 24]];
const TWIG = [[262, 5], [236, 16], [232, 34], [226, 62]];
// [curve, position on it, angle, length, tone, shape bend]
const BRANCH_LEAVES = [
  [MAIN, 0.1, 100, 50, 4, 1], [MAIN, 0.3, 200, 34, 4, -1], [MAIN, 0.62, 205, 30, 4, 1],
  [TWIG, 0.42, 38, 40, 2, 1], [TWIG, 0.6, 150, 32, 4, -1], [TWIG, 0.8, 60, 36, 1, -1], [TWIG, 1, 102, 38, 3, 1],
  [MAIN, 0.2, 62, 46, 1, -1], [MAIN, 0.43, 142, 36, 2, -1], [MAIN, 0.55, 128, 30, 1, 1],
  [MAIN, 0.7, 148, 28, 2, 1], [MAIN, 0.82, 202, 26, 1, 1], [MAIN, 0.88, 146, 22, 3, -1], [MAIN, 1, 170, 28, 1, -1],
];

function branchMarkup() {
  const path = ([a, b, c, d]) => `M${a}C${b} ${c} ${d}`;
  const stem = (curve, width) => `<path d="${path(curve)}" stroke="var(--bark-dark)" stroke-width="${width}"/>
    <path d="${path(curve)}" stroke="var(--bark-light)" stroke-width="${width * 0.4}" transform="translate(0 ${-width * 0.2})"/>`;
  const leaves = BRANCH_LEAVES.map(([curve, t, angle, length, tone, bend]) => {
    const [x, y] = cubic(curve, t);
    const rad = (angle * Math.PI) / 180;
    const gap = length * 0.15;
    // Keep the lit half on top whichever way the leaf points.
    const flip = Math.cos(rad) < 0 ? ' scale(1 -1)' : '';
    return `<g transform="translate(${n(x + Math.cos(rad) * gap)} ${n(y + Math.sin(rad) * gap)}) rotate(${angle})${flip}">${branchLeaf(length, tone, bend)}</g>`;
  }).join('');
  return `<svg viewBox="0 0 300 150"><defs>${gradients()}</defs><g fill="none" stroke-linecap="round">${stem(TWIG, 2)}${stem(MAIN, 3.2)}</g>${leaves}</svg>`;
}

export function initTheme() {
  const holder = document.createElement('div');
  holder.className = 'branch';
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = branchMarkup();
  document.querySelector('header').before(holder);
}
