'use strict';

// Bar charts as plain SVG, made on the server. The page has no JavaScript, so
// the tooltip is the SVG <title> (shown when the mouse is on the bar, or on a
// long press on a phone). Every chart also has a table under it.

const W = 520;
const H = 220;
const PAD = { top: 12, right: 4, bottom: 28, left: 30 };
const RADIUS = 4;
const GAP = 2;

const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => Math.round(n * 10) / 10;

// A step of 1, 2 or 5 times a power of ten, so the axis has round numbers.
function niceMax(max, lines = 4) {
    const raw = Math.max(max, 1) / lines;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw);
    return { top: Math.max(1, Math.round(step)) * lines, step: Math.max(1, Math.round(step)) };
}

// A bar with rounded top corners, standing on y0.
function barPath(x, y, w, h, rounded) {
    if (h <= 0) return '';
    const r = rounded ? Math.min(RADIUS, w / 2, h) : 0;
    return `M${num(x)},${num(y + h)}V${num(y + r)}${r ? `Q${num(x)},${num(y)} ${num(x + r)},${num(y)}` : ''}H${num(x + w - r)}`
        + `${r ? `Q${num(x + w)},${num(y)} ${num(x + w)},${num(y + r)}` : ''}V${num(y + h)}Z`;
}

// items: [{ label, faded?, values: { key: number } }]
// series: [{ key, name, color }]. stacked: one bar per item, else bars side by side.
function barChart({ items, series, stacked = false, title }) {
    const plotW = W - PAD.left - PAD.right;
    const plotH = H - PAD.top - PAD.bottom;
    const totals = items.map((it) => (stacked
        ? series.reduce((s, se) => s + (it.values[se.key] || 0), 0)
        : Math.max(...series.map((se) => it.values[se.key] || 0))));
    const { top, step } = niceMax(Math.max(0, ...totals));
    const y = (v) => PAD.top + plotH - (v / top) * plotH;
    const band = plotW / items.length;
    const out = [];

    for (let v = 0; v <= top; v += step) {
        out.push(`<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${num(y(v))}" y2="${num(y(v))}" class="grid${v === 0 ? ' base' : ''}"/>`);
        out.push(`<text x="${PAD.left - 8}" y="${num(y(v) + 4)}" class="axis" text-anchor="end">${v}</text>`);
    }
    const every = items.length > 10 ? 2 : 1;
    items.forEach((it, i) => {
        const x0 = PAD.left + i * band;
        if (stacked) {
            const w = Math.min(30, band * 0.6);
            const x = x0 + (band - w) / 2;
            let base = 0;
            const shown = series.filter((se) => it.values[se.key] > 0);
            shown.forEach((se, j) => {
                const v = it.values[se.key];
                const yTop = y(base + v);
                // 2px gap between the parts of one bar.
                const h = y(base) - yTop - (j > 0 ? GAP : 0);
                out.push(`<path d="${barPath(x, yTop, w, h, j === shown.length - 1)}" fill="${se.color}"/>`);
                base += v;
            });
        } else {
            const k = series.length;
            const w = Math.min(16, (band * 0.72 - GAP * (k - 1)) / k);
            const start = x0 + (band - (w * k + GAP * (k - 1))) / 2;
            series.forEach((se, j) => {
                const v = it.values[se.key] || 0;
                out.push(`<path d="${barPath(start + j * (w + GAP), y(v), w, y(0) - y(v), true)}" fill="${se.color}"/>`);
            });
        }
        if (i % every === (items.length - 1) % every) {
            out.push(`<text x="${num(x0 + band / 2)}" y="${H - 8}" class="axis${it.faded ? ' faded' : ''}" text-anchor="middle">${esc(it.label)}</text>`);
        }
        // A hit area as big as the whole column, with the numbers of this column.
        const tip = `${it.label}: ${series.map((se) => `${se.name} ${it.values[se.key] || 0}`).join(', ')}`;
        out.push(`<rect x="${num(x0)}" y="${PAD.top}" width="${num(band)}" height="${plotH}" class="hit"><title>${esc(tip)}</title></rect>`);
    });

    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${out.join('')}</svg>`;
}

const CHART_STYLE = `
.legend { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 0 0 8px; padding: 0; list-style: none; font-size: .85rem; color: var(--soft); }
.legend li { display: flex; align-items: center; gap: 6px; }
.legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
svg.chart { width: 100%; height: auto; display: block; }
svg.chart .grid { stroke: var(--line); stroke-width: 1; }
svg.chart .grid.base { stroke: #3a3d4a; }
svg.chart .axis { fill: var(--soft); font-size: 14px; font-variant-numeric: tabular-nums; }
svg.chart .axis.faded { opacity: .45; }
svg.chart .hit { fill: transparent; }
svg.chart .hit:hover { fill: rgba(255, 255, 255, .04); }
details.data { margin-top: 10px; font-size: .85rem; }
details.data summary { cursor: pointer; color: var(--soft); }
`;

module.exports = { barChart, niceMax, CHART_STYLE };
