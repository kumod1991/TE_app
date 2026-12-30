// Single source of truth for the pages under /ticker/:symbol.
// Used by App.jsx (routing, SEO titles) and PremiumTickerDashboard.jsx (tabs, page footer).
//   /ticker/EICHERMOT                          -> overview
//   /ticker/EICHERMOT/financials/cash-flow     -> page "financials", sub "cash-flow"

export const STOCK_PAGES = [
    { id: "overview", label: "Overview", seo: "Stock Analysis", desc: "price, scores, key ratios and latest results" },
    { id: "about", label: "About", seo: "Company Profile", desc: "what the company does, its businesses and the full research note" },
    {
        id: "financials", label: "Financials", seo: "Financials", desc: "annual and quarterly P&L, balance sheet and cash flow",
        subs: [
            { id: "profit-loss", label: "Profit & loss", seo: "Profit and Loss" },
            { id: "balance-sheet", label: "Balance sheet", seo: "Balance Sheet" },
            { id: "cash-flow", label: "Cash flow", seo: "Cash Flow" },
        ],
    },
    { id: "segments", label: "Segments", seo: "Segment Analysis", desc: "revenue, profit, margin and return on capital for each business segment" },
    {
        id: "ratios", label: "Ratios", seo: "Financial Ratios", desc: "margin, return, liquidity, leverage, growth and cash ratios over time",
        subs: [
            { id: "margin", label: "Margins", seo: "Margin Ratios" },
            { id: "return", label: "Returns", seo: "Return Ratios" },
            { id: "growth", label: "Growth", seo: "Growth Ratios" },
            { id: "liquidity", label: "Liquidity", seo: "Liquidity Ratios" },
            { id: "leverage", label: "Leverage", seo: "Leverage Ratios" },
            { id: "turnover", label: "Turnover", seo: "Turnover Ratios" },
            { id: "cash-conversion", label: "Cash conversion", seo: "Cash Conversion" },
            { id: "forensic", label: "Forensic", seo: "Forensic Checks" },
        ],
    },
    { id: "valuation", label: "Valuation", seo: "Valuation", desc: "P/E, P/B, EV/EBITDA and how they compare with past years" },
    { id: "ownership", label: "Ownership", seo: "Shareholding Pattern", desc: "promoter, FII, DII and public holding by quarter and year" },
    { id: "insiders", label: "Insiders", seo: "Insider Trading", desc: "promoter, director and key manager trades, pledges and large stake changes" },
    { id: "technicals", label: "Technicals", seo: "Technical Analysis", desc: "trend, momentum, relative strength and volume" },
    { id: "peers", label: "Peers", seo: "Peer Comparison", desc: "how it compares with its closest listed peers" },
    { id: "announcements", label: "Announcements", seo: "Announcements", desc: "exchange filings, results and corporate updates" },
    { id: "documents", label: "Reports & concalls", seo: "Annual Reports and Concalls", desc: "annual reports, earnings call transcripts and recordings" },
];

// Unknown pages fall back to the overview; unknown subs fall back to the page's first one.
export function resolveStockPage(page, sub) {
    const p = STOCK_PAGES.find(x => x.id === String(page || "").toLowerCase()) || STOCK_PAGES[0];
    const s = p.subs ? (p.subs.find(x => x.id === String(sub || "").toLowerCase()) || p.subs[0]) : null;
    return { page: p.id, sub: s ? s.id : null };
}

export function stockPath(symbol, page, sub) {
    const r = resolveStockPage(page, sub);
    const def = STOCK_PAGES.find(x => x.id === r.page);
    let path = `/ticker/${encodeURIComponent(String(symbol || "").trim().toUpperCase())}`;
    if (r.page !== "overview") path += `/${r.page}`;
    if (r.sub && r.sub !== def.subs[0].id) path += `/${r.sub}`;
    return path;
}

export function stockSeo(symbol, page, sub) {
    const r = resolveStockPage(page, sub);
    const def = STOCK_PAGES.find(x => x.id === r.page);
    const s = r.sub && r.sub !== def.subs[0].id ? def.subs.find(x => x.id === r.sub) : null;
    return {
        title: `${symbol} ${s ? s.seo : def.seo}`,
        description: `${symbol} on TradeEdge: ${def.desc}. Built for Indian market research.`,
    };
}
