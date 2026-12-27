// Turns the get_stock_segments() payload into everything the Segments page shows.
// Pure functions, no React. Money is in Rs crore. Kept apart from the UI so the numbers can be tested.

const num = v => (v == null || v === "" || isNaN(Number(v)) ? null : Number(v));
const sum = a => a.reduce((x, y) => x + (y || 0), 0);
export const pctOf = (a, b) => (a == null || !(b > 0) ? null : (100 * a) / b);
export const growthOf = (a, b) => (a == null || !(b > 0) ? null : 100 * (a / b - 1));

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const periodLabel = p => `${MON[Number(p.slice(5, 7)) - 1]} ${p.slice(2, 4)}`;
// ["2022-09-30", …] as "Sep 22 to Jun 25, Dec 25"
export function ranges(ps, step) {
    const out = [];
    ps.forEach(p => { const l = out.at(-1); if (l && shift(l[1], step) === p) l[1] = p; else out.push([p, p]); });
    return out.map(([a, b]) => (a === b ? periodLabel(a) : `${periodLabel(a)} to ${periodLabel(b)}`)).join(", ");
}
const yearLabel = p => (p.slice(5, 7) === "03" ? `FY${p.slice(2, 4)}` : periodLabel(p));
const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // m = 1..12
const shift = (p, months) => {
    const t = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + months;
    return monthEnd(Math.floor(t / 12), (t % 12) + 1);
};

export function tidyName(s) {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    if (t.length < 5 || t !== t.toUpperCase()) return t;
    return t.split(" ").map(w => (w.length <= 3 ? (/^(AND|OF|THE|FOR)$/.test(w) ? w.toLowerCase() : w) : w[0] + w.slice(1).toLowerCase())).join(" ");
}

// ── Renamed segments ────────────────────────────────────────────────────────
// Companies reword segment names between quarters. Two names are joined only if they never appear in the
// same period, share most of their words, and are of similar size. Every join is reported on the page.
const STOP = new Set(["and", "of", "the", "business", "division", "related", "activities", "products", "services", "others", "other", "operations"]);
const words = k => new Set(k.split(" ").filter(w => w && !STOP.has(w)).map(w => w.replace(/s$/, "")));
const stem = k => k.split(" ").map(w => w.replace(/s$/, "")).join(""); // Pigment = Pigments, E Commerce = Ecommerce
function similar(a, b) {
    if (stem(a) === stem(b)) return 1;
    const x = words(a), y = words(b);
    if (!x.size || !y.size) return 0;
    const hit = [...x].filter(w => y.has(w)).length;
    return hit / (x.size + y.size - hit);
}
function joinRenames(rows) {
    const info = {};
    rows.forEach(r => {
        const i = info[r.k] = info[r.k] || { k: r.k, n: r.n, ps: new Set(), last: "", first: "9999", revs: [] };
        i.ps.add(r.p + r.t);
        if (r.p >= i.last) { i.last = r.p; i.n = r.n; }
        if (r.p < i.first) i.first = r.p;
        if (r.t !== "YTD" && num(r.rev) > 0) i.revs.push([r.p, num(r.rev)]);
    });
    // Size change between the two names where they sit closest in time. A name can come and go over the years.
    const jump = (a, b) => {
        let best = null;
        a.revs.forEach(([p, x]) => b.revs.forEach(([q, y]) => { const d = Math.abs(new Date(p) - new Date(q)); if (!best || d < best.d) best = { d, r: y / x }; }));
        return best ? best.r : 1;
    };
    const list = Object.values(info).sort((a, b) => b.last.localeCompare(a.last));
    const to = {}, joins = [];
    list.forEach((oldS, oi) => {
        let best = null;
        list.slice(0, oi).forEach(newS => {
            if (to[newS.k]) return;
            const s = similar(oldS.k, newS.k);
            if (s < 0.5 || [...oldS.ps].some(p => newS.ps.has(p))) return;
            const r = s === 1 ? 1 : jump(oldS, newS);
            if (r > 2.5 || r < 0.4) return;
            if (!best || s > best.s) best = { s, newS };
        });
        if (!best) return;
        to[oldS.k] = best.newS.k;
        oldS.ps.forEach(p => best.newS.ps.add(p));
        best.newS.revs.push(...oldS.revs);
        if (stem(oldS.k) !== stem(best.newS.k)) joins.push([tidyName(oldS.n), tidyName(best.newS.n)]);
    });
    return { rows: rows.map(r => (to[r.k] ? { ...r, k: to[r.k] } : r)), joins };
}

