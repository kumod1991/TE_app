// Ranking and summaries for FinEdge > Insider Activity. Pure functions, no React.
// Stock fields come from get_insider_market(): b/x bought and sold (Rs crore), pb/ps by promoters, mc market cap, bn/sn people,
// cb/cs most people on one side inside 30 days, dip % below the four-month high, avg split-adjusted buy price, pm/pf/pt pledged, freed, taken (% of company).

const n = v => (Number.isFinite(+v) && v != null ? +v : 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const cr = v => {
    const a = Math.abs(v);
    if (a > 0 && a < 0.01) return `₹${Math.round(a * 1e7).toLocaleString("en-IN")}`;
    if (a > 0 && a < 0.1) return `₹${(a * 100).toFixed(1)} lakh`;
    return `₹${a >= 100 ? Math.round(a).toLocaleString("en-IN") : a >= 1 ? a.toFixed(1) : a.toFixed(2)} Cr`;
};
export const pctText = v => { const a = Math.abs(v); return a < 0.01 ? "<0.01%" : `${a.toFixed(a >= 10 ? 1 : 2)}%`; };
// Market cap, unless the share count in the filings, at today's price, disagrees by 2 to 20 times (usually a stale count after a split or bonus).
// Beyond 20 times the filing's own percentage is the likelier mistake, so market cap is kept.
export function worth(s) {
    const m = n(s.mc), f = n(s.fv), r = m && f ? Math.max(m / f, f / m) : 0;
    return !m ? f || null : r > 2 && r < 20 ? f : m;
}
const STATE = /\b(president of india|governor of|government of|govt\.? of)\b/i;
const byState = l => !!l?.length && STATE.test(l[0].n);
const ofCompany = (v, s) => { const w = worth(s); return w > 0 ? 100 * v / w : null; };
const sizePts = p => (p == null ? 0 : clamp(20 * Math.log10(p / 0.01), 0, 45));     // 0.01% of the company = 0, 0.1% = 20, 1% = 40
export const strength = (p, warn) => (p >= 60 ? (warn ? "High" : "Strong") : p >= 35 ? (warn ? "Medium" : "Moderate") : warn ? "Low" : "Mild");
const big = (v, p) => v >= 1 || (v >= 0.25 && p != null && p >= 0.05);               // token trades are left out

export function buySignal(s) {
    const b = n(s.b), x = n(s.x), net = b - x, p = ofCompany(net, s);
    if (net <= 0 || x > b / 2 || !big(b, ofCompany(b, s))) return null;
    const why = []; let pts = sizePts(p);
    if (n(s.pb) >= b / 2 && !n(s.ps)) { pts += 15; why.push("Promoters buying"); }
    const c = n(s.cb); if (c >= 2) { pts += c >= 5 ? 25 : c >= 3 ? 20 : 10; why.push(`${c} people within 30 days`); }
    const d = n(s.dip); if (d <= -15) { pts += d <= -30 ? 15 : 10; why.push(`Bought ${Math.abs(d).toFixed(0)}% below recent high`); }
    if (!why.length) why.push(p >= 0.5 ? "Large for the company’s size" : n(s.pb) ? "Promoter purchase" : "Director or manager purchase");
    return { ...s, amt: b, net, share: p, pts: Math.round(clamp(pts, 1, b >= 25 || p >= 0.2 ? 100 : 59)), why, since: n(s.avg) > 0 && n(s.px) > 0 ? 100 * (s.px / s.avg - 1) : null };
}

export function warnSignal(s) {
    const b = n(s.b), x = n(s.x), p = ofCompany(x - b, s), why = []; let pts = 0, hard = false;
    if (n(s.pt) > 0 || n(s.ptn) > 0) { pts += 50 + clamp(10 * n(s.pt), 0, 20); hard = true; why.push("Lenders took pledged shares"); }
    const up = n(s.pm) - n(s.pf); if (up >= 0.5) { pts += clamp(20 + 20 * Math.log10(up / 0.5), 20, 45); hard = true; why.push(`Pledge up ${pctText(up)} of the company`); }
    if (x > b && b <= x / 2 && big(x, ofCompany(x, s))) {
        pts += sizePts(p);
        if (byState(s.sw)) why.push("Government stake sale");
        else if (n(s.ps) >= x / 2) { pts += 15; why.push("Promoters selling"); }
        const c = n(s.cs); if (c >= 2) { pts += c >= 5 ? 25 : c >= 3 ? 20 : 10; why.push(`${c} people sold within 30 days`); }
        if (!why.length) why.push(p >= 0.5 ? "Large for the company’s size" : "Director or manager sale");
    }
    return why.length ? { ...s, amt: x, share: x > 0 ? ofCompany(x, s) : null, up, pts: Math.round(clamp(pts, 1, hard || x >= 25 || p >= 0.2 ? 100 : 59)), why } : null;
}
export const rank = (stocks, f) => stocks.map(f).filter(Boolean).sort((a, b) => b.pts - a.pts || n(b.share) - n(a.share) || b.amt - a.amt || a.s.localeCompare(b.s));

export const CAPS = [
    { id: "any", label: "All sizes", ok: () => true }, { id: "large", label: "Large, ₹20,000 Cr and above", ok: v => v >= 20000 },
    { id: "mid", label: "Mid, ₹5,000 to 20,000 Cr", ok: v => v >= 5000 && v < 20000 }, { id: "small", label: "Small, ₹500 to 5,000 Cr", ok: v => v >= 500 && v < 5000 },
    { id: "micro", label: "Micro, below ₹500 Cr", ok: v => v > 0 && v < 500 },
];
export function applyFilters(stocks, f, skipSector) {
    const cap = CAPS.find(c => c.id === f.cap) || CAPS[0];
    return stocks.filter(s => cap.ok(n(worth(s))) && (skipSector || !f.sector || s.sec === f.sector) && (!f.stage2 || s.st === "stage2") && (!f.quality || n(s.q) >= 60));
}
export function totals(stocks) {
    const t = { b: 0, x: 0, nb: 0, nx: 0, topB: null, topX: null };
    stocks.forEach(s => { const b = n(s.b), x = n(s.x); t.b += b; t.x += x; if (b > n(t.topB?.v)) t.topB = { s: s.s, v: b }; if (x > n(t.topX?.v)) t.topX = { s: s.s, v: x }; if (b > x) t.nb++; else if (x > b) t.nx++; });
    return t;
}
export function headline(t, span) {
    if (!t.nb && !t.nx) return `No insider has bought or sold on the market ${span}`;
    // Say so when the number of companies and the money point in opposite directions.
    const f = v => v.toLocaleString("en-IN"), k = Math.max(t.b, t.x) / Math.max(Math.min(t.b, t.x), 0.01), times = k >= 100 ? "over 100" : k >= 10 ? Math.round(k) : k.toFixed(1).replace(".0", "");
    if (t.nb > t.nx && t.x > 2 * t.b) return `Insiders bought in ${f(t.nb)} companies and sold in ${f(t.nx)} ${span}, but the selling was ${times} times larger in value`;
    if (t.nx > t.nb && t.b > 2 * t.x) return `Insiders sold in ${f(t.nx)} companies and bought in ${f(t.nb)} ${span}, but the buying was ${times} times larger in value`;
    if (Math.abs(t.nb - t.nx) <= 0.05 * (t.nb + t.nx)) return `Insiders are evenly split ${span}: buying in ${t.nb.toLocaleString("en-IN")} companies, selling in ${t.nx.toLocaleString("en-IN")}`;
    return t.nb > t.nx ? `Insiders bought in more companies than they sold ${span}: ${t.nb.toLocaleString("en-IN")} against ${t.nx.toLocaleString("en-IN")}`
        : `Insiders sold in more companies than they bought ${span}: ${t.nx.toLocaleString("en-IN")} against ${t.nb.toLocaleString("en-IN")}`;
}
export function bySector(stocks) {
    const m = {};
    stocks.forEach(s => { const sec = s.sec || "", g = m[sec] = m[sec] || { sec, nb: 0, nx: 0, net: 0 }, b = n(s.b), x = n(s.x); if (b > x) g.nb++; else if (x > b) g.nx++; g.net += b - x; });
    return Object.values(m).filter(g => g.nb + g.nx).sort((a, b) => !a.sec - !b.sec || (b.nb - b.nx) - (a.nb - a.nx) || b.net - a.net);
}
