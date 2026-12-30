// Turns the get_stock_insider() payload into what the Insiders page shows. Pure functions, no React.
// Money is in Rs crore. "Insiders" below means promoters, directors and key managers: the people who run the company.

const num = v => (v == null || v === "" || isNaN(Number(v)) ? null : Number(v));
const DAY = 864e5;
const day = d => new Date(`${d}T00:00:00Z`).getTime();
const addDays = (d, k) => new Date(day(d) + k * DAY).toISOString().slice(0, 10);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const shortDate = d => (d ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}` : "--");

export const GROUP = { promoter: "Promoter", director: "Director", kmp: "Key manager", staff: "Staff", other: "Relative or other" };
export const KIND = {
    market_buy: "Bought on market", market_sell: "Sold on market", pledge: "Pledged", pledge_release: "Pledge released", pledge_invoke: "Pledge invoked",
    esop: "Staff share scheme", gift: "Gift or inheritance", inter_se: "Transfer between insiders", off_market: "Off-market transfer", allotment: "Allotment or conversion",
    derivative: "Futures or options", other: "Other",
};
export const PLEDGES = ["pledge", "pledge_release", "pledge_invoke"];
const LEADERS = ["promoter", "director", "kmp"];

export function tidyPerson(s) {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    if (t !== t.toUpperCase() && t !== t.toLowerCase()) return t;
    return t.toLowerCase().replace(/(^|[\s.(&-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Llp|Huf|Ltd)\b/g, w => (w === "Ltd" ? w : w.toUpperCase()));
}
const personKey = s => String(s || "").toLowerCase().replace(/\b(mr|mrs|ms|dr|shri|smt|m\/s)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

// Split factor = traded close / adjusted close on the trade date, both from stock_prices_daily.
// Under 4% apart is a dividend adjustment, not a split, so it counts as 1. Near-whole ratios are tidied (4.998 → 5).
export function splitOf(close, adj) {
    if (!(close > 0) || !(adj > 0)) return null;
    const r = close / adj, near = Math.round(r * 2) / 2;
    if (Math.abs(r - 1) < 0.04) return 1;
    return near > 0 && Math.abs(r / near - 1) < 0.005 ? near : r;
}

// ── Clean list of trades, newest first ───────────────────────────────────────
export function buildTrades(payload, closes) {
    const px = (closes || []).filter(r => r.close > 0);
    const closeOn = d => { let lo = 0, hi = px.length - 1, at = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (px[m].date <= d) { at = px[m]; lo = m + 1; } else hi = m - 1; } return at && day(d) - day(at.date) <= 7 * DAY ? at.close : null; };
    const seen = new Set();
    return ((payload && payload.trades) || []).map(t => {
        const date = t.trade_to || t.trade_from || String(t.filed_at || "").slice(0, 10), qty = Math.abs(num(t.qty) || 0), raw = num(t.value);
        const market = t.kind === "market_buy" || t.kind === "market_sell";
        const close = closeOn(date), price = raw > 0 && qty > 0 ? raw / qty : null;
        // A price typed in the value box, or a value off by orders of magnitude, must not reach the totals. A share split
        // can move the ratio by up to about 10 times, so only wilder gaps are treated as errors.
        // Checked against the price actually traded that day where we have it, so a split can't look like an error.
        const px = num(t.px_close), end = splitOf(px, num(t.px_adj)), start = splitOf(num(t.px_close_from), num(t.px_adj_from));
        const ref = px > 0 ? px : close, lim = px > 0 ? 3 : 20;
        const spans = end != null && start != null && Math.abs(end - start) > 0.01; // the split fell inside the reported period
        const bad = market && !spans && price != null && ref != null && (price / ref > lim || price / ref < 1 / lim);
        const split = bad || spans ? null : end;
        return {
            split, adjPrice: split ? price / split : null,
            id: `${t.app_id}-${t.seq}`, person: tidyPerson(t.person), key: personKey(t.person), grp: t.grp, leader: LEADERS.includes(t.grp), category: t.category,
            kind: t.kind, market, date, from: t.trade_from || date, qty, value: bad || !(raw > 0) ? null : raw / 1e7, price: bad ? null : price, bad: bad || (market && !(raw > 0)),
            before: num(t.held_before), after: num(t.held_after), pctBefore: num(t.pct_before), pctAfter: num(t.pct_after), filed: String(t.filed_at || "").slice(0, 10),
            mode: t.mode, note: t.note, url: t.url, close,
        };
    }).filter(t => {
        // The same trade is sometimes disclosed twice without being marked as a revision.
        const k = [t.key, t.kind, t.from, t.date, t.qty, t.before, t.after].join("|");
        if (!t.date || seen.has(k)) return false;
        seen.add(k);
        return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
}

const sum = (a, f) => a.reduce((x, t) => x + (f(t) || 0), 0);

// ── Totals and people for the chosen window ──────────────────────────────────
export function summarise(trades, { today, days, closes }) {
    const from = days ? addDays(today, -days) : "0000-00-00";
    const all = trades.filter(t => t.date >= from), lead = all.filter(t => t.leader);
    const buys = lead.filter(t => t.kind === "market_buy"), sells = lead.filter(t => t.kind === "market_sell");
    const last = (closes || []).at(-1), P = {};
    lead.filter(t => t.market).forEach(t => {
        const p = P[t.key] = P[t.key] || { key: t.key, person: t.person, grp: t.grp, buyQty: 0, sellQty: 0, buyVal: 0, sellVal: 0, n: 0, list: [], last: t.date, pctAfter: t.pctAfter, after: t.after, first: t };
        p.n++; p.first = t; p.list.push(t);
        if (LEADERS.indexOf(t.grp) < LEADERS.indexOf(p.grp)) p.grp = t.grp;
        if (t.kind === "market_buy") { p.buyQty += t.qty; p.buyVal += t.value || 0; } else { p.sellQty += t.qty; p.sellVal += t.value || 0; }
    });
    const people = Object.values(P).map(p => {
        const net = p.buyVal - p.sellVal, side = net < 0 ? "market_sell" : "market_buy", mine = p.list.filter(t => t.kind === side && t.value);
        // Average price in today's shares, for whichever side was larger. Left out if any split can't be confirmed.
        const known = mine.length > 0 && mine.every(t => t.split), sh = known ? sum(mine, t => t.qty * t.split) : 0;
        const a = p.first.split, z = p.list[0].split, same = p.list.length === 1 || (a && z); // one filing always uses one share count
        return {
            ...p, net, netQty: p.buyQty - p.sellQty, side, avg: sh ? (sum(mine, t => t.value) * 1e7) / sh : null,
            change: p.first.before > 0 && p.after != null && same ? 100 * ((p.after * (p.list.length === 1 ? 1 : z)) / (p.first.before * (p.list.length === 1 ? 1 : a)) - 1) : null,
        };
    }).sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || Math.abs(b.netQty) - Math.abs(a.netQty));
    const pledged = lead.filter(t => PLEDGES.includes(t.kind)), pct = t => (t.pctBefore > 0 && t.before > 0 ? (t.qty / t.before) * t.pctBefore : t.pctAfter > 0 && t.after > 0 ? (t.qty / t.after) * t.pctAfter : null);
    return {
        from, all, lead, buys, sells, people, buyVal: sum(buys, t => t.value), sellVal: sum(sells, t => t.value), net: sum(buys, t => t.value) - sum(sells, t => t.value),
        buyers: new Set(buys.map(t => t.key)).size, sellers: new Set(sells.map(t => t.key)).size,
        pledge: { n: pledged.length, made: sum(pledged.filter(t => t.kind === "pledge"), pct), released: sum(pledged.filter(t => t.kind === "pledge_release"), pct), invoked: sum(pledged.filter(t => t.kind === "pledge_invoke"), pct), list: pledged },
        staff: all.filter(t => !t.leader && t.market), aside: lead.filter(t => !t.market && !PLEDGES.includes(t.kind)), bad: all.filter(t => t.bad), splits: [...new Set(lead.filter(t => t.market && t.split > 1).map(t => t.split))], lastClose: last ? last.close : null,
    };
}

const CR = v => `₹${v >= 100 ? Math.round(v).toLocaleString("en-IN") : v >= 1 ? v.toFixed(1) : v.toFixed(2)} Cr`;
export { CR };
const people = (k, one = "insider") => `${k} ${one}${k === 1 ? "" : "s"}`;
const names = a => (a.length <= 2 ? a.join(" and ") : `${a[0]}, ${a[1]} and ${a.length - 2} more`);

export function headline(S, span) {
    const { buyVal: b, sellVal: s, buys, sells } = S;
    if (!buys.length && !sells.length) return S.pledge.n ? `No insider has traded on the market ${span}, but shares have been pledged or released.` : `No insider has bought or sold on the market ${span}.`;
    if (buys.length && !sells.length) return `${people(S.buyers)} bought ${b ? `${CR(b)} of shares` : "shares"} ${span}, and none sold.`;
    if (!buys.length) return `${people(S.sellers)} sold ${s ? `${CR(s)} of shares` : "shares"} ${span}, and none bought.`;
    return b >= s ? `Insiders bought more than they sold ${span}: ${CR(b)} against ${CR(s)}.` : `Insiders sold more than they bought ${span}: ${CR(s)} against ${CR(b)}.`;
}

// Largest number of different people trading the same way inside any 30-day stretch.
function cluster(list) {
    let best = null;
    list.forEach(t => { const w = list.filter(u => u.date <= t.date && u.date >= addDays(t.date, -30)), k = [...new Map(w.map(u => [u.key, u.person])).values()]; if (!best || k.length > best.names.length) best = { names: k, end: t.date, val: sum(w, u => u.value) }; });
    return best;
}

export function reads(S, closes) {
    const good = [], bad = [], info = [], px = closes || [];
    const cb = cluster(S.buys), cs = cluster(S.sells);
    // A token purchase beside heavy selling isn't encouraging, and the reverse isn't a warning.
    const smallBuys = S.buyVal > 0 && S.sellVal > 10 * S.buyVal, smallSells = S.sellVal > 0 && S.buyVal > 10 * S.sellVal;
    if (!smallBuys && cb && cb.names.length >= 2) good.push({ w: 90, title: `${cb.names.length} insiders bought within 30 days`, detail: `${names(cb.names)}, ${cb.val ? `${CR(cb.val)} in total, ` : ""}up to ${shortDate(cb.end)}.` });
    const pb = S.buys.filter(t => t.grp === "promoter"), ps = S.sells.filter(t => t.grp === "promoter");
    if (pb.length && !ps.length) good.push({ w: 80, title: "Promoters are buying on the market", detail: `${sum(pb, t => t.value) ? CR(sum(pb, t => t.value)) : "Shares"} bought on the market across ${pb.length} disclosure${pb.length > 1 ? "s" : ""}, and no selling.` });
    const dip = S.buys.map(t => { const w = px.filter(r => r.date <= t.date && r.date >= addDays(t.date, -120)); const hi = Math.max(0, ...w.map(r => r.close)); return { t, fall: hi && t.close ? 100 * (t.close / hi - 1) : 0 }; }).sort((a, b) => a.fall - b.fall)[0];
    if (!smallBuys && dip && dip.fall <= -15) good.push({ w: 70, title: "Bought after a fall", detail: `${dip.t.person} bought on ${shortDate(dip.t.date)}, with the price ${Math.abs(dip.fall).toFixed(0)}% below its four-month high.` });
    if (!smallSells && cs && cs.names.length >= 3) bad.push({ w: 85, title: `${cs.names.length} insiders sold within 30 days`, detail: `${names(cs.names)}, ${cs.val ? `${CR(cs.val)} in total, ` : ""}up to ${shortDate(cs.end)}.` });
    if (ps.length && !smallSells) bad.push({ w: 75, title: "Promoters have sold on the market", detail: `${sum(ps, t => t.value) ? CR(sum(ps, t => t.value)) : "Shares"} across ${ps.length} disclosure${ps.length > 1 ? "s" : ""}. The reason isn’t disclosed, and can be personal.` });
    const cut = S.people.filter(p => p.change != null && p.change <= -25 && p.sellQty > 0 && (p.sellVal >= 0.5 || p.grp === "promoter"))[0];
    if (cut) bad.push({ w: 72, title: `${cut.person} cut ${cut.change <= -99.5 ? "their whole holding" : `their holding by ${Math.abs(cut.change).toFixed(0)}%`}`, detail: `${GROUP[cut.grp]}. ${cut.sellVal ? `${CR(cut.sellVal)} sold.` : ""}` });
    if (S.pledge.invoked > 0 || S.pledge.list.some(t => t.kind === "pledge_invoke")) bad.push({ w: 95, title: "Lenders have taken pledged shares", detail: `${S.pledge.invoked >= 0.005 ? `${S.pledge.invoked.toFixed(2)}% of the company` : "A small number of shares"} was invoked. This usually means a loan wasn’t repaid as agreed.` });
    if (S.pledge.made > S.pledge.released && S.pledge.made >= 0.05) bad.push({ w: 65, title: "More shares pledged", detail: `${S.pledge.made.toFixed(1)}% of the company newly pledged${S.pledge.released >= 0.05 ? `, ${S.pledge.released.toFixed(1)}% released` : ""}.` });
    else if (S.pledge.released > S.pledge.made && S.pledge.released >= 0.05) good.push({ w: 65, title: "Pledged shares are being freed", detail: `${S.pledge.released.toFixed(1)}% of the company released${S.pledge.made >= 0.05 ? `, ${S.pledge.made.toFixed(1)}% newly pledged` : ""}.` });
    if (smallBuys) info.push(`${people(S.buyers)} also bought ${CR(S.buyVal)} on the market. That is too small beside the selling to read as confidence.`);
    if (smallSells) info.push(`${people(S.sellers)} also sold ${CR(S.sellVal)} on the market, which is small beside the buying.`);
    if (S.aside.length) { const k = {}; S.aside.forEach(t => { k[t.kind] = (k[t.kind] || 0) + 1; }); info.push(`Not counted as buying or selling: ${Object.entries(k).sort((a, b) => b[1] - a[1]).map(([x, c]) => `${KIND[x].toLowerCase()} (${c})`).join(", ")}.`); }
    if (S.staff.length) { const b = S.staff.filter(t => t.kind === "market_buy").length, s = S.staff.length - b; info.push(`Other staff and relatives also reported ${[b && `${b} market purchase${b === 1 ? "" : "s"}`, s && `${s} market sale${s === 1 ? "" : "s"}`].filter(Boolean).join(" and ")}. They are kept out of the totals because these people don’t run the company${s ? ", and staff often sell after share-scheme allotments" : ""}.`); }
    if (S.bad.length) info.push(`${S.bad.length} trade${S.bad.length > 1 ? "s have" : " has"} a missing or clearly wrong value in the filing. Listed below, but left out of the rupee totals.`);
    const top = a => a.sort((x, y) => y.w - x.w).slice(0, 4);
    return { good: top(good), bad: top(bad), info };
}