// ── Model ───────────────────────────────────────────────────────────────────
const FINANCIAL = /bank|financ|insur|nbfc/i;
const MAX_COLOURS = 8;
const MINOR = 0.1; // a segment under 10% of revenue may start or stop without breaking 12-month totals
// 12-month sum. A missing quarter breaks it, unless the company filed that quarter and the segment is minor.
const roll = (a, k, filed, minor) => a.map((_, i) => {
    if (i + 1 < k) return null;
    const w = a.slice(i + 1 - k, i + 1);
    return w.every(v => v == null) || w.some((v, j) => v == null && !(minor && filed[i + 1 - k + j])) ? null : sum(w);
});

// Many companies file consolidated results in some quarters and only standalone in others (no subsidiaries, say).
// The two may share one timeline only if they agree where both exist, and do not jump where one hands over to the other.
function sameScale(rows, base, step) {
    const t = { c: {}, s: {} };
    rows.forEach(r => { t[r.b][r.p] = (t[r.b][r.p] || 0) + Math.max(0, num(r.rev) || 0); });
    const A = t[base], B = t[base === "c" ? "s" : "c"], both = Object.keys(A).filter(p => A[p] > 0 && B[p] > 0);
    if (both.some(p => Math.abs(B[p] / A[p] - 1) > 0.15)) return false;
    const edges = Object.keys(B).filter(p => !A[p]).flatMap(p => [shift(p, -step), shift(p, step)].filter(q => A[q] > 0).map(q => B[p] / A[q]));
    return both.length + edges.length > 0 && edges.every(x => x > 0.6 && x < 1.7);
}
const GONE = /\bdiscontinu/;

