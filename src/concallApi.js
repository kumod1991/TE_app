// Shared by ConcallSearch.jsx and StockCallInsights.jsx. Data comes from concall_insights.py through four database functions.
const URL_ = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const TTL = 10 * 60 * 1000;
const cache = new Map();

export async function concallRpc(name, body, signal) {
    const id = name + JSON.stringify(body);
    const hit = cache.get(id);
    if (hit && Date.now() - hit.ts < TTL) return hit.data;
    const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, {
        method: "POST", signal, body: JSON.stringify(body),
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    cache.set(id, { data, ts: Date.now() });
    return data;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = iso => String(iso || "").slice(0, 10).split("-").map(Number);
// "2026-09-30" -> "Jul–Sep 2026", or "Sep ’26" when short
export function quarterName(iso, short) {
    const [y, m] = parts(iso);
    if (!m) return "";
    return short ? `${MON[m - 1]} ’${String(y).slice(2)}` : `${MON[m - 3]}–${MON[m - 1]} ${y}`;
}
export function dayName(iso) {
    const [y, m, d] = parts(iso);
    return d ? `${d} ${MON[m - 1]} ${y}` : null;
}
export const pageLink = (url, page) => (/^https?:\/\//i.test(url || "") ? `${String(url).split("#")[0]}#page=${page}` : undefined);

// The database marks matches with two control characters.
export function quoteParts(quote) {
    return String(quote || "").split(/(\u0001[^\u0002]*\u0002)/).filter(Boolean)
        .map(t => (t[0] === "\u0001" ? { hit: true, text: t.slice(1, -1) } : { hit: false, text: t }));
}

// Words to search for when a topic's own name is not how people say it.
const TERMS = {
    "Price hikes": "price increase", "Raw material costs": "raw material", "Premium products": "premium", "GST changes": "GST", "PLI scheme": "PLI",
    "Wind energy": "wind", "Electric vehicles": "EV", "Water projects": "Jal Jeevan", "Real estate launches": "launches", "Inventory destocking": "destocking",
    "Debt reduction": "debt free", "Acquisitions": "acquisition", "US FDA": "FDA", "GLP-1 drugs": "GLP-1", "Contract manufacturing": "CDMO",
    "Global capability centres": "GCC", "Deposit growth": "deposit growth", "Net interest margin": "NIM", "Interest rate cuts": "rate cut",
    "New labour codes": "labour code", "Rupee movement": "rupee", "Crude oil": "crude", "Unsecured loans": "unsecured", "Trade deals": "trade deal",
    "Demergers": "demerger", "Smart meters": "smart meter", "Order inflow": "order inflow", "Price pressure": "pricing pressure",
};
export const topicTerm = t => TERMS[t] || t;