export function buildSegmentModel(payload, { basis: want, sector } = {}) {
    const raw = (payload && payload.rows) || [], tot = (payload && payload.totals) || [];
    // Discontinued operations are not a running business, and a sale gain there would swamp segment profit.
    const dead = raw.filter(r => GONE.test(r.k)), all = raw.filter(r => !GONE.test(r.k));
    const usable = all.filter(r => r.kind === "segment" && r.t !== "YTD");
    const lastOf = b => usable.filter(r => r.b === b).reduce((m, r) => (r.p > m ? r.p : m), "");
    let bases = ["c", "s"].filter(b => lastOf(b));
    if (!bases.length) return null;
    const auto = lastOf("s") > lastOf("c") && lastOf("s") > shift(lastOf("c") || "1990-01-31", 6) ? "s" : bases[0];
    const basis = bases.includes(want) ? want : auto;
    const freqType = usable.some(r => r.b === basis && r.t === "Q") ? "Q" : "H";
    const freq = freqType === "Q" ? 4 : 2;

    const mine = all.filter(r => r.kind === "segment" && (r.t === freqType || r.t === "YTD"));
    const other = mine.filter(r => r.b !== basis), own = mine.filter(r => r.b === basis), have = new Set(own.map(r => r.t + r.p));
    const gaps = other.filter(r => !have.has(r.t + r.p)), canFill = basis === auto && gaps.length > 0 && sameScale(mine.filter(r => r.t === freqType), basis, 12 / freq);
    const filled = canFill ? [...new Set(gaps.filter(r => r.t === freqType).map(r => r.p))].sort() : [];
    if (lastOf("s") !== lastOf("c") && (canFill || !gaps.length)) bases = [basis];
    const joined = joinRenames(canFill ? own.concat(gaps) : own);
    const T = Object.fromEntries(tot.filter(t => t.t === freqType && (t.b === basis || filled.includes(t.p))).map(t => [t.p, t]));
    const qRows = joined.rows.filter(r => r.t === freqType);
    const seen = [...new Set(qRows.map(r => r.p))].sort();
    // A gap-free calendar, so a missing quarter shows as a gap instead of being skipped over.
    const periods = [];
    for (let p = seen.at(-1); p >= seen[0]; p = shift(p, -12 / freq)) periods.unshift(p);
    const at = Object.fromEntries(periods.map((p, i) => [p, i]));
    const years = [...new Set(joined.rows.filter(r => r.t === "YTD").map(r => r.p))].sort();
    const yAt = Object.fromEntries(years.map((p, i) => [p, i]));

    const bad = (p, what) => ((T[p] && T[p].issues) || []).some(x => x.startsWith(what));
    const isFin = FINANCIAL.test(sector || "") || (qRows.some(r => /treasury/.test(r.k)) && qRows.some(r => /bank/.test(r.k)));
    const map = {};
    const blank = len => Array(len).fill(null);
    joined.rows.forEach(r => {
        const s = map[r.k] = map[r.k] || { id: r.k, name: tidyName(r.n), q: { rev: blank(periods.length), res: blank(periods.length), cap: blank(periods.length) }, y: { rev: blank(years.length), res: blank(years.length), cap: blank(years.length) }, last: "" };
        const add = (arr, i, v) => { if (v != null) arr[i] = (arr[i] || 0) + v; };
        if (r.p >= s.last) { s.last = r.p; s.name = tidyName(r.n); }
        if (r.t === "YTD") { add(s.y.rev, yAt[r.p], num(r.rev)); add(s.y.res, yAt[r.p], num(r.res)); return; }
        const i = at[r.p];
        if (i == null) return;
        add(s.q.rev, i, num(r.rev)); add(s.q.res, i, num(r.res));
        const a = bad(r.p, "assets") ? null : num(r.a), l = bad(r.p, "liab") ? null : num(r.l);
        // Lenders are judged on assets; everyone else on capital employed (assets less liabilities).
        const cap = isFin ? (a > 0 ? a : null) : a != null && l != null && (a || l) ? a - l : null;
        add(s.q.cap, i, cap);
        if (yAt[r.p] != null) add(s.y.cap, yAt[r.p], cap);
    });

    // A quarter in which any segment lost its revenue figure is still valid; one with no figures at all is not.
    let segs = Object.values(map).filter(s => s.q.rev.some(v => v) || s.q.res.some(v => v));
    if (!segs.length) return null;
    const filed = periods.map((_, i) => segs.some(s => s.q.rev[i] != null));
    const totalAt = periods.map((_, i) => sum(segs.map(s => Math.max(0, s.q.rev[i] || 0))));
    segs.forEach(s => {
        const minor = s.q.rev.every((v, i) => v == null || v <= MINOR * totalAt[i]);
        s.ttm = { rev: roll(s.q.rev, freq, filed, minor), res: roll(s.q.res, freq, filed, minor && s.q.res.some(v => v != null)) };
        s.size = s.ttm.rev.at(-1) ?? (s.q.rev.at(-1) != null ? s.q.rev.at(-1) * freq : null);
        s.live = s.q.rev.at(-1) != null || s.q.res.at(-1) != null;
        s.peak = Math.max(0, ...s.q.rev.map(v => v || 0));
    });
    // A segment that has ended and is named in a later "discontinued" line was sold or closed.
    segs.forEach(s => {
        const w = [...words(s.id)];
        s.sold = !s.live && w.length > 0 && dead.some(d => d.p > s.last && w.every(x => words(d.k).has(x)));
    });
    segs.sort((a, b) => Number(b.live) - Number(a.live) || (b.size ?? -1) - (a.size ?? -1) || b.peak - a.peak);
    const cut = segs.length > MAX_COLOURS ? MAX_COLOURS - 1 : MAX_COLOURS;
    segs.forEach((s, i) => { s.slot = i < cut ? i : -1; });

    const last = periods.length - 1;
    return {
        basis, bases, freq, isFin, periods, labels: periods.map(periodLabel), years, yearLabels: years.map(yearLabel), segs, last,
        live: segs.filter(s => s.live), joins: joined.joins, filled: ranges(filled, 12 / freq), sold: segs.filter(s => s.sold).map(s => s.name),
        dead: periods.map(p => { const b = filled.includes(p) ? (basis === "c" ? "s" : "c") : basis, r = dead.filter(d => d.p === p && d.t === freqType && d.b === b); return { p, res: sum(r.map(x => num(x.res))), rev: sum(r.map(x => num(x.rev))) }; }).filter(d => Math.abs(d.res) >= 0.05 || d.rev >= 0.05),
        totals: periods.map(p => T[p] || null),
        flagged: periods.filter(p => T[p] && (T[p].issues || []).length).map(p => ({ p, issues: T[p].issues })),
        retLabel: isFin ? "Return on assets" : "ROCE", capLabel: isFin ? "Assets" : "Capital employed",
        hasRes: segs.some(s => s.q.res.some(v => v != null)),
        hasTtm: segs.filter(s => s.live).every(s => s.ttm.rev.at(-1) != null), filed, totalAt,
    };
}

// The latest capital figure at or before i. Segment assets are often filed only at half-year ends.
const capAt = (s, i, back) => { for (let k = i; k >= Math.max(0, i - back); k--) if (s.q.cap[k] != null) return s.q.cap[k]; return null; };
const retOf = (res, cap) => (res == null || !(cap > 0) ? null : (100 * res) / cap);

// ── Snapshot: one row per live segment for the chosen window ─────────────────
export function snapshot(M, win) {
    const L = M.last, prev = L - M.freq;
    const src = s => (win === "ttm" ? s.ttm : s.q);
    const get = (s, k, i) => (i >= 0 ? src(s)[k][i] : null);
    const pool = M.segs.filter(s => !s.sold && (get(s, "rev", L) != null || get(s, "res", L) != null));
    const totRev = sum(pool.map(s => Math.max(0, get(s, "rev", L) || 0))), totRes = pool.some(s => get(s, "res", L) != null) ? sum(pool.map(s => get(s, "res", L))) : null;
    const posRes = sum(pool.map(s => Math.max(0, get(s, "res", L) || 0)));
    const caps = pool.map(s => capAt(s, L, M.freq / 2)), totCap = sum(caps.map(c => Math.max(0, c || 0)));
    const rows = pool.map((s, j) => {
        const rev = get(s, "rev", L), res = get(s, "res", L), rev0 = get(s, "rev", prev), res0 = get(s, "res", prev);
        const margin = pctOf(res, rev), margin0 = pctOf(res0, rev0);
        let streak = 0;
        for (let i = L; i - M.freq >= 0; i--) { const g = growthOf(s.q.rev[i], s.q.rev[i - M.freq]); if (g == null || g <= 0) break; streak++; }
        return {
            s, id: s.id, name: s.name, rev, res, rev0, res0, margin, margin0, growth: growthOf(rev, rev0),
            dMargin: margin != null && margin0 != null ? margin - margin0 : null,
            shareRev: pctOf(Math.max(0, rev || 0), totRev), shareRes: res == null ? null : res > 0 ? pctOf(res, posRes) : 0,
            cap: caps[j], shareCap: caps[j] > 0 ? pctOf(caps[j], totCap) : null, ret: retOf(s.ttm.res[L], caps[j]), streak,
        };
    }).sort((a, b) => (b.rev || 0) - (a.rev || 0));
    // Year-on-year totals only when the year-ago period exists in full, including segments since dropped.
    // Sold segments are left out of both sides, so growth is like for like.
    const oldPool = M.segs.filter(s => !s.sold && get(s, "rev", prev) != null);
    // A sizeable segment with no year-ago figure, in a period the company did file, means the segments were redrawn.
    const fresh = prev >= 0 && M.filed[prev] ? rows.filter(r => r.rev0 == null && r.shareRev > 100 * MINOR) : [];
    const redrawn = fresh.length > 0;
    const matched = oldPool.length > 0 && !(win === "ttm" && redrawn);
    const rev0 = matched ? sum(oldPool.map(s => get(s, "rev", prev))) : null;
    const res0 = matched && oldPool.some(s => get(s, "res", prev) != null) ? sum(oldPool.map(s => get(s, "res", prev))) : null;
    const margin = pctOf(totRes, totRev), margin0 = pctOf(res0, rev0);
    rows.forEach(r => {
        if (!r.s.live) { r.growth = null; r.dMargin = null; r.role = { t: "No longer reported", tone: "ok" }; } else r.role = roleOf(r, margin);
    });
    const ttmRes = pool.map(s => s.ttm.res[L]);
    return {
        win, rows, redrawn, rev: totRev, res: totRes, rev0, res0, margin, margin0, growth: growthOf(totRev, rev0), resGrowth: growthOf(totRes, res0),
        dMargin: margin != null && margin0 != null ? margin - margin0 : null, cap: totCap || null,
        ret: ttmRes.every(v => v != null) && totCap ? retOf(sum(ttmRes.filter((_, i) => caps[i] > 0)), totCap) : null,
        gone: oldPool.filter(s => !pool.includes(s)).map(s => ({ s, name: s.name, id: s.id, rev0: get(s, "rev", prev), res0: get(s, "res", prev) })),
        now: M.labels[L], then: prev >= 0 ? M.labels[prev] : null,
    };
}

function roleOf(r, avg) {
    if (r.res != null && r.res < 0) return r.res0 != null && r.res0 < 0 && r.res > r.res0 ? { t: "Losses narrowing", tone: "ok" } : { t: "Losing money", tone: "weak" };
    if (r.growth == null || r.margin == null || avg == null || r.shareRev < 0.5) return null;
    const rich = r.margin >= avg;
    if (r.growth < 0) return { t: "Shrinking", tone: "weak" };
    if (r.growth >= 15) return rich ? { t: "Growth engine", tone: "good" } : { t: "Scaling up", tone: "good" };
    if (r.shareRes >= 40) return { t: "Profit anchor", tone: "good" };
    return rich ? { t: "Steady earner", tone: "good" } : { t: "Low-margin base", tone: "ok" };
}

// ── What changed over the year ───────────────────────────────────────────────
export function bridge(S, metric) {
    if (S.rev0 == null || S.redrawn) return null;
    if (metric !== "margin") {
        const k = metric === "res" ? "res" : "rev", from = S[k + "0"], to = S[k];
        if (from == null || to == null) return null;
        const items = S.rows.map(r => ({ id: r.id, s: r.s, name: r.name, d: (r[k] || 0) - (r[k + "0"] || 0) })).concat(S.gone.map(g => ({ id: g.id, s: g.s, name: g.name, d: -(g[k + "0"] || 0) })));
        return { from, to, items: items.filter(x => x.d).sort((a, b) => b.d - a.d), unit: "cr" };
    }
    // Margin change = mix (revenue moving to richer or poorer segments) + each segment's own margin change.
    if (S.margin == null || S.margin0 == null || S.gone.length || S.rows.some(r => r.margin == null || r.margin0 == null)) return null;
    let mix = 0;
    const items = S.rows.map(r => {
        const w1 = r.rev / S.rev, w0 = r.rev0 / S.rev0;
        mix += (w1 - w0) * r.margin0;
        return { id: r.id, s: r.s, name: r.name, d: w1 * (r.margin - r.margin0) };
    }).sort((a, b) => b.d - a.d);
    return { from: S.margin0, to: S.margin, items: [{ id: "_mix", name: "Change in mix", d: mix }, ...items], unit: "pp", mix };
}

// ── Series for the trend explorer and heat map ───────────────────────────────
export function series(M, metric, view) {
    const yr = view === "year", ttm = view === "ttm";
    const labels = yr ? M.yearLabels : M.labels;
    const src = s => (yr ? s.y : ttm ? s.ttm : s.q);
    const len = labels.length;
    const total = labels.map((_, i) => sum(M.segs.map(s => Math.max(0, src(s).rev[i] || 0))));
    let out = M.segs.map(s => {
        const a = src(s);
        const v = labels.map((_, i) => {
            if (metric === "rev") return a.rev[i];
            if (metric === "res") return a.res[i];
            if (metric === "margin") return pctOf(a.res[i], a.rev[i]);
            if (metric === "mix") return a.rev[i] == null ? null : pctOf(Math.max(0, a.rev[i]), total[i]);
            const r = yr ? retOf(a.res[i], s.y.cap[i]) : retOf(s.ttm.res[i], capAt(s, i, M.freq / 2));
            return r != null && Math.abs(r) > 200 ? null : r; // tiny capital bases give meaningless returns
        });
        return { id: s.id, name: s.name, slot: s.slot, values: v };
    });
    if (metric === "rev" || metric === "res" || metric === "mix") {
        const small = out.filter(s => s.slot < 0);
        if (small.length) {
            out = out.filter(s => s.slot >= 0).concat({ id: "_small", name: `${small.length} smaller segments`, slot: -1, values: labels.map((_, i) => (small.some(s => s.values[i] != null) ? sum(small.map(s => s.values[i])) : null)) });
        }
    } else out = out.filter(s => s.slot >= 0);
    out = out.filter(s => s.values.some(v => v != null));
    let from = 0;
    while (from < len && out.every(s => s.values[from] == null)) from++;
    return { labels: labels.slice(from), series: out.map(s => ({ ...s, values: s.values.slice(from) })) };
}

export function heat(M, metric, count) {
    const f = M.freq, from = Math.max(0, M.periods.length - count);
    const idx = M.periods.map((_, i) => i).slice(from);
    const rows = M.live.map(s => ({
        id: s.id, name: s.name, slot: s.slot,
        cells: idx.map(i => {
            const m = pctOf(s.q.res[i], s.q.rev[i]);
            if (metric === "margin") return m;
            if (i < f) return null;
            if (metric === "res") return growthOf(s.q.res[i], s.q.res[i - f]);
            if (metric === "dm") { const m0 = pctOf(s.q.res[i - f], s.q.rev[i - f]); return m != null && m0 != null ? m - m0 : null; }
            return growthOf(s.q.rev[i], s.q.rev[i - f]);
        }),
    }));
    const keep = idx.map((_, c) => rows.some(r => r.cells[c] != null)), start = Math.max(0, keep.indexOf(true));
    return { labels: idx.slice(start).map(i => M.labels[i]), rows: rows.map(r => ({ ...r, cells: r.cells.slice(start) })), any: keep.some(Boolean) };
}

// ── Capital: where it sits, what it earns, and what the newest rupees earned ──
export function capital(M, S) {
    const L = M.last, back = M.freq / 2;
    let span = null;
    for (const y of [3, 2, 1]) { const i = L - y * M.freq; if (i >= 0 && M.live.some(s => capAt(s, i, back) != null && s.ttm.res[i] != null)) { span = y; break; } }
    const rows = S.rows.filter(r => r.cap != null).map(r => {
        const i = span ? L - span * M.freq : -1, c0 = i >= 0 ? capAt(r.s, i, back) : null, p0 = i >= 0 ? r.s.ttm.res[i] : null, p1 = r.s.ttm.res[L];
        const dCap = c0 != null ? r.cap - c0 : null, dRes = p0 != null && p1 != null ? p1 - p0 : null;
        return { ...r, dCap, dRes, inc: dCap > 0 && dCap > 0.1 * Math.abs(c0) && dRes != null ? (100 * dRes) / dCap : null };
    }).sort((a, b) => (b.ret ?? -1e9) - (a.ret ?? -1e9));
    return { rows, span, any: rows.some(r => r.ret != null) };
}

// ── Plain-language reads ─────────────────────────────────────────────────────
const signedP = v => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const P1 = v => `${Math.abs(v).toFixed(1)}%`;
const CRF = v => `₹${Math.abs(v) >= 100 ? Math.round(Math.abs(v)).toLocaleString("en-IN") : Math.abs(v).toFixed(1)} Cr`;
export function headline(S) {
    const byRes = [...S.rows].filter(r => r.res > 0).sort((a, b) => b.res - a.res), r = S.rows[0], p = byRes[0];
    if (!r) return { main: "", more: "" };
    const main = !p ? `${r.name} is the largest business, with ${Math.round(r.shareRev)}% of segment revenue.`
        : p.id === r.id ? `${r.name} leads on both counts: ${Math.round(r.shareRev)}% of revenue and ${Math.round(r.shareRes)}% of profit.`
        : `${r.name} brings in the most revenue (${Math.round(r.shareRev)}%), but ${p.name} earns the most profit (${Math.round(p.shareRes)}%).`;
    let more = "";
    const b = bridge(S, "rev");
    if (b && S.growth != null) {
        const up = b.to >= b.from, lead = up ? b.items[0] : b.items.at(-1);
        more = `Segment revenue ${up ? "grew" : "fell"} ${P1(S.growth)} from a year ago. ${lead ? `${lead.name} ${up ? "added" : "lost"} the most, ${CRF(lead.d)}.` : ""}`;
    }
    return { main, more };
}

export function takeaways(M, S) {
    const every = S;
    S = { ...S, rows: S.rows.filter(r => r.s.live) };
    const pos = [], neg = [], add = (a, w, title, detail) => a.push({ w, title, detail });
    const big = S.rows.filter(r => r.shareRev >= 10), top = [...S.rows].filter(r => r.shareRes > 0).sort((a, b) => b.shareRes - a.shareRes)[0];
    const span = S.win === "ttm" ? "over the last 12 months" : `in the ${S.now} ${M.freq === 4 ? "quarter" : "half-year"}`;
    if (S.rows.length > 1) S.rows.filter(r => r.role && r.role.t === "Growth engine" && r.shareRev >= 5).slice(0, 2).forEach(r => add(pos, 60 + r.shareRev, `${r.name} is growing at above-average margins`, `Revenue up ${P1(r.growth)} ${span}, at a ${r.margin.toFixed(1)}% margin against ${S.margin.toFixed(1)}% for all segments.`));
    big.filter(r => r.dMargin >= 1.5 && r.res > 0).slice(0, 2).forEach(r => add(pos, 40 + r.shareRev / 2, `${r.name} margin has widened`, `${r.margin0.toFixed(1)}% to ${r.margin.toFixed(1)}% in a year.`));
    big.filter(r => r.dMargin <= -1.5 && r.margin0 > 0).slice(0, 2).forEach(r => add(neg, 50 + r.shareRev / 2, `${r.name} margin has narrowed`, `${r.margin0.toFixed(1)}% to ${r.margin.toFixed(1)}% in a year.`));
    big.filter(r => r.growth < -1).slice(0, 2).forEach(r => add(neg, 55 + r.shareRev, `${r.name} revenue is shrinking`, `Down ${P1(r.growth)} ${span}. It brings in ${Math.round(r.shareRev)}% of segment revenue.`));
    S.rows.filter(r => r.res < 0).slice(0, 3).forEach(r => {
        const bite = S.res > 0 ? (100 * -r.res) / (S.res - r.res) : null, better = r.res0 < 0 && r.res > r.res0;
        if (better) add(pos, 35, `${r.name} losses are narrowing`, `Loss of ${CRF(r.res)}, against ${CRF(r.res0)} a year ago.`);
        else if (bite == null || bite >= 1) add(neg, bite == null ? 80 : 25 + Math.min(60, bite * 2), `${r.name} is losing money`, `Loss of ${CRF(r.res)} ${span}${bite != null ? `, wiping out ${bite.toFixed(0)}% of what the other segments earned` : ""}.`);
    });
    S.rows.filter(r => r.res > 0 && r.res0 < 0).forEach(r => add(pos, 58, `${r.name} has turned profitable`, `Profit of ${CRF(r.res)}, against a loss of ${CRF(r.res0)} a year ago.`));
    if (top && S.rows.length > 1 && top.shareRes >= 70) add(neg, 48, `Profit leans on ${top.name}`, `It earns ${Math.round(top.shareRes)}% of the profit made by profitable segments.`);
    if (S.rows.length >= 3 && top && top.shareRes < 45) add(pos, 38, "Profit is spread across segments", `No segment earns more than ${Math.round(top.shareRes)}% of the total.`);
    if (top && S.rows.length > 1 && top.shareRes < 70 && top.growth > 0 && !(top.role && top.role.t === "Growth engine")) add(pos, 52, `${top.name} earns the most and is still growing`, `${Math.round(top.shareRes)}% of segment profit, with revenue up ${P1(top.growth)} from a year ago.`);
    const lag = big.find(r => r.shareRev >= 25 && r.growth >= -1 && S.growth - r.growth >= 4 && S.rows.length > 1);
    if (lag) add(neg, 43, `${lag.name} is holding back growth`, `It grew ${signedP(lag.growth)} against ${signedP(S.growth)} for all segments, and is ${Math.round(lag.shareRev)}% of revenue.`);
    const small = S.rows.filter(r => r.shareRev >= 1 && r.shareRev < 10 && r.growth >= 25).sort((a, b) => b.growth - a.growth)[0];
    if (small) add(pos, 33, `${small.name} is small but growing fast`, `Revenue up ${P1(small.growth)}. It is ${small.shareRev.toFixed(1)}% of the total so far.`);
    if (!M.isFin && M.hasTtm) {
        const K = capital(M, S), yrs = `${K.span} year${K.span > 1 ? "s" : ""}`;
        const sink = K.rows.filter(r => r.shareCap >= 3 && r.inc != null && r.dRes < 0).sort((a, b) => b.dCap - a.dCap)[0];
        if (sink) add(neg, 46, `${sink.name} took more capital but earns less`, `${CRF(sink.dCap)} added over ${yrs}, while yearly profit fell ${CRF(sink.dRes)}.`);
        const win = K.rows.filter(r => r.shareCap >= 5 && r.inc >= 20 && r.dRes > 0).sort((a, b) => b.dRes - a.dRes)[0];
        if (win) add(pos, 45, `New capital in ${win.name} is paying off`, `${CRF(win.dCap)} added over ${yrs}, and yearly profit rose ${CRF(win.dRes)}.`);
    }
    if (S.rows.length > 1 && S.margin != null) {
        const rich = S.rows.filter(r => r.shareRev >= 5 && r.margin - S.margin >= 3).sort((a, b) => b.margin - a.margin)[0];
        if (rich) add(pos, 20, `${rich.name} has the best margin`, `${rich.margin.toFixed(1)}%, against ${S.margin.toFixed(1)}% for all segments.`);
        const thin = S.rows.filter(r => r.shareRev >= 15 && r.res >= 0 && r.shareRes < r.shareRev / 2).sort((a, b) => b.shareRev - a.shareRev)[0];
        if (thin) add(neg, 30, `${thin.name} adds more sales than profit`, `${Math.round(thin.shareRev)}% of revenue but ${Math.round(thin.shareRes)}% of profit.`);
    }
    const mb = bridge(every, "margin");
    if (mb && Math.abs(mb.mix) >= 0.3) add(mb.mix > 0 ? pos : neg, 42, mb.mix > 0 ? "The mix is shifting to richer segments" : "The mix is shifting to thinner segments", `This alone ${mb.mix > 0 ? "added" : "took"} ${Math.abs(mb.mix).toFixed(1)} points ${mb.mix > 0 ? "to" : "off"} the overall segment margin.`);
    S.rows.filter(r => r.streak >= 2 * M.freq && r.shareRev >= 10).slice(0, 1).forEach(r => add(pos, 36, `${r.name} has grown ${r.streak} ${M.freq === 4 ? "quarters" : "half-years"} in a row`, "Each compared with the same period a year earlier."));
    if (!M.isFin) {
        S.rows.filter(r => r.shareCap >= 20 && r.shareRes != null && r.shareCap - r.shareRes >= 15 && r.ret != null).slice(0, 1).forEach(r => add(neg, 44, `${r.name} ties up more capital than it earns back`, `${Math.round(r.shareCap)}% of capital employed, ${Math.round(r.shareRes)}% of profit, ${r.ret.toFixed(1)}% ROCE.`));
        S.rows.filter(r => r.shareCap >= 10 && r.ret >= 25 && r.ret <= 200).slice(0, 1).forEach(r => add(pos, 34, `${r.name} earns a high return on capital`, `${r.ret.toFixed(1)}% ROCE on ${CRF(r.cap)} employed.`));
    }
    const done = a => a.sort((x, y) => y.w - x.w).slice(0, 5);
    return { pos: done(pos), neg: done(neg) };
}

// ── Companies with one segment: the whole company is the segment ─────────────
export function companyModel({ incQtr, incAnn, name }) {
    const rows = [];
    const put = (list, t) => (list || []).forEach(r => {
        const p = String(r._period || "").slice(0, 10), rev = num(r.Revenue);
        if (/^\d{4}-\d{2}-\d{2}$/.test(p) && rev != null) rows.push({ b: "c", p: monthEnd(Number(p.slice(0, 4)), Number(p.slice(5, 7))), t, k: "company", n: name, kind: "segment", o: 1, rev, res: num(r.EBIT), a: null, l: null });
    });
    put(incQtr, "Q"); put(incAnn, "YTD");
    const uniq = Object.values(Object.fromEntries(rows.map(r => [r.p + r.t, r])));
    return buildSegmentModel({ rows: uniq, totals: [] });
}
