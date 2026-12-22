// ScreenerPro.jsx — FinEdge › Screens
// Premium fundamental screener on top of public.stock_ratios.
//
//   • Discover   — curated scanners (quality, growth, value, cash, momentum, ownership, forensic)
//                  with live match counts and top matches.
//   • My Screens — saved custom screens (localStorage + Supabase `screener_screens`, same table
//                  and filter shape as the old ScreenerModule, so existing screens carry over).
//   • Results    — visual filter builder or query language ("roce > 20 AND pe < 30"),
//                  distribution hints per metric, universe controls, column presets,
//                  sortable sticky table, summary medians, CSV export, click-through to the ticker.
//
// Drop-in for ScreenerModule: same props.
//   <ScreenerPro T session tickerFilter technoFundaLabel onClearTickerFilter onBack />

import { useState, useEffect, useMemo, useRef, useCallback, useContext } from "react";
import { OpenTickerContext, openTickerFromEvent } from "./StockDashboard";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/* ════════════════════════════════════════════════════════════════════════════
   1. METRIC REGISTRY
   kind: how a value is shown. dir: 1 higher is better, -1 lower is better, 0 neutral.
   ════════════════════════════════════════════════════════════════════════════ */

export const GROUPS = [
    "Scores", "Valuation", "Profitability", "Growth", "Quarterly", "Balance Sheet",
    "Cash Flow", "Efficiency", "Dividends", "Ownership", "Technical", "Forensic", "Size & Price",
];

const M = (key, label, group, kind, dir, desc, extra = {}) => ({ key, label, group, kind, dir, desc, ...extra });

export const METRICS = [
    // Scores
    M("overall_score", "Overall Score", "Scores", "score", 1, "Weighted blend of quality, growth, value and health percentiles (0–100)."),
    M("quality_score", "Quality Score", "Scores", "score", 1, "Returns, cash conversion, Piotroski and margin stability, as a percentile."),
    M("growth_score", "Growth Score", "Scores", "score", 1, "3-year CAGRs and latest-quarter growth, as a percentile."),
    M("value_score", "Value Score", "Scores", "score", 1, "P/E, P/B, EV/EBITDA, FCF and dividend yield, ranked within the industry."),
    M("financial_health_score", "Health Score", "Scores", "score", 1, "Interest cover, leverage, liquidity and Altman Z, as a percentile."),
    M("piotroski_f", "Piotroski F", "Scores", "int", 1, "0–9 checklist of profitability, leverage and efficiency improvements."),

    // Valuation
    M("pe", "P/E", "Valuation", "x1", -1, "Market cap ÷ TTM net profit. Blank for loss-makers."),
    M("pb", "P/B", "Valuation", "x2", -1, "Market cap ÷ book value."),
    M("ps", "P/S", "Valuation", "x2", -1, "Market cap ÷ TTM revenue."),
    M("ev_ebitda", "EV/EBITDA", "Valuation", "x1", -1, "Enterprise value ÷ TTM EBITDA. Not shown for lenders."),
    M("ev_ebit", "EV/EBIT", "Valuation", "x1", -1, "Enterprise value ÷ TTM EBIT."),
    M("ev_sales", "EV/Sales", "Valuation", "x2", -1, "Enterprise value ÷ TTM revenue."),
    M("peg", "PEG", "Valuation", "x2", -1, "P/E ÷ 3-year EPS CAGR. Below 1 = growth not fully priced."),
    M("earnings_yield", "Earnings Yield", "Valuation", "pct", 1, "EBIT ÷ enterprise value. Greenblatt's cheapness measure."),
    M("fcf_yield", "FCF Yield", "Valuation", "pct", 1, "Free cash flow ÷ market cap."),
    M("price_fcf", "P/FCF", "Valuation", "x1", -1, "Market cap ÷ free cash flow."),
    M("price_ocf", "P/OCF", "Valuation", "x1", -1, "Market cap ÷ operating cash flow."),
    M("graham_number", "Graham Number", "Valuation", "price", 0, "√(22.5 × EPS × BVPS) — Graham's fair-value ceiling."),
    M("graham_upside", "Graham Upside", "Valuation", "chg", 1, "Graham number vs current price.", { derived: true }),
    M("pe_vs_industry_pct", "P/E vs Industry", "Valuation", "chg", -1, "% premium (+) or discount (−) to the industry median P/E."),
    M("pb_vs_industry_pct", "P/B vs Industry", "Valuation", "chg", -1, "% premium or discount to the industry median P/B."),
    M("ev_ebitda_vs_industry_pct", "EV/EBITDA vs Ind.", "Valuation", "chg", -1, "% premium or discount to the industry median EV/EBITDA."),
    M("industry_pe_median", "Industry P/E", "Valuation", "x1", 0, "Median P/E of the company's industry."),
    M("pe_vs_5y_median_pct", "P/E vs Own History", "Valuation", "chg", -1, "% above or below the stock's own median P/E (fills as history builds)."),

    // Profitability
    M("roce", "ROCE", "Profitability", "pct", 1, "EBIT ÷ (equity + debt). Not shown for lenders."),
    M("roe", "ROE", "Profitability", "pct", 1, "TTM net profit ÷ equity."),
    M("roa", "ROA", "Profitability", "pct", 1, "TTM net profit ÷ total assets."),
    M("roic", "ROIC", "Profitability", "pct", 1, "After-tax EBIT ÷ (equity + debt − cash)."),
    M("avg_roce_3y", "ROCE 3Y Avg", "Profitability", "pct", 1, "Average ROCE over the last 3 fiscal years."),
    M("avg_roce_5y", "ROCE 5Y Avg", "Profitability", "pct", 1, "Average ROCE over the last 5 fiscal years."),
    M("avg_roe_3y", "ROE 3Y Avg", "Profitability", "pct", 1, "Average ROE over the last 3 fiscal years."),
    M("avg_roe_5y", "ROE 5Y Avg", "Profitability", "pct", 1, "Average ROE over the last 5 fiscal years."),
    M("gpm", "Gross Margin", "Profitability", "pct", 1, "Gross profit ÷ revenue."),
    M("ebitda_margin", "EBITDA Margin", "Profitability", "pct", 1, "Operating margin before depreciation."),
    M("ebit_margin", "EBIT Margin", "Profitability", "pct", 1, "EBIT ÷ revenue."),
    M("pat_margin", "Net Margin", "Profitability", "pct", 1, "Net profit ÷ revenue."),
    M("opm_5y_avg", "OPM 5Y Avg", "Profitability", "pct", 1, "Average operating margin over 5 fiscal years."),
    M("opm_stability", "OPM Volatility", "Profitability", "num1", -1, "Std-dev of annual operating margin. Lower = steadier business."),
    M("effective_tax_rate", "Tax Rate", "Profitability", "pct", 0, "Tax ÷ profit before tax."),

    // Growth
    M("sales_growth", "Sales Gr. TTM", "Growth", "chg", 1, "TTM revenue vs last fiscal year."),
    M("pat_growth", "Profit Gr. TTM", "Growth", "chg", 1, "TTM net profit vs last fiscal year."),
    M("eps_growth", "EPS Gr. TTM", "Growth", "chg", 1, "TTM EPS vs last fiscal year."),
    M("ebitda_growth", "EBITDA Gr. TTM", "Growth", "chg", 1, "TTM EBITDA vs last fiscal year."),
    M("sales_cagr_3y", "Sales CAGR 3Y", "Growth", "chg", 1, "Annualised revenue growth, fiscal year to fiscal year."),
    M("sales_cagr_5y", "Sales CAGR 5Y", "Growth", "chg", 1, "Annualised 5-year revenue growth (needs 6 annual reports)."),
    M("profit_cagr_3y", "Profit CAGR 3Y", "Growth", "chg", 1, "Annualised net-profit growth."),
    M("profit_cagr_5y", "Profit CAGR 5Y", "Growth", "chg", 1, "Annualised 5-year net-profit growth."),
    M("eps_cagr_3y", "EPS CAGR 3Y", "Growth", "chg", 1, "Annualised EPS growth."),
    M("eps_cagr_5y", "EPS CAGR 5Y", "Growth", "chg", 1, "Annualised 5-year EPS growth."),
    M("ebitda_cagr_3y", "EBITDA CAGR 3Y", "Growth", "chg", 1, "Annualised EBITDA growth."),
    M("bvps_cagr_3y", "Book Value CAGR 3Y", "Growth", "chg", 1, "Annualised book value per share growth."),
    M("ocf_cagr_3y", "OCF CAGR 3Y", "Growth", "chg", 1, "Annualised operating cash flow growth."),

    // Quarterly
    M("sales_growth_yoy_q", "Q Sales YoY", "Quarterly", "chg", 1, "Latest quarter revenue vs same quarter last year."),
    M("pat_growth_yoy_q", "Q Profit YoY", "Quarterly", "chg", 1, "Latest quarter net profit vs same quarter last year."),
    M("ebitda_growth_yoy_q", "Q EBITDA YoY", "Quarterly", "chg", 1, "Latest quarter EBITDA vs same quarter last year."),
    M("sales_growth_qoq", "Q Sales QoQ", "Quarterly", "chg", 1, "Latest quarter revenue vs previous quarter."),
    M("pat_growth_qoq", "Q Profit QoQ", "Quarterly", "chg", 1, "Latest quarter net profit vs previous quarter."),
    M("q_opm", "Q OPM", "Quarterly", "pct", 1, "Latest quarter operating margin."),
    M("q_opm_change_yoy", "Q OPM Δ YoY", "Quarterly", "pp", 1, "Change in quarterly operating margin vs a year ago, in % points."),
    M("q_eps", "Q EPS", "Quarterly", "price", 1, "Latest quarter EPS (₹)."),
    M("profit_growth_streak", "Profit Gr. Streak", "Quarterly", "int", 1, "Consecutive quarters of year-on-year profit growth."),

    // Balance sheet
    M("debt_eq", "Debt/Equity", "Balance Sheet", "x2", -1, "Total debt ÷ equity."),
    M("net_debt_ebitda", "Net Debt/EBITDA", "Balance Sheet", "x2", -1, "Years of EBITDA to repay net debt. Negative = net cash."),
    M("icr", "Interest Cover", "Balance Sheet", "x1", 1, "EBIT ÷ interest. Not shown for lenders."),
    M("current_ratio", "Current Ratio", "Balance Sheet", "x2", 1, "Current assets ÷ current liabilities."),
    M("quick_ratio", "Quick Ratio", "Balance Sheet", "x2", 1, "(Current assets − inventory) ÷ current liabilities."),
    M("is_debt_free", "Debt Free", "Balance Sheet", "bool", 1, "Debt is at most 1% of equity."),
    M("total_debt", "Total Debt", "Balance Sheet", "cr", -1, "₹ crore."),
    M("net_debt", "Net Debt", "Balance Sheet", "cr", -1, "Debt minus cash and short-term investments, ₹ crore."),
    M("cash_and_equivalents", "Cash & ST Inv.", "Balance Sheet", "cr", 1, "₹ crore."),
    M("debt_change_yoy", "Debt Δ YoY", "Balance Sheet", "cr", -1, "Change in debt over the last fiscal year, ₹ crore."),
    M("fin_leverage", "Assets/Equity", "Balance Sheet", "x2", -1, "Financial leverage."),
    M("bvps", "Book Value/Share", "Balance Sheet", "price", 0, "₹ per share."),

    // Cash flow
    M("cfo_pat", "CFO/PAT", "Cash Flow", "x2", 1, "Operating cash flow ÷ net profit, latest year."),
    M("cfo_pat_3y", "CFO/PAT 3Y", "Cash Flow", "x2", 1, "Cumulative 3-year operating cash flow ÷ net profit. Above 0.8 is healthy."),
    M("cfo_pat_5y", "CFO/PAT 5Y", "Cash Flow", "x2", 1, "Cumulative 5-year cash conversion."),
    M("cfo_ebitda", "CFO/EBITDA", "Cash Flow", "x2", 1, "Operating cash flow ÷ EBITDA."),
    M("fcf", "Free Cash Flow", "Cash Flow", "cr", 1, "Latest fiscal year, ₹ crore."),
    M("ocf", "Operating Cash Flow", "Cash Flow", "cr", 1, "Latest fiscal year, ₹ crore."),
    M("capex", "Capex", "Cash Flow", "cr", 0, "Latest fiscal year, ₹ crore."),
    M("fcf_margin", "FCF Margin", "Cash Flow", "pct", 1, "Free cash flow ÷ revenue."),
    M("capex_to_sales", "Capex/Sales", "Cash Flow", "pct", 0, "Reinvestment intensity."),
    M("fcf_positive_years_5y", "FCF+ Years (5)", "Cash Flow", "int", 1, "Years with positive free cash flow out of the last 5."),
    M("accruals_ratio", "Accruals Ratio", "Cash Flow", "pct", -1, "(Profit − operating cash flow) ÷ assets. High = earnings not backed by cash."),

    // Efficiency
    M("asset_turnover", "Asset Turnover", "Efficiency", "x2", 1, "Revenue ÷ total assets."),
    M("fixed_asset_turnover", "Fixed Asset T/O", "Efficiency", "x2", 1, "Revenue ÷ net block."),
    M("inventory_days", "Inventory Days", "Efficiency", "days", -1, "Inventory ÷ cost of goods × 365."),
    M("debtor_days", "Debtor Days", "Efficiency", "days", -1, "Receivables ÷ revenue × 365."),
    M("payable_days", "Payable Days", "Efficiency", "days", 0, "Payables ÷ cost of goods × 365."),
    M("cash_conversion_cycle", "Cash Conv. Cycle", "Efficiency", "days", -1, "Inventory + debtor − payable days."),
    M("working_capital_days", "Working Cap. Days", "Efficiency", "days", -1, "Net working capital ÷ revenue × 365."),
    M("debtor_days_change_3y", "Debtor Days Δ 3Y", "Efficiency", "days", -1, "Change in debtor days over 3 years. Rising is a warning."),

    // Dividends
    M("div_yld", "Dividend Yield", "Dividends", "pct", 1, "Latest FY dividend per share ÷ price."),
    M("dividend_payout", "Payout Ratio", "Dividends", "pct", 0, "Dividend per share ÷ EPS."),
    M("dividend_years_5y", "Dividend Years (5)", "Dividends", "int", 1, "Years with a dividend out of the last 5."),
    M("dps", "DPS", "Dividends", "price", 1, "Dividend per share, latest FY (₹)."),
    M("shares_change_3y_pct", "Share Count Δ 3Y", "Dividends", "chg", -1, "Positive = dilution, negative = buyback."),

    // Ownership
    M("promoter_pct", "Promoter %", "Ownership", "pct", 0, "Latest shareholding filing."),
    M("fii_pct", "FII %", "Ownership", "pct", 0, "Foreign institutional holding."),
    M("dii_pct", "DII %", "Ownership", "pct", 0, "Domestic institutional holding."),
    M("inst_pct", "Institutional %", "Ownership", "pct", 0, "FII + DII.", { derived: true }),
    M("public_pct", "Public %", "Ownership", "pct", 0, "Retail and other public holding."),
    M("govt_pct", "Government %", "Ownership", "pct", 0, "Government holding (PSUs)."),
    M("promoter_change_qoq", "Promoter Δ QoQ", "Ownership", "pp", 1, "Change vs previous quarter, % points."),
    M("promoter_change_1y", "Promoter Δ 1Y", "Ownership", "pp", 1, "Change vs a year ago, % points."),
    M("fii_change_qoq", "FII Δ QoQ", "Ownership", "pp", 1, "% points."),
    M("fii_change_1y", "FII Δ 1Y", "Ownership", "pp", 1, "% points."),
    M("dii_change_qoq", "DII Δ QoQ", "Ownership", "pp", 1, "% points."),
    M("dii_change_1y", "DII Δ 1Y", "Ownership", "pp", 1, "% points."),
    M("inst_change_qoq", "Institutional Δ QoQ", "Ownership", "pp", 1, "FII + DII change vs previous quarter.", { derived: true }),
    M("num_shareholders", "Shareholders", "Ownership", "count", 0, "Number of shareholders in the latest filing."),
    M("shareholders_change_qoq_pct", "Shareholders Δ QoQ", "Ownership", "chg", 0, "Rising fast often means retail piling in."),

    // Technical
    M("rs_rating", "RS Rating", "Technical", "rs", 1, "Relative strength vs the market, 1–99."),
    M("trend", "Trend Stage", "Technical", "stage", 0, "Weinstein stage: 1 base, 2 advance, 3 top, 4 decline.", { options: ["stage1", "stage2", "stage3", "stage4"] }),

    // Forensic
    M("altman_z", "Altman Z", "Forensic", "num2", 1, "Below 1.8 = distress zone, above 3 = safe."),
    M("beneish_m", "Beneish M", "Forensic", "num2", -1, "Above −1.78 = elevated earnings-manipulation risk."),
    M("red_flags", "Red Flags", "Forensic", "flags", -1, "Automated warnings.", {
        options: ["loss_making", "high_debt", "low_interest_cover", "negative_ocf", "poor_cash_conversion",
            "rising_debtor_days", "beneish_risk", "altman_distress", "equity_dilution", "promoter_selling", "mcap_review"],
    }),
    M("red_flag_count", "Red Flag Count", "Forensic", "int", -1, "Number of automated warnings.", { derived: true }),

    // Size & price
    M("market_cap_cr", "Market Cap", "Size & Price", "cr", 0, "₹ crore."),
    M("current_price", "Price", "Size & Price", "price", 0, "Latest close (₹)."),
    M("enterprise_value", "Enterprise Value", "Size & Price", "cr", 0, "₹ crore."),
    M("eps", "EPS TTM", "Size & Price", "price", 1, "₹ per share."),
    M("face_value", "Face Value", "Size & Price", "price", 0, "₹ per share."),
    M("sector", "Sector", "Size & Price", "text", 0, "NSE sector."),
    M("industry", "Industry", "Size & Price", "text", 0, "NSE industry."),
];

const METRIC = Object.fromEntries(METRICS.map(m => [m.key, m]));
const FLAG_LABEL = {
    loss_making: "Loss-making", high_debt: "High debt", low_interest_cover: "Low interest cover",
    negative_ocf: "Negative cash flow", poor_cash_conversion: "Poor cash conversion",
    rising_debtor_days: "Rising debtor days", beneish_risk: "Beneish risk", altman_distress: "Altman distress",
    equity_dilution: "Equity dilution", promoter_selling: "Promoter selling", mcap_review: "Data under review",
};
const STAGE_LABEL = { stage1: "Stage 1 · Base", stage2: "Stage 2 · Advance", stage3: "Stage 3 · Top", stage4: "Stage 4 · Decline" };
const STAGE_SHORT = { stage1: "S1", stage2: "S2", stage3: "S3", stage4: "S4" };

// Columns fetched from stock_ratios (derived metrics are computed client-side).
const BASE_FIELDS = ["ticker", "name", "sector", "industry", "is_financial", "mcap_status", "updated_at", "price_date",
    "latest_quarter", "shareholding_period", "ttm_basis"];
const FETCH_FIELDS = [...new Set([...BASE_FIELDS, ...METRICS.filter(m => !m.derived).map(m => m.key)])];

/* ════════════════════════════════════════════════════════════════════════════
   2. FORMATTING
   ════════════════════════════════════════════════════════════════════════════ */

const num = v => (v == null || v === "" || isNaN(Number(v))) ? null : Number(v);
const inr = (v, d = 0) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });

function fmtCr(v) {
    const n = Math.abs(v);
    if (n >= 1e5) return (v / 1e5).toFixed(n >= 1e6 ? 1 : 2) + "L Cr";
    if (n >= 1000) return inr(v, 0) + " Cr";
    return inr(v, n < 10 ? 2 : 1) + " Cr";
}

export function fmtValue(m, raw) {
    if (!m) return raw == null ? "" : String(raw);
    if (m.kind === "text") return raw ?? "";
    if (m.kind === "stage") return raw ? STAGE_SHORT[raw] || raw : "";
    if (m.kind === "bool") return raw == null ? "" : raw ? "Yes" : "No";
    if (m.kind === "flags") return Array.isArray(raw) ? String(raw.length) : "";
    const v = num(raw);
    if (v == null) return "";
    switch (m.kind) {
        case "pct": return v.toFixed(Math.abs(v) >= 100 ? 0 : 1) + "%";
        case "chg": return (v > 0 ? "+" : "") + v.toFixed(Math.abs(v) >= 100 ? 0 : 1) + "%";
        case "pp": return (v > 0 ? "+" : "") + v.toFixed(2) + " pp";
        case "x1": return v.toFixed(1);
        case "x2": return v.toFixed(2);
        case "num1": return v.toFixed(1);
        case "num2": return v.toFixed(2);
        case "int": case "rs": case "score": return String(Math.round(v));
        case "days": return Math.round(v) + "d";
        case "cr": return fmtCr(v);
        case "price": return "₹" + inr(v, v >= 1000 ? 0 : 2);
        case "count": return inr(v, 0);
        default: return String(v);
    }
}

// Short form for chips ("ROCE > 20%").
function fmtThreshold(m, v) {
    if (v === "" || v == null) return "…";
    if (!m) return String(v);
    if (m.kind === "stage") return STAGE_SHORT[v] || v;
    if (m.kind === "flags") return FLAG_LABEL[v] || v;
    if (["pct", "chg"].includes(m.kind)) return v + "%";
    if (m.kind === "pp") return v + "pp";
    if (m.kind === "cr") return inr(Number(v), 0) + " Cr";
    if (m.kind === "price") return "₹" + v;
    if (m.kind === "days") return v + "d";
    return String(v);
}

/* ════════════════════════════════════════════════════════════════════════════
   3. FILTER ENGINE
   Filter shape (compatible with the old ScreenerModule):
     { id, col, op, val, val2?, vals?, valType: "number" | "column", rhsCol, rhsMul }
   ops: > < >= <= = != between in notin is has hasnot
   ════════════════════════════════════════════════════════════════════════════ */

const OPS_NUM = [
    { op: ">", label: ">" }, { op: ">=", label: "≥" }, { op: "<", label: "<" }, { op: "<=", label: "≤" },
    { op: "between", label: "between" }, { op: "=", label: "=" }, { op: "!=", label: "≠" },
];
const OPS_SET = [{ op: "in", label: "is any of" }, { op: "notin", label: "is none of" }];
const OPS_BOOL = [{ op: "is", label: "is" }];
const OPS_FLAGS = [{ op: "hasnot", label: "has none of" }, { op: "has", label: "has any of" }];
const opsFor = m => !m ? OPS_NUM
    : m.kind === "bool" ? OPS_BOOL
        : m.kind === "flags" ? OPS_FLAGS
            : (m.kind === "stage" || m.kind === "text") ? OPS_SET
                : OPS_NUM;
const defaultOpFor = m => opsFor(m)[0].op;

let _fid = 0;
const newFilter = (col = "market_cap_cr", patch = {}) => {
    const m = METRIC[col];
    return { id: `f${Date.now().toString(36)}${(_fid++).toString(36)}`, col, op: defaultOpFor(m), val: "", valType: "number", rhsCol: "", rhsMul: "1", ...patch };
};

// Is the filter complete enough to apply? Incomplete filters are ignored (shown as drafts).
function isActive(f) {
    const m = METRIC[f.col];
    if (!m) return false;
    if (["in", "notin", "has", "hasnot"].includes(f.op)) return Array.isArray(f.vals) && f.vals.length > 0;
    if (f.op === "is") return f.val === true || f.val === false || f.val === "true" || f.val === "false";
    if (f.valType === "column") return !!f.rhsCol && !!METRIC[f.rhsCol];
    if (f.op === "between") return num(f.val) != null && num(f.val2) != null;
    return num(f.val) != null;
}

function testFilter(row, f) {
    const raw = row[f.col];
    switch (f.op) {
        case "in": return raw != null && f.vals.includes(raw);
        case "notin": return raw == null || !f.vals.includes(raw);
        case "has": return Array.isArray(raw) && raw.some(x => f.vals.includes(x));
        case "hasnot": return !Array.isArray(raw) || !raw.some(x => f.vals.includes(x));
        case "is": {
            if (raw == null) return false;
            const want = f.val === true || f.val === "true";
            return Boolean(raw) === want;
        }
        default: break;
    }
    const lhs = num(raw);
    if (lhs == null) return false;
    let rhs;
    if (f.valType === "column") {
        const r = num(row[f.rhsCol]);
        if (r == null) return false;
        rhs = r * (num(f.rhsMul) ?? 1);
    } else rhs = num(f.val);
    switch (f.op) {
        case ">": return lhs > rhs;
        case ">=": return lhs >= rhs;
        case "<": return lhs < rhs;
        case "<=": return lhs <= rhs;
        case "=": return Math.abs(lhs - rhs) < 1e-6;
        case "!=": return Math.abs(lhs - rhs) >= 1e-6;
        case "between": {
            const a = num(f.val), b = num(f.val2);
            return lhs >= Math.min(a, b) && lhs <= Math.max(a, b);
        }
        default: return true;
    }
}

function runFilters(rows, filters) {
    const act = (filters || []).filter(isActive);
    if (!act.length) return rows;
    return rows.filter(r => act.every(f => testFilter(r, f)));
}

/* ════════════════════════════════════════════════════════════════════════════
   4. QUERY LANGUAGE
   roce > 20 AND pe between 5 and 25 AND trend in (stage2) AND pe < 0.8 * industry_pe_median
   AND is_debt_free is true AND red_flags hasnot (high_debt, beneish_risk)
   Metrics match by key or label ("Sales CAGR 3Y" → sales_cagr_3y).
   ════════════════════════════════════════════════════════════════════════════ */

const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIAS = (() => {
    const map = new Map();
    for (const m of METRICS) { map.set(norm(m.key), m.key); map.set(norm(m.label), m.key); }
    const extra = {
        mcap: "market_cap_cr", marketcap: "market_cap_cr", price: "current_price", de: "debt_eq",
        debttoequity: "debt_eq", dividendyield: "div_yld", divyield: "div_yld", yield: "div_yld",
        opm: "ebitda_margin", npm: "pat_margin", promoter: "promoter_pct", fii: "fii_pct", dii: "dii_pct",
        rs: "rs_rating", stage: "trend", score: "overall_score", fscore: "piotroski_f", piotroski: "piotroski_f",
        salesgrowth3y: "sales_cagr_3y", profitgrowth3y: "profit_cagr_3y", interestcoverage: "icr",
    };
    for (const [k, v] of Object.entries(extra)) map.set(k, v);
    return map;
})();
const resolveMetric = word => ALIAS.get(norm(word)) || null;

function parseQuery(text) {
    const src = String(text || "").trim();
    if (!src) return { filters: [] };
    const clauses = [];
    // Split on AND, but not the AND inside "between x and y".
    const parts = src.split(/\s+and\s+/i);
    for (let i = 0; i < parts.length; i++) {
        let c = parts[i].trim();
        if (/\sbetween\s+[-\d.]+\s*$/i.test(c) && i + 1 < parts.length) { c += " and " + parts[++i].trim(); }
        if (c) clauses.push(c);
    }
    const filters = [];
    for (const c of clauses) {
        let m;
        if ((m = /^(.+?)\s+between\s+(-?[\d.]+)\s+and\s+(-?[\d.]+)$/i.exec(c))) {
            const col = resolveMetric(m[1]);
            if (!col) return { error: `Unknown metric "${m[1].trim()}"` };
            filters.push(newFilter(col, { op: "between", val: m[2], val2: m[3] }));
            continue;
        }
        if ((m = /^(.+?)\s+(in|notin|not\s+in|has|hasnot|has\s+not)\s*\((.*)\)$/i.exec(c))) {
            const col = resolveMetric(m[1]);
            if (!col) return { error: `Unknown metric "${m[1].trim()}"` };
            const op = m[2].toLowerCase().replace(/\s+/g, "");
            const vals = m[3].split(",").map(s => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
            const meta = METRIC[col];
            const fixed = meta.kind === "stage"
                ? vals.map(v => /^\d$/.test(v) ? "stage" + v : v.toLowerCase().replace(/\s+/g, ""))
                : vals;
            filters.push(newFilter(col, { op, vals: fixed }));
            continue;
        }
        if ((m = /^(.+?)\s+is\s+(true|false|yes|no)$/i.exec(c))) {
            const col = resolveMetric(m[1]);
            if (!col) return { error: `Unknown metric "${m[1].trim()}"` };
            filters.push(newFilter(col, { op: "is", val: /^(true|yes)$/i.test(m[2]) }));
            continue;
        }
        if ((m = /^(.+?)\s*(>=|<=|!=|=|>|<)\s*(.+)$/.exec(c))) {
            const col = resolveMetric(m[1]);
            if (!col) return { error: `Unknown metric "${m[1].trim()}"` };
            const op = m[2], rhs = m[3].trim();
            const meta = METRIC[col];
            if (meta.kind === "stage" || meta.kind === "text") {
                const v = meta.kind === "stage" ? (/^\d$/.test(rhs) ? "stage" + rhs : rhs.toLowerCase()) : rhs.replace(/^['"]|['"]$/g, "");
                filters.push(newFilter(col, { op: op === "!=" ? "notin" : "in", vals: [v] }));
                continue;
            }
            if (num(rhs) != null) { filters.push(newFilter(col, { op, val: rhs })); continue; }
            const cm = /^(?:(-?[\d.]+)\s*\*\s*)?(.+)$/.exec(rhs);
            const rcol = cm && resolveMetric(cm[2]);
            if (!rcol) return { error: `Can't read "${rhs}" — use a number or another metric` };
            filters.push(newFilter(col, { op, valType: "column", rhsCol: rcol, rhsMul: cm[1] || "1" }));
            continue;
        }
        return { error: `Can't read "${c}"` };
    }
    return { filters };
}

function filtersToQuery(filters) {
    return (filters || []).filter(isActive).map(f => {
        if (["in", "notin", "has", "hasnot"].includes(f.op)) return `${f.col} ${f.op} (${f.vals.join(", ")})`;
        if (f.op === "is") return `${f.col} is ${f.val === true || f.val === "true"}`;
        if (f.op === "between") return `${f.col} between ${f.val} and ${f.val2}`;
        if (f.valType === "column") return `${f.col} ${f.op} ${(num(f.rhsMul) ?? 1) !== 1 ? f.rhsMul + " * " : ""}${f.rhsCol}`;
        return `${f.col} ${f.op} ${f.val}`;
    }).join("\nAND ");
}

function describeFilter(f) {
    const m = METRIC[f.col];
    const label = m?.label || f.col;
    const opLabel = { ">=": "≥", "<=": "≤", "!=": "≠" }[f.op] || f.op;
    if (!isActive(f)) return `${label} …`;
    if (f.op === "in") return `${label}: ${f.vals.map(v => fmtThreshold(m, v)).join(", ")}`;
    if (f.op === "notin") return `${label} not ${f.vals.map(v => fmtThreshold(m, v)).join(", ")}`;
    if (f.op === "has") return `Has ${f.vals.map(v => FLAG_LABEL[v] || v).join(" / ")}`;
    if (f.op === "hasnot") return f.vals.length > 3 ? `No major red flags` : `No ${f.vals.map(v => (FLAG_LABEL[v] || v).toLowerCase()).join(", ")}`;
    if (f.op === "is") return (f.val === true || f.val === "true") ? label : `Not ${label.toLowerCase()}`;
    if (f.op === "between") return `${label} ${fmtThreshold(m, f.val)}–${fmtThreshold(m, f.val2)}`;
    if (f.valType === "column") {
        const mul = num(f.rhsMul) ?? 1;
        return `${label} ${opLabel} ${mul !== 1 ? mul + "× " : ""}${METRIC[f.rhsCol]?.label || f.rhsCol}`;
    }
    return `${label} ${opLabel} ${fmtThreshold(m, f.val)}`;
}

/* ════════════════════════════════════════════════════════════════════════════
   5. PRE-BUILT SCANNERS
   ════════════════════════════════════════════════════════════════════════════ */

const CATEGORIES = [
    { id: "all", label: "All scanners" },
    { id: "quality", label: "Quality", hue: 152 },
    { id: "growth", label: "Growth", hue: 210 },
    { id: "value", label: "Value", hue: 38 },
    { id: "momentum", label: "Techno-Funda", hue: 268 },
    { id: "income", label: "Income", hue: 175 },
    { id: "ownership", label: "Ownership", hue: 328 },
    { id: "forensic", label: "Forensic", hue: 4 },
];
const CAT = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

const F = (col, op, val, extra = {}) => newFilter(col, { op, val: val ?? "", ...extra });
const NO_MAJOR_FLAGS = ["high_debt", "beneish_risk", "altman_distress", "negative_ocf", "mcap_review"];

const SCANNERS = [
    {
        id: "sc_compounders", cat: "quality", name: "Quality Compounders",
        thesis: "High, consistent returns on capital, steady double-digit growth, low debt and profits that turn into cash.",
        filters: [F("market_cap_cr", ">", "1000"), F("roce", ">", "20"), F("avg_roce_3y", ">", "18"), F("sales_cagr_3y", ">", "12"),
        F("profit_cagr_3y", ">", "12"), F("debt_eq", "<", "0.5"), F("cfo_pat_3y", ">", "0.8")],
        sort: ["quality_score", false], preset: "profitability",
    },
    {
        id: "sc_coffee_can", cat: "quality", name: "Coffee Can",
        thesis: "Large, durable franchises: sustained ROCE above 15% and revenue compounding above 10% for years.",
        filters: [F("market_cap_cr", ">", "5000"), F("avg_roce_5y", ">", "15"), F("avg_roce_3y", ">", "15"), F("sales_cagr_3y", ">", "10"),
        F("debt_eq", "<", "1")],
        sort: ["avg_roce_5y", false], preset: "profitability",
    },
    {
        id: "sc_debt_free", cat: "quality", name: "Debt-Free Leaders",
        thesis: "No borrowings, strong returns and real growth — businesses that fund themselves.",
        filters: [F("market_cap_cr", ">", "2000"), F("is_debt_free", "is", true), F("roe", ">", "15"), F("sales_cagr_3y", ">", "10")],
        sort: ["roe", false], preset: "health",
    },
    {
        id: "sc_garp", cat: "growth", name: "Growth at a Reasonable Price",
        thesis: "Fast EPS growth that the market hasn't fully priced in — PEG below 1.2 with strong ROE.",
        filters: [F("market_cap_cr", ">", "1000"), F("peg", "between", "0.1", { val2: "1.2" }), F("eps_cagr_3y", ">", "15"), F("roe", ">", "15")],
        sort: ["peg", true], preset: "growth",
    },
    {
        id: "sc_accelerators", cat: "growth", name: "Earnings Accelerators",
        thesis: "Latest quarter fires on every cylinder: sales and profit up sharply, margins expanding, a profit-growth streak.",
        filters: [F("market_cap_cr", ">", "500"), F("sales_growth_yoy_q", ">", "20"), F("pat_growth_yoy_q", ">", "25"),
        F("q_opm_change_yoy", ">", "0"), F("profit_growth_streak", ">=", "2")],
        sort: ["pat_growth_yoy_q", false], preset: "quarterly",
    },
    {
        id: "sc_high_growth", cat: "growth", name: "High-Growth Mid & Small Caps",
        thesis: "₹1,000–20,000 Cr companies compounding sales and profit above 20% with returns to match.",
        filters: [F("market_cap_cr", "between", "1000", { val2: "20000" }), F("sales_cagr_3y", ">", "20"), F("profit_cagr_3y", ">", "20"),
        F("roce", ">", "15"), F("red_flags", "hasnot", null, { vals: NO_MAJOR_FLAGS })],
        sort: ["growth_score", false], preset: "growth",
    },
    {
        id: "sc_deep_value", cat: "value", name: "Deep Value",
        thesis: "Cheap on earnings and book, still earning decent returns, with an improving Piotroski checklist.",
        filters: [F("market_cap_cr", ">", "500"), F("pe", "between", "1", { val2: "12" }), F("pb", "<", "1.5"), F("roce", ">", "12"),
        F("debt_eq", "<", "0.7"), F("piotroski_f", ">=", "6")],
        sort: ["value_score", false], preset: "valuation",
    },
    {
        id: "sc_magic", cat: "value", name: "Magic Formula",
        thesis: "Greenblatt's recipe: high earnings yield (cheap) plus high return on invested capital (good).",
        filters: [F("market_cap_cr", ">", "1000"), F("earnings_yield", ">", "10"), F("roic", ">", "20")],
        sort: ["earnings_yield", false], preset: "valuation",
    },
    {
        id: "sc_peer_discount", cat: "value", name: "Quality at a Peer Discount",
        thesis: "Above-average quality, priced at least 25% below the industry median P/E.",
        filters: [F("market_cap_cr", ">", "1000"), F("pe_vs_industry_pct", "<", "-25"), F("quality_score", ">", "60"), F("roce", ">", "15")],
        sort: ["pe_vs_industry_pct", true], preset: "valuation",
    },
    {
        id: "sc_cash_machines", cat: "value", name: "Cash Machines",
        thesis: "Free-cash-flow yield above 5%, profits fully backed by cash, positive FCF most years.",
        filters: [F("market_cap_cr", ">", "1000"), F("fcf_yield", ">", "5"), F("cfo_pat_3y", ">", "1"), F("fcf_positive_years_5y", ">=", "4"),
        F("roce", ">", "15")],
        sort: ["fcf_yield", false], preset: "cash",
    },
    {
        id: "sc_stage2", cat: "momentum", name: "Stage 2 Leaders",
        thesis: "Fundamentally strong stocks in a Stage 2 advance with RS rating 80+: quality the market is already rewarding.",
        filters: [F("trend", "in", null, { vals: ["stage2"] }), F("rs_rating", ">=", "80"), F("sales_cagr_3y", ">", "15"), F("roe", ">", "15"),
        F("market_cap_cr", ">", "500")],
        sort: ["rs_rating", false], preset: "technical",
    },
    {
        id: "sc_canslim", cat: "momentum", name: "CAN SLIM-style",
        thesis: "Current quarter EPS and sales up 25%+, annual EPS compounding, ROE 17%+, and price leadership.",
        filters: [F("pat_growth_yoy_q", ">", "25"), F("sales_growth_yoy_q", ">", "25"), F("eps_cagr_3y", ">", "25"), F("roe", ">", "17"),
        F("rs_rating", ">=", "80")],
        sort: ["rs_rating", false], preset: "technical",
    },
    {
        id: "sc_base_quality", cat: "momentum", name: "Quality in a Base",
        thesis: "High-quality businesses resting in Stage 1 — candidates to watch before the next advance.",
        filters: [F("trend", "in", null, { vals: ["stage1"] }), F("quality_score", ">", "70"), F("market_cap_cr", ">", "1000")],
        sort: ["quality_score", false], preset: "technical",
    },
    {
        id: "sc_dividend", cat: "income", name: "Dividend Champions",
        thesis: "Yield above 3% paid every year for five years, with a sustainable payout and a clean balance sheet.",
        filters: [F("div_yld", ">", "3"), F("dividend_years_5y", "=", "5"), F("dividend_payout", "<", "75"), F("debt_eq", "<", "1"),
        F("market_cap_cr", ">", "1000")],
        sort: ["div_yld", false], preset: "income",
    },
    {
        id: "sc_psu_yield", cat: "income", name: "PSU Yield Plays",
        thesis: "Government-owned companies with dividend yield above 4% and P/E below 15.",
        filters: [F("govt_pct", ">", "0"), F("promoter_pct", ">", "50"), F("div_yld", ">", "4"), F("pe", "between", "1", { val2: "15" })],
        sort: ["div_yld", false], preset: "income",
    },
    {
        id: "sc_promoter_buying", cat: "ownership", name: "Promoter Buying",
        thesis: "Promoters added more than 1 percentage point over the year — insiders putting money where their mouth is.",
        filters: [F("promoter_change_1y", ">", "1"), F("promoter_pct", ">", "35"), F("market_cap_cr", ">", "500")],
        sort: ["promoter_change_1y", false], preset: "ownership",
    },
    {
        id: "sc_smart_money", cat: "ownership", name: "Institutional Accumulation",
        thesis: "FIIs and DIIs together raised their stake by more than a point last quarter in a profitable company.",
        filters: [F("inst_change_qoq", ">", "1"), F("roe", ">", "12"), F("market_cap_cr", ">", "1000")],
        sort: ["inst_change_qoq", false], preset: "ownership",
    },
    {
        id: "sc_piotroski", cat: "forensic", name: "Piotroski Perfect Scores",
        thesis: "F-score of 8 or 9: fundamentals improving on almost every measure year on year.",
        filters: [F("piotroski_f", ">=", "8"), F("pb", "<", "3"), F("market_cap_cr", ">", "500")],
        sort: ["piotroski_f", false], preset: "forensic",
    },
    {
        id: "sc_clean", cat: "forensic", name: "Clean Books",
        thesis: "Low manipulation risk, safe Altman Z, cash-backed profits and no automated red flags.",
        filters: [F("beneish_m", "<", "-2.22"), F("altman_z", ">", "3"), F("cfo_pat_3y", ">", "0.9"), F("red_flag_count", "=", "0"),
        F("market_cap_cr", ">", "1000")],
        sort: ["altman_z", false], preset: "forensic",
    },
    {
        id: "sc_avoid", cat: "forensic", name: "Red Flag Watchlist",
        thesis: "Companies tripping two or more warnings — manipulation risk, distress, dilution or cash-flow problems. For avoiding, not buying.",
        filters: [F("red_flag_count", ">=", "2"), F("market_cap_cr", ">", "1000")],
        sort: ["red_flag_count", false], preset: "forensic",
    },
];

/* ════════════════════════════════════════════════════════════════════════════
   6. COLUMN PRESETS
   ════════════════════════════════════════════════════════════════════════════ */

const PRESETS = [
    { id: "overview", label: "Overview", cols: ["current_price", "market_cap_cr", "pe", "roce", "roe", "sales_cagr_3y", "profit_cagr_3y", "debt_eq", "overall_score"] },
    { id: "valuation", label: "Valuation", cols: ["current_price", "market_cap_cr", "pe", "pb", "ev_ebitda", "peg", "earnings_yield", "fcf_yield", "pe_vs_industry_pct", "value_score"] },
    { id: "profitability", label: "Profitability", cols: ["market_cap_cr", "roce", "avg_roce_3y", "avg_roce_5y", "roe", "roic", "ebitda_margin", "pat_margin", "opm_stability", "quality_score"] },
    { id: "growth", label: "Growth", cols: ["market_cap_cr", "sales_growth", "sales_cagr_3y", "profit_cagr_3y", "eps_cagr_3y", "ebitda_cagr_3y", "bvps_cagr_3y", "pe", "growth_score"] },
    { id: "quarterly", label: "Quarterly", cols: ["market_cap_cr", "sales_growth_yoy_q", "pat_growth_yoy_q", "ebitda_growth_yoy_q", "sales_growth_qoq", "q_opm", "q_opm_change_yoy", "profit_growth_streak", "pe"] },
    { id: "health", label: "Health", cols: ["market_cap_cr", "debt_eq", "net_debt_ebitda", "icr", "current_ratio", "is_debt_free", "altman_z", "financial_health_score"] },
    { id: "cash", label: "Cash Flow", cols: ["market_cap_cr", "fcf", "fcf_yield", "fcf_margin", "cfo_pat", "cfo_pat_3y", "fcf_positive_years_5y", "capex_to_sales", "accruals_ratio"] },
    { id: "income", label: "Dividends", cols: ["current_price", "market_cap_cr", "div_yld", "dps", "dividend_payout", "dividend_years_5y", "fcf_yield", "pe", "debt_eq"] },
    { id: "ownership", label: "Ownership", cols: ["market_cap_cr", "promoter_pct", "promoter_change_qoq", "promoter_change_1y", "fii_pct", "fii_change_qoq", "dii_pct", "dii_change_qoq", "num_shareholders"] },
    { id: "technical", label: "Techno-Funda", cols: ["current_price", "market_cap_cr", "trend", "rs_rating", "pe", "roe", "sales_cagr_3y", "profit_cagr_3y", "quality_score"] },
    { id: "forensic", label: "Forensic", cols: ["market_cap_cr", "piotroski_f", "altman_z", "beneish_m", "cfo_pat_3y", "accruals_ratio", "debtor_days_change_3y", "shares_change_3y_pct", "red_flags"] },
];
const PRESET = Object.fromEntries(PRESETS.map(p => [p.id, p]));

/* ════════════════════════════════════════════════════════════════════════════
   7. DATA LAYER  (memory + compact localStorage cache, stale-while-revalidate)
   ════════════════════════════════════════════════════════════════════════════ */

const LS_DATA = "te_screenerpro_v1";
const FRESH_MS = 30 * 60 * 1000;
const STALE_OK_MS = 24 * 60 * 60 * 1000;
const STALE_ROW_DAYS = 30; // rows not refreshed for a month are leftovers (old BSE codes, merged companies)

let _cache = { rows: null, loadedAt: 0 };
let _inflight = null;
let _n500 = null;

function prepareRows(raw) {
    const cutoff = Date.now() - STALE_ROW_DAYS * 86400000;
    const byName = new Map();
    for (const r of raw) {
        const t = String(r.ticker || "").trim();
        if (!t || /^\d+$/.test(t)) continue;                                  // BSE scrip codes
        if (r.updated_at && Date.parse(r.updated_at) < cutoff) continue;        // stale leftovers
        const fii = num(r.fii_pct), dii = num(r.dii_pct);
        r.inst_pct = fii != null || dii != null ? (fii ?? 0) + (dii ?? 0) : null;
        const fq = num(r.fii_change_qoq), dq = num(r.dii_change_qoq);
        r.inst_change_qoq = fq != null || dq != null ? (fq ?? 0) + (dq ?? 0) : null;
        r.red_flags = Array.isArray(r.red_flags) ? r.red_flags : [];
        r.red_flag_count = r.red_flags.filter(x => x !== "mcap_review").length;
        const g = num(r.graham_number), p = num(r.current_price);
        r.graham_upside = g != null && p ? (g / p - 1) * 100 : null;
        const key = String(r.name || t).trim().toLowerCase();
        const prev = byName.get(key);
        if (!prev || (num(r.market_cap_cr) ?? 0) > (num(prev.market_cap_cr) ?? 0)) byName.set(key, r);
    }
    return [...byName.values()];
}

function writeLs(rows) {
    try {
        const cols = FETCH_FIELDS;
        const data = rows.map(r => cols.map(c => r[c] ?? null));
        localStorage.setItem(LS_DATA, JSON.stringify({ at: Date.now(), cols, data }));
    } catch { /* quota — memory cache still works */ }
}
function readLs() {
    try {
        const s = JSON.parse(localStorage.getItem(LS_DATA) || "null");
        if (!s || Date.now() - s.at > STALE_OK_MS || !Array.isArray(s.data)) return null;
        const rows = s.data.map(a => Object.fromEntries(s.cols.map((c, i) => [c, a[i]])));
        return { rows: prepareRows(rows), loadedAt: s.at };
    } catch { return null; }
}

async function fetchAllRatios() {
    const PAGE = 1000;
    const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Prefer: "count=exact" };
    const get = async select => {
        const base = `${SUPABASE_URL}/rest/v1/stock_ratios?select=${select}&order=market_cap_cr.desc.nullslast&limit=${PAGE}`;
        const first = await fetch(`${base}&offset=0`, { headers });
        if (!first.ok) { const e = new Error(`HTTP ${first.status}`); e.status = first.status; throw e; }
        const total = parseInt(first.headers.get("content-range")?.split("/")[1] || "0", 10);
        const pages = [await first.json()];
        const offsets = [];
        for (let o = PAGE; o < total; o += PAGE) offsets.push(o);
        pages.push(...await Promise.all(offsets.map(o => fetch(`${base}&offset=${o}`, { headers }).then(r => r.ok ? r.json() : []))));
        return pages.flat().filter(Boolean);
    };
    let raw;
    try { raw = await get(FETCH_FIELDS.join(",")); }
    catch (e) {
        // A column this file expects isn't in the table yet (migration not run) — fall back to everything.
        if (e.status === 400) raw = await get("*"); else throw e;
    }
    const rows = prepareRows(raw);
    _cache = { rows, loadedAt: Date.now() };
    writeLs(rows);
    return rows;
}

export function loadRatios(force = false) {
    if (!_cache.rows) { const ls = readLs(); if (ls) _cache = ls; }
    if (!force && _cache.rows && Date.now() - _cache.loadedAt < FRESH_MS) return Promise.resolve(_cache.rows);
    if (!_inflight) _inflight = fetchAllRatios().finally(() => { _inflight = null; });
    return _inflight;
}

async function loadNifty500() {
    if (_n500) return _n500;
    try {
        const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
        const r = await fetch(`${SUPABASE_URL}/rest/v1/nifty_constituents?select=ticker&limit=1000`, { headers });
        const rows = await r.json();
        if (Array.isArray(rows) && rows.length) _n500 = new Set(rows.map(x => x.ticker));
    } catch { /* universe falls back to all */ }
    return _n500 || new Set();
}

// Warm the cache early (call from App when the FinEdge tab is hovered, optional).
export function prefetchScreenerPro() { return loadRatios(false).catch(() => null); }

/* ── Saved screens: same table + keys as the old ScreenerModule ─────────────── */

const LS_GUEST = "screener_screens";
const lsUser = uid => `screener_screens_${uid}`;
const authHeaders = s => ({ apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${s.access_token}` });

async function remoteList(s) {
    if (!s?.user?.id || !s?.access_token) return null;
    try {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/screener_screens?select=id,name,filters,sort_order&user_id=eq.${s.user.id}&order=sort_order.asc`, { headers: authHeaders(s) });
        const d = await r.json();
        return Array.isArray(d) ? d : null;
    } catch { return null; }
}
async function remoteUpsert(s, sc, order) {
    if (!s?.user?.id || !s?.access_token) return;
    try {
        await fetch(`${SUPABASE_URL}/rest/v1/screener_screens?on_conflict=user_id,id`, {
            method: "POST",
            headers: { ...authHeaders(s), "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
            body: JSON.stringify({ id: sc.id, user_id: s.user.id, name: sc.name, filters: sc.filters || [], sort_order: order, updated_at: new Date().toISOString() }),
        });
    } catch { /* stays local */ }
}
async function remoteDelete(s, id) {
    if (!s?.user?.id || !s?.access_token) return;
    try {
        await fetch(`${SUPABASE_URL}/rest/v1/screener_screens?user_id=eq.${s.user.id}&id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: authHeaders(s) });
    } catch { /* ignore */ }
}
const readLocalScreens = uid => {
    try {
        const s = JSON.parse(localStorage.getItem(uid ? lsUser(uid) : LS_GUEST) || "[]");
        return Array.isArray(s) ? s.filter(x => x && x.id && x.id !== "technofunda_scan") : [];
    } catch { return []; }
};
const writeLocalScreens = (uid, list) => { try { localStorage.setItem(uid ? lsUser(uid) : LS_GUEST, JSON.stringify(list)); } catch { } };

/* ════════════════════════════════════════════════════════════════════════════
   8. STATS HELPERS
   ════════════════════════════════════════════════════════════════════════════ */

function quantiles(rows, key) {
    const v = [];
    for (const r of rows) { const x = num(r[key]); if (x != null && isFinite(x)) v.push(x); }
    if (v.length < 5) return null;
    v.sort((a, b) => a - b);
    const q = p => v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))];
    return { n: v.length, p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9), min: v[0], max: v[v.length - 1], values: v };
}
function median(rows, key) {
    const v = [];
    for (const r of rows) { const x = num(r[key]); if (x != null && isFinite(x)) v.push(x); }
    if (!v.length) return null;
    v.sort((a, b) => a - b);
    const mid = v.length >> 1;
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function sortRows(rows, col, asc) {
    const m = METRIC[col];
    const val = r => {
        const x = r[col];
        if (m?.kind === "flags") return Array.isArray(x) ? x.length : null;
        if (m?.kind === "stage") return x ? Number(String(x).replace(/\D/g, "")) : null;
        if (m?.kind === "text") return x ? String(x) : null;
        if (m?.kind === "bool") return x == null ? null : x ? 1 : 0;
        return num(x);
    };
    return [...rows].sort((a, b) => {
        const av = val(a), bv = val(b);
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (typeof av === "string") return asc ? av.localeCompare(bv) : bv.localeCompare(av);
        return asc ? av - bv : bv - av;
    });
}

function toCsv(rows, cols) {
    const esc = s => { const t = s == null ? "" : String(s); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const head = ["Ticker", "Company", "Sector", "Industry", ...cols.map(c => METRIC[c]?.label || c)];
    const body = rows.map(r => [r.ticker, r.name, r.sector, r.industry, ...cols.map(c => {
        const v = r[c];
        return Array.isArray(v) ? v.join("|") : v;
    })]);
    return [head, ...body].map(line => line.map(esc).join(",")).join("\n");
}

/* ════════════════════════════════════════════════════════════════════════════
   9. THEME + STYLES
   ════════════════════════════════════════════════════════════════════════════ */

function isDarkBg(hex) {
    const h = String(hex || "").replace("#", "");
    if (h.length < 6) return false;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
}

function makeTokens(T) {
    const dark = isDarkBg(T?.bg);
    return {
        dark,
        bg: T?.bg || (dark ? "#0b1120" : "#f2f2f0"),
        surface: T?.surface || (dark ? "#0f1a2c" : "#ffffff"),
        card: T?.card || (dark ? "#111d31" : "#ffffff"),
        border: T?.border || (dark ? "#1f2d44" : "#e3e1da"),
        borderStrong: T?.borderStrong || (dark ? "#2c3d59" : "#c7c3b6"),
        text: T?.text || (dark ? "#e8edf6" : "#12161f"),
        sub: T?.subtext || (dark ? "#9aa8bf" : "#5c6270"),
        muted: T?.muted || (dark ? "#6f7d95" : "#6b6d66"),
        accent: dark ? "#7aa2f7" : (T?.accent || "#1e3a63"),
        accentInk: dark ? "#0b1120" : "#ffffff",
        pos: T?.posText || T?.pos || (dark ? "#3ecf9a" : "#0d7a5f"),
        neg: T?.negText || T?.neg || (dark ? "#ff7a8a" : "#b0273e"),
        gold: T?.gold || (dark ? "#e0b354" : "#96721f"),
        amber: T?.amber || (dark ? "#f0a23b" : "#b4650a"),
        mono: "'IBM Plex Mono', ui-monospace, monospace",
        sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    };
}

const hueFor = cat => CAT[cat]?.hue ?? 210;
const catColor = (tk, cat, a = 1) => `hsla(${hueFor(cat)}, ${tk.dark ? 62 : 52}%, ${tk.dark ? 64 : 38}%, ${a})`;

function Styles({ tk }) {
    const css = `
.sp{--bg:${tk.bg};--surface:${tk.surface};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};
  --ac:${tk.accent};--acInk:${tk.accentInk};--pos:${tk.pos};--neg:${tk.neg};--gold:${tk.gold};--amber:${tk.amber};
  --acFill:${tk.dark ? "rgba(122,162,247,.12)" : "rgba(30,58,99,.07)"};--hover:${tk.dark ? "rgba(255,255,255,.035)" : "rgba(18,22,31,.03)"};
  --line:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"};--head:${tk.dark ? "#0f1a2c" : "#fafaf8"};
  --shadow:${tk.dark ? "0 1px 0 rgba(255,255,255,.03), 0 18px 40px rgba(0,0,0,.28)" : "0 1px 0 rgba(18,22,31,.02), 0 14px 36px rgba(18,22,31,.06)"};
  font-family:${tk.sans};color:var(--tx);background:var(--bg);flex:1;min-height:0;overflow:auto;width:100%;-webkit-font-smoothing:antialiased}
.sp *{box-sizing:border-box}
.sp-wrap{max-width:1480px;margin:0 auto;padding:26px 28px 56px}
.sp-mono{font-family:${tk.mono};font-variant-numeric:tabular-nums}
.sp-eyebrow{font:600 10.5px/1 ${tk.mono};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.sp-h1{font-size:30px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:10px 0 8px}
.sp-lede{font-size:13.5px;line-height:1.65;color:var(--sub);max-width:640px;margin:0}
.sp-card{background:var(--card);border:1px solid var(--bd);border-radius:18px;box-shadow:var(--shadow)}
.sp-btn{display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 14px;border-radius:10px;border:1px solid var(--bd);background:var(--card);color:var(--tx);
  font:500 12.5px ${tk.sans};cursor:pointer;transition:border-color .15s,background .15s,transform .15s;white-space:nowrap}
.sp-btn:hover{border-color:var(--bd2);background:var(--hover)}
.sp-btn:disabled{opacity:.45;cursor:default}
.sp-btn.pri{background:var(--ac);border-color:var(--ac);color:var(--acInk);font-weight:600}
.sp-btn.pri:hover{filter:brightness(1.08)}
.sp-btn.ghost{background:transparent;border-color:transparent;color:var(--sub)}
.sp-btn.ghost:hover{background:var(--hover);color:var(--tx)}
.sp-btn.sm{height:30px;padding:0 10px;font-size:12px;border-radius:8px}
.sp-btn.danger:hover{color:var(--neg);border-color:var(--neg)}
.sp-seg{display:inline-flex;padding:3px;border-radius:11px;background:${tk.dark ? "rgba(255,255,255,.04)" : "rgba(18,22,31,.045)"};gap:2px}
.sp-seg button{height:30px;padding:0 13px;border-radius:8px;border:0;background:transparent;color:var(--sub);font:500 12.5px ${tk.sans};cursor:pointer;white-space:nowrap}
.sp-seg button[aria-pressed=true]{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd);font-weight:600}
.sp-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:999px;border:1px solid var(--bd);background:var(--card);
  color:var(--sub);font:500 12px ${tk.sans};cursor:pointer;white-space:nowrap;transition:.15s}
.sp-chip:hover{border-color:var(--bd2);color:var(--tx)}
.sp-chip[aria-pressed=true]{background:var(--tx);border-color:var(--tx);color:var(--bg)}
.sp-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;font:500 11px ${tk.sans};white-space:nowrap;
  background:${tk.dark ? "rgba(255,255,255,.05)" : "rgba(18,22,31,.05)"};color:var(--sub)}
.sp-input{height:34px;border-radius:9px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.03)" : "#fff"};color:var(--tx);
  padding:0 10px;font:500 13px ${tk.mono};outline:none;transition:border-color .15s,box-shadow .15s;min-width:0}
.sp-input:focus{border-color:var(--ac);box-shadow:0 0 0 3px var(--acFill)}
.sp-select{appearance:none;-webkit-appearance:none;height:34px;border-radius:9px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.03)" : "#fff"};
  color:var(--tx);padding:0 26px 0 10px;font:500 12.5px ${tk.sans};outline:none;cursor:pointer;
  background-image:linear-gradient(45deg,transparent 50%,var(--mut) 50%),linear-gradient(135deg,var(--mut) 50%,transparent 50%);
  background-position:calc(100% - 13px) 15px,calc(100% - 9px) 15px;background-size:4px 4px;background-repeat:no-repeat}
.sp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:16px}
.sp-scan{position:relative;padding:20px 20px 16px;cursor:pointer;transition:transform .18s,border-color .18s,box-shadow .18s;overflow:hidden;display:flex;flex-direction:column;min-height:236px}
.sp-scan:hover{transform:translateY(-2px);border-color:var(--bd2)}
.sp-scan:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
.sp-scan-name{font-size:16px;font-weight:600;letter-spacing:-.015em;margin:12px 0 6px}
.sp-scan-thesis{font-size:12.5px;line-height:1.55;color:var(--sub);margin:0 0 14px;flex:1}
.sp-count{font:600 26px/1 ${tk.mono};letter-spacing:-.03em}
.sp-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.sp-tile{padding:14px 16px;border-radius:14px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.02)" : "rgba(255,255,255,.7)"}}
.sp-tile-k{font:500 10.5px ${tk.mono};letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
.sp-tile-v{font:600 22px/1.15 ${tk.mono};letter-spacing:-.02em;margin-top:8px}
.sp-tile-s{font-size:11.5px;color:var(--sub);margin-top:3px}
.sp-frow{display:grid;grid-template-columns:minmax(190px,250px) 124px minmax(230px,1fr) minmax(250px,360px) 34px;gap:10px;align-items:center;padding:10px 12px;border-radius:12px;transition:background .15s}
.sp-frow:hover{background:var(--hover)}
.sp-frow.off{opacity:.62}
.sp-metric-btn{display:flex;align-items:center;justify-content:space-between;gap:8px;height:34px;width:100%;padding:0 10px;border-radius:9px;border:1px solid var(--bd);
  background:${tk.dark ? "rgba(255,255,255,.03)" : "#fff"};color:var(--tx);font:600 12.5px ${tk.sans};cursor:pointer;text-align:left}
.sp-metric-btn:hover{border-color:var(--bd2)}
.sp-pop{position:absolute;z-index:60;background:var(--card);border:1px solid var(--bd);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,${tk.dark ? .5 : .16});overflow:hidden}
.sp-pop-item{display:block;width:100%;text-align:left;border:0;background:transparent;padding:8px 12px;border-radius:8px;cursor:pointer;color:var(--tx)}
.sp-pop-item:hover,.sp-pop-item[data-hl=true]{background:var(--acFill)}
.sp-opt{display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--bd);background:transparent;color:var(--sub);
  font:500 12px ${tk.sans};cursor:pointer;white-space:nowrap}
.sp-opt[aria-pressed=true]{border-color:var(--ac);background:var(--acFill);color:var(--ac);font-weight:600}
.sp-x{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:var(--mut);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.sp-x:hover{background:var(--hover);color:var(--neg)}
.sp-tbl-wrap{overflow:auto;max-height:calc(100vh - 230px);border-top:1px solid var(--bd)}
.sp-tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}
.sp-tbl th{position:sticky;top:0;z-index:3;background:var(--head);text-align:right;padding:11px 14px;font:600 10.5px ${tk.mono};letter-spacing:.08em;
  text-transform:uppercase;color:var(--mut);border-bottom:1px solid var(--bd);white-space:nowrap;cursor:pointer;user-select:none}
.sp-tbl th:hover{color:var(--tx)}
.sp-tbl th.on{color:var(--ac)}
.sp-tbl th.l,.sp-tbl td.l{text-align:left}
.sp-tbl th.stick,.sp-tbl td.stick{position:sticky;left:0;z-index:2}
.sp-tbl th.stick{z-index:4}
.sp-tbl td{padding:11px 14px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap;font-family:${tk.mono};font-variant-numeric:tabular-nums;background:var(--card)}
.sp-tbl td.stick{background:var(--card)}
.sp-tbl tr.row{cursor:pointer}
.sp-tbl tr.row:hover td{background:${tk.dark ? "#152238" : "#f7f7f4"}}
.sp-tbl td.on{background:${tk.dark ? "#112036" : "#f7f9fc"}}
.sp-tbl tr.row:hover td.on{background:${tk.dark ? "#162843" : "#f0f4fa"}}
.sp-tbl td.fcol{box-shadow:inset 0 0 0 9999px ${tk.dark ? "rgba(122,162,247,.035)" : "rgba(30,58,99,.025)"}}
.sp-pg{min-width:32px;height:32px;padding:0 9px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--sub);font:500 12.5px ${tk.mono};cursor:pointer}
.sp-pg:hover:not(:disabled){background:var(--hover);color:var(--tx)}
.sp-pg[aria-current=page]{border-color:var(--bd);background:var(--card);color:var(--tx);font-weight:600}
.sp-pg:disabled{opacity:.35;cursor:default}
.sp-q{width:100%;min-height:118px;resize:vertical;border-radius:12px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.025)" : "#fcfcfb"};
  color:var(--tx);padding:14px 16px;font:500 13px/1.7 ${tk.mono};outline:none}
.sp-q:focus{border-color:var(--ac);box-shadow:0 0 0 3px var(--acFill)}
.sp-skel{border-radius:8px;background:linear-gradient(90deg,var(--line) 25%,${tk.dark ? "rgba(255,255,255,.09)" : "rgba(18,22,31,.1)"} 50%,var(--line) 75%);background-size:200% 100%;animation:sp-sh 1.3s infinite}
@keyframes sp-sh{0%{background-position:200% 0}100%{background-position:-200% 0}}
.sp-fade{animation:sp-in .28s ease both}
@keyframes sp-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.sp-tip{position:relative}
.sp-tip[data-tip]:hover::after{content:attr(data-tip);position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);width:max-content;max-width:260px;
  padding:8px 10px;border-radius:9px;background:${tk.dark ? "#e8edf6" : "#12161f"};color:${tk.dark ? "#0b1120" : "#fff"};font:500 11.5px/1.45 ${tk.sans};
  text-transform:none;letter-spacing:0;white-space:normal;text-align:left;z-index:80;pointer-events:none;box-shadow:0 10px 30px rgba(0,0,0,.2)}
@media (max-width:1100px){.sp-frow{grid-template-columns:1fr 120px 1fr 34px}.sp-frow .hint{grid-column:1/-1}}
@media (max-width:760px){
  .sp-wrap{padding:16px 14px 40px}.sp-h1{font-size:23px}.sp-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .sp-grid{grid-template-columns:1fr}.sp-frow{grid-template-columns:1fr;gap:8px;position:relative;padding:12px 44px 14px 10px;border-bottom:1px solid var(--line);border-radius:0}
  .sp-frow .sp-x{position:absolute;top:13px;right:6px}.sp-thesis{display:none}
  .sp-scan{min-height:0}
}`;
    return <style>{css}</style>;
}

const Icon = {
    back: <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3 5 8l5 5" /></svg>,
    plus: <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 1.5v9M1.5 6h9" /></svg>,
    x: <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M3 3l6 6M9 3 3 9" /></svg>,
    chev: <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4 5 6.5 7.5 4" /></svg>,
    search: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>,
    download: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13h10" /></svg>,
    cols: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M6 3v10M10 3v10" /></svg>,
    refresh: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M13 3v3.5H9.5" /><path d="M13 6.5A5 5 0 1 0 13.5 10" /></svg>,
    save: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M3 2.5h8l2.5 2.5v8.5H3z" /><path d="M5.5 2.5v3h5v-3M5.5 13.5V9.5h5v4" /></svg>,
    code: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4" /></svg>,
    sliders: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7" /><circle cx="11" cy="4.5" r="1.5" /><circle cx="5" cy="11.5" r="1.5" /></svg>,
    copy: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="5" y="5" width="8.5" height="8.5" rx="2" /><path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h6.5" /></svg>,
    trash: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>,
};

/* ════════════════════════════════════════════════════════════════════════════
   10. SMALL PIECES
   ════════════════════════════════════════════════════════════════════════════ */

function useNarrow(px) {
    const get = () => typeof window !== "undefined" && window.innerWidth <= px;
    const [v, setV] = useState(get);
    useEffect(() => {
        const on = () => setV(get());
        window.addEventListener("resize", on);
        return () => window.removeEventListener("resize", on);
    }, [px]);
    return v;
}

function useOutside(ref, onOut, active) {
    useEffect(() => {
        if (!active) return undefined;
        const h = e => { if (ref.current && !ref.current.contains(e.target)) onOut(); };
        const k = e => { if (e.key === "Escape") onOut(); };
        document.addEventListener("mousedown", h);
        document.addEventListener("keydown", k);
        return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
    }, [active, onOut, ref]);
}

function ScoreBar({ v, tk }) {
    const n = num(v);
    if (n == null) return <span style={{ color: "var(--mut)", opacity: .55 }}>–</span>;
    const c = n >= 75 ? tk.pos : n >= 50 ? tk.accent : n >= 30 ? tk.amber : tk.neg;
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
            <span style={{ width: 46, height: 5, borderRadius: 3, background: "var(--line)", overflow: "hidden" }}>
                <span style={{ display: "block", width: `${Math.max(3, Math.min(100, n))}%`, height: "100%", borderRadius: 3, background: c }} />
            </span>
            <span style={{ minWidth: 22, fontWeight: 600 }}>{Math.round(n)}</span>
        </span>
    );
}

function RsPill({ v, tk }) {
    const n = num(v);
    if (n == null) return <span style={{ color: "var(--mut)", opacity: .55 }}>–</span>;
    const c = n >= 80 ? tk.pos : n >= 60 ? tk.accent : n >= 40 ? tk.sub : tk.neg;
    return <span style={{ display: "inline-block", minWidth: 34, padding: "2px 7px", borderRadius: 6, fontWeight: 600, color: c, background: `color-mix(in srgb, ${c} 12%, transparent)`, textAlign: "center" }}>{Math.round(n)}</span>;
}

function StageBadge({ v, tk }) {
    if (!v) return <span style={{ color: "var(--mut)", opacity: .55 }}>–</span>;
    const c = { stage1: tk.sub, stage2: tk.pos, stage3: tk.amber, stage4: tk.neg }[v] || tk.sub;
    return (
        <span className="sp-tip" data-tip={STAGE_LABEL[v]} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "2px 8px", borderRadius: 6, color: c, background: `color-mix(in srgb, ${c} 11%, transparent)`, fontWeight: 600, fontSize: 12 }}>
            <span style={{ width: 6, height: 6, borderRadius: 3, background: c }} />{STAGE_SHORT[v]}
        </span>
    );
}

function Flags({ v, tk }) {
    const list = (Array.isArray(v) ? v : []).filter(x => x !== "mcap_review");
    if (!list.length) return <span style={{ color: tk.pos, fontSize: 12 }}>✓ Clean</span>;
    return (
        <span className="sp-tip" data-tip={list.map(f => FLAG_LABEL[f] || f).join(" · ")}
            style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 6, color: tk.neg, background: `color-mix(in srgb, ${tk.neg} 10%, transparent)`, fontWeight: 600, fontSize: 12 }}>
            ⚑ {list.length}
        </span>
    );
}

function Cell({ m, v, tk }) {
    if (!m) return v ?? "";
    if (m.kind === "score") return <ScoreBar v={v} tk={tk} />;
    if (m.kind === "rs") return <RsPill v={v} tk={tk} />;
    if (m.kind === "stage") return <StageBadge v={v} tk={tk} />;
    if (m.kind === "flags") return <Flags v={v} tk={tk} />;
    if (m.kind === "bool") return v == null ? <span style={{ color: "var(--mut)", opacity: .55 }}>–</span> : v ? <span style={{ color: tk.pos }}>Yes</span> : <span style={{ color: "var(--mut)" }}>No</span>;
    const s = fmtValue(m, v);
    if (s === "") return <span style={{ color: "var(--mut)", opacity: .55 }}>–</span>;
    const n = num(v);
    const signed = m.kind === "chg" || m.kind === "pp";
    const color = signed && n != null && n !== 0 ? (n > 0 ? tk.pos : tk.neg) : n != null && n < 0 ? tk.neg : undefined;
    return <span style={{ color }}>{s}</span>;
}

// Distribution of a metric across the current universe, with the filter's passing range shaded.
function Histogram({ q, f, tk }) {
    if (!q) return null;
    const lo = q.p10 - (q.p90 - q.p10) * 0.12, hi = q.p90 + (q.p90 - q.p10) * 0.12;
    if (!(hi > lo)) return null;
    const BINS = 30, w = 120, h = 26;
    const counts = new Array(BINS).fill(0);
    for (const v of q.values) { if (v < lo || v > hi) continue; counts[Math.min(BINS - 1, Math.floor((v - lo) / (hi - lo) * BINS))]++; }
    const max = Math.max(...counts, 1);
    const pass = x => {
        if (!isActive(f) || f.valType === "column") return false;
        return testFilter({ v: x }, { ...f, col: "v" });
    };
    return (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", flexShrink: 0 }} aria-hidden="true">
            {counts.map((c, i) => {
                const mid = lo + (i + 0.5) / BINS * (hi - lo);
                const bh = Math.max(1.5, c / max * (h - 2));
                return <rect key={i} x={i * (w / BINS) + 0.5} y={h - bh} width={w / BINS - 1} height={bh} rx="1"
                    fill={pass(mid) ? tk.accent : (tk.dark ? "rgba(255,255,255,.14)" : "rgba(18,22,31,.13)")} />;
            })}
        </svg>
    );
}

/* ── Metric picker ─────────────────────────────────────────────────────────── */

function MetricPicker({ value, onPick, tk, narrow }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const [hl, setHl] = useState(0);
    const ref = useRef(null);
    const close = useCallback(() => { setOpen(false); setQ(""); }, []);
    useOutside(ref, close, open);
    const list = useMemo(() => {
        const t = norm(q);
        const all = METRICS.filter(m => !t || norm(m.label).includes(t) || norm(m.key).includes(t) || norm(m.group).includes(t) || norm(m.desc).includes(t));
        return all;
    }, [q]);
    useEffect(() => { setHl(0); }, [q]);
    const m = METRIC[value];
    const pick = k => { onPick(k); close(); };
    let lastGroup = null;
    return (
        <div ref={ref} style={{ position: "relative", minWidth: 0 }}>
            <button className="sp-metric-btn" onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m?.label || "Choose metric"}</span>
                <span style={{ color: "var(--mut)", display: "inline-flex" }}>{Icon.chev}</span>
            </button>
            {open && (
                <div className="sp-pop sp-fade" style={{ top: 40, left: 0, width: narrow ? "calc(100vw - 48px)" : 380 }}>
                    <div style={{ padding: 10, borderBottom: "1px solid var(--bd)", display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ color: "var(--mut)", display: "inline-flex" }}>{Icon.search}</span>
                        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search 120+ metrics — ROCE, PEG, promoter…"
                            onKeyDown={e => {
                                if (e.key === "ArrowDown") { e.preventDefault(); setHl(h => Math.min(list.length - 1, h + 1)); }
                                if (e.key === "ArrowUp") { e.preventDefault(); setHl(h => Math.max(0, h - 1)); }
                                if (e.key === "Enter" && list[hl]) pick(list[hl].key);
                            }}
                            style={{ flex: 1, border: 0, outline: 0, background: "transparent", color: "var(--tx)", font: `500 13px ${tk.sans}` }} />
                    </div>
                    <div role="listbox" style={{ maxHeight: 340, overflow: "auto", padding: 6 }}>
                        {list.length === 0 && <div style={{ padding: 16, fontSize: 12.5, color: "var(--sub)" }}>No metric matches "{q}".</div>}
                        {list.map((x, i) => {
                            const head = x.group !== lastGroup ? (lastGroup = x.group) : null;
                            return (
                                <div key={x.key}>
                                    {head && <div style={{ padding: "10px 12px 4px", font: `600 10px ${tk.mono}`, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--mut)" }}>{head}</div>}
                                    <button className="sp-pop-item" role="option" aria-selected={x.key === value} data-hl={i === hl}
                                        onMouseEnter={() => setHl(i)} onClick={() => pick(x.key)}>
                                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
                                            <span style={{ fontSize: 13, fontWeight: x.key === value ? 700 : 600 }}>{x.label}</span>
                                            <span style={{ font: `500 10.5px ${tk.mono}`, color: "var(--mut)" }}>{x.key}</span>
                                        </div>
                                        <div style={{ fontSize: 11.5, color: "var(--sub)", marginTop: 2, lineHeight: 1.4 }}>{x.desc}</div>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}

/* ── One filter row ───────────────────────────────────────────────────────── */

function FilterRow({ f, onChange, onRemove, universe, stats, textOptions, tk, narrow }) {
    const m = METRIC[f.col];
    const ops = opsFor(m);
    const q = stats(f.col);
    const passCount = useMemo(() => isActive(f) ? universe.reduce((n, r) => n + (testFilter(r, f) ? 1 : 0), 0) : null, [f, universe]);
    const setCol = col => {
        const nm = METRIC[col];
        const keepOp = opsFor(nm).some(o => o.op === f.op);
        onChange({ col, op: keepOp ? f.op : defaultOpFor(nm), val: nm.kind === "bool" ? true : (keepOp ? f.val : ""), val2: "", vals: [], valType: "number" });
    };
    const isSet = ["in", "notin", "has", "hasnot"].includes(f.op);
    const options = m?.options || (m?.kind === "text" ? textOptions(f.col) : []);
    const toggle = v => {
        const cur = Array.isArray(f.vals) ? f.vals : [];
        onChange({ vals: cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v] });
    };
    const optLabel = v => m?.kind === "stage" ? STAGE_LABEL[v] : m?.kind === "flags" ? FLAG_LABEL[v] || v : v;

    let valueUi;
    if (m?.kind === "bool") {
        valueUi = (
            <div className="sp-seg">
                <button aria-pressed={f.val === true || f.val === "true"} onClick={() => onChange({ val: true })}>Yes</button>
                <button aria-pressed={f.val === false || f.val === "false"} onClick={() => onChange({ val: false })}>No</button>
            </div>
        );
    } else if (isSet) {
        valueUi = options.length > 12 ? (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <select className="sp-select" value="" onChange={e => e.target.value && toggle(e.target.value)} style={{ maxWidth: 220 }}>
                    <option value="">{(f.vals || []).length ? "Add another…" : "Choose…"}</option>
                    {options.filter(o => !(f.vals || []).includes(o)).map(o => <option key={o} value={o}>{o}</option>)}
                </select>
                {(f.vals || []).map(v => (
                    <button key={v} className="sp-opt" aria-pressed="true" onClick={() => toggle(v)}>{v} <span style={{ marginLeft: 6, opacity: .7 }}>×</span></button>
                ))}
            </div>
        ) : (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {options.map(o => <button key={o} className="sp-opt" aria-pressed={(f.vals || []).includes(o)} onClick={() => toggle(o)}>{optLabel(o)}</button>)}
            </div>
        );
    } else if (f.valType === "column") {
        valueUi = (
            <div style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}>
                <input className="sp-input" value={f.rhsMul ?? "1"} onChange={e => onChange({ rhsMul: e.target.value })} style={{ width: 58, textAlign: "right" }} aria-label="Multiplier" />
                <span style={{ color: "var(--mut)", fontSize: 12 }}>×</span>
                <div style={{ flex: 1, minWidth: 0 }}><MetricPicker value={f.rhsCol} onPick={k => onChange({ rhsCol: k })} tk={tk} narrow={narrow} /></div>
                <button className="sp-btn ghost sm" title="Compare with a number" onClick={() => onChange({ valType: "number", rhsCol: "" })}>#</button>
            </div>
        );
    } else {
        valueUi = (
            <div style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}>
                <input className="sp-input" inputMode="decimal" value={f.val ?? ""} placeholder={q ? `e.g. ${+q.p50.toPrecision(3)}` : "value"}
                    onChange={e => onChange({ val: e.target.value })} style={{ width: f.op === "between" ? 86 : 120, textAlign: "right" }} aria-label="Value" />
                {f.op === "between" && <>
                    <span style={{ color: "var(--mut)", fontSize: 12 }}>and</span>
                    <input className="sp-input" inputMode="decimal" value={f.val2 ?? ""} placeholder={q ? `${+q.p75.toPrecision(3)}` : "value"}
                        onChange={e => onChange({ val2: e.target.value })} style={{ width: 86, textAlign: "right" }} aria-label="Upper value" />
                </>}
                <span style={{ color: "var(--mut)", font: `500 11.5px ${tk.mono}` }}>{["pct", "chg"].includes(m?.kind) ? "%" : m?.kind === "cr" ? "Cr" : m?.kind === "pp" ? "pp" : m?.kind === "days" ? "days" : ""}</span>
                {f.op !== "between" && <button className="sp-btn ghost sm sp-tip" data-tip="Compare with another metric, e.g. P/E < 0.8 × Industry P/E" onClick={() => onChange({ valType: "column", rhsCol: "industry_pe_median", rhsMul: "1" })}>ƒ</button>}
            </div>
        );
    }

    const isNum = m && !["bool", "stage", "flags", "text"].includes(m.kind);
    return (
        <div className={`sp-frow${isActive(f) ? "" : " off"}`}>
            <MetricPicker value={f.col} onPick={setCol} tk={tk} narrow={narrow} />
            {m?.kind === "bool" ? <span style={{ fontSize: 12.5, color: "var(--sub)", paddingLeft: 4 }}>is</span> : (
                <select className="sp-select" value={f.op} onChange={e => onChange({ op: e.target.value, ...(e.target.value === "between" ? { valType: "number" } : {}) })} aria-label="Condition">
                    {ops.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}
                </select>
            )}
            {valueUi}
            <div className="hint" style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                {isNum && q && !narrow && <Histogram q={q} f={f} tk={tk} />}
                <div style={{ minWidth: 0, lineHeight: 1.35 }}>
                    {passCount != null
                        ? <div style={{ font: `600 12px ${tk.mono}`, color: "var(--tx)" }}>{passCount.toLocaleString("en-IN")} <span style={{ fontWeight: 500, color: "var(--mut)" }}>pass</span></div>
                        : <div style={{ fontSize: 11.5, color: "var(--mut)" }}>Incomplete — not applied</div>}
                    {isNum && q && <div style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        median {fmtValue(m, q.p50)} · top ¼ {fmtValue(m, m.dir < 0 ? q.p25 : q.p75)}
                    </div>}
                </div>
            </div>
            <button className="sp-x" onClick={onRemove} aria-label="Remove filter" title="Remove filter">{Icon.x}</button>
        </div>
    );
}

/* ── Results table ─────────────────────────────────────────────────────────── */

function ResultsTable({ rows, cols, filterCols, sort, onSort, tk, openTicker, page, perPage }) {
    const start = (page - 1) * perPage;
    const slice = rows.slice(start, start + perPage);
    return (
        <div className="sp-tbl-wrap">
            <table className="sp-tbl">
                <thead>
                    <tr>
                        <th className="l stick" style={{ width: 48, paddingLeft: 18, cursor: "default" }}>#</th>
                        <th className="l stick" style={{ left: 48, minWidth: 230, cursor: "default", boxShadow: "1px 0 0 var(--bd)" }}>Company</th>
                        {cols.map(c => {
                            const m = METRIC[c];
                            const on = sort[0] === c;
                            return (
                                <th key={c} className={`${on ? "on" : ""} sp-tip`} data-tip={m?.desc} onClick={() => onSort(c)} aria-sort={on ? (sort[1] ? "ascending" : "descending") : "none"}>
                                    {filterCols.has(c) && <span style={{ display: "inline-block", width: 5, height: 5, borderRadius: 3, background: "var(--ac)", marginRight: 6, verticalAlign: "middle" }} />}
                                    {m?.label || c}{on ? (sort[1] ? " ↑" : " ↓") : ""}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {slice.map((r, i) => (
                        <tr key={r.ticker} className="row"
                            onClick={e => openTicker && openTickerFromEvent(e, r.ticker, openTicker)}
                            onAuxClick={e => { if (e.button === 1 && openTicker) openTickerFromEvent(e, r.ticker, openTicker); }}>
                            <td className="l stick" style={{ paddingLeft: 18, color: "var(--mut)", fontSize: 12 }}>{start + i + 1}</td>
                            <td className="l stick" style={{ left: 48, boxShadow: "1px 0 0 var(--bd)", fontFamily: tk.sans, maxWidth: 300 }}>
                                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                        <span style={{ font: `600 13px ${tk.mono}`, color: "var(--tx)" }}>{r.ticker}</span>
                                        {r.is_financial && <span className="sp-tag sp-tip" data-tip="Bank / NBFC / insurer — ROCE, EV and working-capital ratios don't apply" style={{ height: 18, fontSize: 10 }}>FIN</span>}
                                    </span>
                                    <span style={{ fontSize: 12, color: "var(--sub)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 270 }}>
                                        {titleCase(r.name)}{r.industry ? <span style={{ color: "var(--mut)" }}> · {r.industry}</span> : null}
                                    </span>
                                </div>
                            </td>
                            {cols.map(c => (
                                <td key={c} className={`${sort[0] === c ? "on" : ""}${filterCols.has(c) ? " fcol" : ""}`}>
                                    <Cell m={METRIC[c]} v={r[c]} tk={tk} />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function titleCase(s) {
    const t = String(s || "").trim();
    if (!t || /[a-z]/.test(t)) return t;
    return t.toLowerCase().replace(/(^|[\s(/&.-])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/\b(Ltd|Limited|Inds?|Ind|Co|Corp)\b\.?/g, x => x);
}

function MobileCards({ rows, cols, tk, openTicker, page, perPage }) {
    const start = (page - 1) * perPage;
    return (
        <div style={{ display: "grid", gap: 10, padding: 12 }}>
            {rows.slice(start, start + perPage).map(r => (
                <button key={r.ticker} className="sp-card" onClick={e => openTicker && openTickerFromEvent(e, r.ticker, openTicker)}
                    style={{ textAlign: "left", padding: 14, cursor: "pointer", color: "var(--tx)", boxShadow: "none" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ font: `600 14px ${tk.mono}` }}>{r.ticker}</div>
                            <div style={{ fontSize: 12, color: "var(--sub)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{titleCase(r.name)}</div>
                        </div>
                        <div style={{ textAlign: "right", font: `600 13px ${tk.mono}` }}>{fmtValue(METRIC.current_price, r.current_price)}
                            <div style={{ fontSize: 11, color: "var(--mut)", fontWeight: 500 }}>{fmtValue(METRIC.market_cap_cr, r.market_cap_cr)}</div></div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: "10px 12px", marginTop: 12 }}>
                        {cols.filter(c => c !== "current_price" && c !== "market_cap_cr").slice(0, 6).map(c => (
                            <div key={c} style={{ minWidth: 0 }}>
                                <div style={{ font: `500 10px ${tk.mono}`, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--mut)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{METRIC[c]?.label}</div>
                                <div style={{ font: `600 13px ${tk.mono}`, marginTop: 3 }}><Cell m={METRIC[c]} v={r[c]} tk={tk} /></div>
                            </div>
                        ))}
                    </div>
                </button>
            ))}
        </div>
    );
}

function Pager({ page, pages, setPage, perPage, setPerPage, total, tk }) {
    const nums = [];
    for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p - page) <= 1) nums.push(p); else if (nums[nums.length - 1] !== "…") nums.push("…");
    return (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 18px", borderTop: "1px solid var(--bd)", flexWrap: "wrap" }}>
            <span style={{ font: `500 12px ${tk.mono}`, color: "var(--mut)" }}>
                {total === 0 ? "0" : `${((page - 1) * perPage + 1).toLocaleString("en-IN")}–${Math.min(page * perPage, total).toLocaleString("en-IN")}`} of {total.toLocaleString("en-IN")}
            </span>
            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <button className="sp-pg" disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Previous page">‹</button>
                {nums.map((p, i) => p === "…" ? <span key={"e" + i} style={{ color: "var(--mut)", padding: "0 4px" }}>…</span>
                    : <button key={p} className="sp-pg" aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>{p}</button>)}
                <button className="sp-pg" disabled={page === pages} onClick={() => setPage(page + 1)} aria-label="Next page">›</button>
            </div>
            <select className="sp-select" value={perPage} onChange={e => setPerPage(Number(e.target.value))} aria-label="Rows per page" style={{ height: 30 }}>
                {[25, 50, 100, 200].map(n => <option key={n} value={n}>{n} / page</option>)}
            </select>
        </div>
    );
}

function ColumnPicker({ cols, setCols, onClose, tk }) {
    const ref = useRef(null);
    const [q, setQ] = useState("");
    useOutside(ref, onClose, true);
    const t = norm(q);
    const list = METRICS.filter(m => !["text"].includes(m.kind) && (!t || norm(m.label).includes(t) || norm(m.group).includes(t)));
    const groups = GROUPS.map(g => [g, list.filter(m => m.group === g)]).filter(([, l]) => l.length);
    return (
        <div ref={ref} className="sp-pop sp-fade" style={{ top: 42, right: 0, width: 560, maxWidth: "calc(100vw - 32px)" }}>
            <div style={{ padding: 12, borderBottom: "1px solid var(--bd)", display: "flex", gap: 10, alignItems: "center" }}>
                <span style={{ color: "var(--mut)", display: "inline-flex" }}>{Icon.search}</span>
                <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Find a column"
                    style={{ flex: 1, border: 0, outline: 0, background: "transparent", color: "var(--tx)", font: `500 13px ${tk.sans}` }} />
                <span style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)" }}>{cols.length} shown</span>
            </div>
            <div style={{ maxHeight: 420, overflow: "auto", padding: "8px 14px 14px", columns: "2 220px", columnGap: 20 }}>
                {groups.map(([g, l]) => (
                    <div key={g} style={{ breakInside: "avoid", marginBottom: 12 }}>
                        <div style={{ font: `600 10px ${tk.mono}`, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--mut)", padding: "8px 0 4px" }}>{g}</div>
                        {l.map(m => {
                            const on = cols.includes(m.key);
                            return (
                                <label key={m.key} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", fontSize: 12.5, cursor: "pointer", color: on ? "var(--tx)" : "var(--sub)" }}>
                                    <input type="checkbox" checked={on} onChange={() => setCols(on ? cols.filter(c => c !== m.key) : [...cols, m.key])} style={{ accentColor: tk.accent }} />
                                    {m.label}
                                </label>
                            );
                        })}
                    </div>
                ))}
            </div>
        </div>
    );
}

/* ════════════════════════════════════════════════════════════════════════════
   11. MAIN
   ════════════════════════════════════════════════════════════════════════════ */

const CAP_BUCKETS = [
    { id: "any", label: "All caps", test: () => true },
    { id: "large", label: "Large · >₹20k Cr", test: v => v >= 20000 },
    { id: "mid", label: "Mid · ₹5k–20k Cr", test: v => v >= 5000 && v < 20000 },
    { id: "small", label: "Small · ₹500–5k Cr", test: v => v >= 500 && v < 5000 },
    { id: "micro", label: "Micro · <₹500 Cr", test: v => v < 500 },
];
const META_KEY = "screenerpro_meta"; // { [screenId]: { preset, sort, cols } } — view prefs that the remote table doesn't hold
const readMeta = () => { try { return JSON.parse(localStorage.getItem(META_KEY) || "{}"); } catch { return {}; } };
const writeMeta = m => { try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch { } };

export default function ScreenerPro({ T, session = null, tickerFilter = null, technoFundaLabel = null, onClearTickerFilter, onBack = null }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const rootRef = useRef(null);
    const narrow = useNarrow(760);
    const openTicker = useContext(OpenTickerContext);
    const uid = session?.user?.id || null;

    // ── data
    const [rows, setRows] = useState(() => { if (!_cache.rows) { const ls = readLs(); if (ls) _cache = ls; } return _cache.rows || []; });
    const [loading, setLoading] = useState(!_cache.rows);
    const [err, setErr] = useState("");
    const [loadedAt, setLoadedAt] = useState(_cache.loadedAt);
    const [n500, setN500] = useState(_n500);
    const reload = useCallback(force => {
        if (!_cache.rows || force) setLoading(true);
        setErr("");
        loadRatios(force).then(r => { setRows(r); setLoadedAt(_cache.loadedAt); })
            .catch(e => setErr(e.message || "Couldn't load stock data"))
            .finally(() => setLoading(false));
    }, []);
    useEffect(() => { reload(false); loadNifty500().then(setN500); }, [reload]);

    // ── saved screens (same storage as the old ScreenerModule)
    const [mine, setMine] = useState(() => readLocalScreens(uid));
    const [syncing, setSyncing] = useState(false);
    const syncedFor = useRef(null);
    useEffect(() => {
        if (!uid) { syncedFor.current = null; setMine(readLocalScreens(null)); return; }
        if (syncedFor.current === uid) return;
        syncedFor.current = uid;
        setSyncing(true);
        setMine(readLocalScreens(uid));
        remoteList(session).then(list => {
            if (list && list.length) {
                const remote = list.map(r => ({ id: r.id, name: r.name, filters: r.filters || [] })).filter(s => s.id !== "technofunda_scan");
                setMine(remote); writeLocalScreens(uid, remote);
            } else if (list) {
                const local = readLocalScreens(uid).length ? readLocalScreens(uid) : readLocalScreens(null);
                local.forEach((s, i) => remoteUpsert(session, s, i));
                setMine(local); writeLocalScreens(uid, local);
            }
        }).finally(() => setSyncing(false));
    }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
    const pushTimers = useRef({});
    const persistMine = useCallback((next, changedId) => {
        setMine(next);
        writeLocalScreens(uid, next);
        if (uid && changedId) {
            clearTimeout(pushTimers.current[changedId]);
            pushTimers.current[changedId] = setTimeout(() => {
                const i = next.findIndex(s => s.id === changedId);
                if (i >= 0) remoteUpsert(session, next[i], i);
            }, 700);
        }
    }, [uid, session]);

    // ── navigation + the screen being run
    const [view, setView] = useState(tickerFilter ? "run" : "discover");
    const [run, setRun] = useState(() => tickerFilter
        ? { kind: "techno", id: "technofunda", name: technoFundaLabel || "TechnoFunda", filters: [], sort: ["market_cap_cr", false], preset: "overview", dirty: false }
        : null);
    useEffect(() => {
        if (tickerFilter) { setRun({ kind: "techno", id: "technofunda", name: technoFundaLabel || "TechnoFunda", filters: [], sort: ["market_cap_cr", false], preset: "overview", dirty: false }); setView("run"); }
        else if (run?.kind === "techno") { setRun(null); setView("discover"); }
    }, [tickerFilter]); // eslint-disable-line react-hooks/exhaustive-deps

    const [cat, setCat] = useState("all");
    const [mode, setMode] = useState("visual"); // visual | query
    const [queryText, setQueryText] = useState("");
    const [queryErr, setQueryErr] = useState("");
    const [uni, setUni] = useState({ set: "all", cap: "any", sectors: [], exFin: false });
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = useState(50);
    const [showCols, setShowCols] = useState(false);
    const [customCols, setCustomCols] = useState(null);
    const [naming, setNaming] = useState(false);
    const [nameDraft, setNameDraft] = useState("");
    const [toast, setToast] = useState("");
    const flash = msg => { setToast(msg); clearTimeout(flash.t); flash.t = setTimeout(() => setToast(""), 2200); };

    const openRun = r => {
        const meta = readMeta()[r.id] || {};
        setRun({ preset: "overview", sort: ["market_cap_cr", false], ...r, ...(meta.preset ? { preset: meta.preset } : {}), ...(meta.sort ? { sort: meta.sort } : {}), dirty: false });
        setCustomCols(meta.cols || null);
        setMode("visual"); setQueryErr(""); setSearch(""); setPage(1); setNaming(false);
        setView("run");
        requestAnimationFrame(() => rootRef.current?.scrollTo?.({ top: 0 }));
    };
    const openScanner = s => openRun({ kind: "scanner", id: s.id, name: s.name, filters: s.filters.map(f => ({ ...f })), sort: s.sort, preset: s.preset, scanner: s });
    const openMine = s => openRun({ kind: "mine", id: s.id, name: s.name, filters: (s.filters || []).map(f => ({ ...f, id: f.id || newFilter().id })) });
    const newScreen = (filters = [newFilter("market_cap_cr", { op: ">", val: "500" }), newFilter("roce", { op: ">", val: "" })]) =>
        openRun({ kind: "draft", id: "draft_" + Date.now().toString(36), name: "Untitled screen", filters });

    // ── universe
    const sectors = useMemo(() => [...new Set(rows.map(r => r.sector).filter(Boolean))].sort(), [rows]);
    const textOptions = useCallback(col => [...new Set(rows.map(r => r[col]).filter(Boolean))].sort(), [rows]);
    const universe = useMemo(() => {
        const cap = CAP_BUCKETS.find(b => b.id === uni.cap) || CAP_BUCKETS[0];
        return rows.filter(r => {
            if (run?.kind === "techno" && tickerFilter?.size && !tickerFilter.has(r.ticker)) return false;
            if (uni.set === "n500" && n500?.size && !n500.has(r.ticker)) return false;
            if (uni.cap !== "any") { const v = num(r.market_cap_cr); if (v == null || !cap.test(v)) return false; }
            if (uni.sectors.length && !uni.sectors.includes(r.sector)) return false;
            if (uni.exFin && r.is_financial) return false;
            return true;
        });
    }, [rows, uni, n500, run?.kind, tickerFilter]);

    const statsCache = useRef(new Map());
    useEffect(() => { statsCache.current = new Map(); }, [universe]);
    const stats = useCallback(col => {
        if (!statsCache.current.has(col)) statsCache.current.set(col, quantiles(universe, col));
        return statsCache.current.get(col);
    }, [universe]);

    // ── results
    const filters = run?.filters || [];
    const results = useMemo(() => {
        let r = runFilters(universe, filters);
        const t = search.trim().toLowerCase();
        if (t) r = r.filter(x => String(x.ticker).toLowerCase().includes(t) || String(x.name || "").toLowerCase().includes(t));
        return sortRows(r, run?.sort?.[0] || "market_cap_cr", !!run?.sort?.[1]);
    }, [universe, filters, search, run?.sort]);
    useEffect(() => { setPage(1); }, [filters, search, uni, run?.id]);

    const filterCols = useMemo(() => new Set(filters.filter(isActive).map(f => f.col)), [filters]);
    const cols = useMemo(() => {
        const base = customCols || PRESET[run?.preset || "overview"]?.cols || PRESET.overview.cols;
        const extra = [...filterCols].filter(c => !base.includes(c) && METRIC[c]?.kind !== "text");
        return [...base, ...extra];
    }, [customCols, run?.preset, filterCols]);

    // ── scanner gallery: counts + top names
    const gallery = useMemo(() => SCANNERS.map(s => {
        const hits = sortRows(runFilters(rows, s.filters), s.sort[0], s.sort[1]);
        return { s, count: hits.length, top: hits.slice(0, 3) };
    }), [rows]);

    // ── mutations on the running screen
    const updateRun = (patch, markDirty = true) => setRun(prev => {
        const next = { ...prev, ...patch, dirty: markDirty ? true : prev.dirty };
        if (next.kind === "mine" && ("filters" in patch || "name" in patch)) {
            const list = mine.map(s => s.id === next.id ? { ...s, name: next.name, filters: next.filters } : s);
            persistMine(list, next.id);
            next.dirty = false;
        }
        return next;
    });
    const setFilter = (id, patch) => updateRun({ filters: filters.map(f => f.id === id ? { ...f, ...patch } : f) });
    const addFilter = (col = "roe") => updateRun({ filters: [...filters, newFilter(col)] });
    const removeFilter = id => updateRun({ filters: filters.filter(f => f.id !== id) });
    const setSort = col => {
        const cur = run.sort || [];
        const m = METRIC[col];
        const next = cur[0] === col ? [col, !cur[1]] : [col, m?.dir < 0];
        updateRun({ sort: next }, false);
        if (run.kind === "mine") { const meta = readMeta(); meta[run.id] = { ...(meta[run.id] || {}), sort: next }; writeMeta(meta); }
    };
    const setPreset = p => {
        setCustomCols(null);
        updateRun({ preset: p }, false);
        if (run.kind === "mine") { const meta = readMeta(); meta[run.id] = { ...(meta[run.id] || {}), preset: p, cols: null }; writeMeta(meta); }
    };
    const setColsPersist = c => {
        setCustomCols(c);
        if (run.kind === "mine") { const meta = readMeta(); meta[run.id] = { ...(meta[run.id] || {}), cols: c }; writeMeta(meta); }
    };
    const saveAsMine = name => {
        const id = "screen_" + Date.now().toString(36);
        const sc = { id, name: name.trim() || run.name, filters: filters.map(f => ({ ...f })) };
        const list = [...mine, sc];
        persistMine(list, id);
        const meta = readMeta(); meta[id] = { preset: run.preset, sort: run.sort, cols: customCols }; writeMeta(meta);
        setRun({ ...run, kind: "mine", id, name: sc.name, dirty: false });
        setNaming(false);
        flash(uid ? "Saved to your account" : "Saved on this device");
    };
    const deleteMine = id => {
        const list = mine.filter(s => s.id !== id);
        setMine(list); writeLocalScreens(uid, list);
        if (uid) remoteDelete(session, id);
        const meta = readMeta(); delete meta[id]; writeMeta(meta);
        if (run?.id === id) { setRun(null); setView("mine"); }
    };
    const duplicate = () => { setNameDraft(run.name + " (copy)"); setNaming(true); };
    const exportCsv = () => {
        const blob = new Blob([toCsv(results, cols)], { type: "text/csv;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${(run?.name || "screen").replace(/[^\w\- ]+/g, "").trim() || "screen"} ${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const applyQuery = () => {
        const { filters: fs, error } = parseQuery(queryText);
        if (error) { setQueryErr(error); return; }
        setQueryErr("");
        updateRun({ filters: fs });
        setMode("visual");
    };

    // ── summary of the current market (Discover)
    const pulse = useMemo(() => {
        if (!rows.length) return null;
        const latest = rows.reduce((d, r) => (r.price_date && r.price_date > d ? r.price_date : d), "");
        return {
            n: rows.length,
            stage2: rows.filter(r => r.trend === "stage2").length,
            debtFree: rows.filter(r => r.is_debt_free).length,
            pe: median(rows.filter(r => num(r.market_cap_cr) >= 5000), "pe"),
            asOf: latest,
        };
    }, [rows]);

    const sumStats = useMemo(() => results.length ? {
        pe: median(results, "pe"), roce: median(results, "roce"), roe: median(results, "roe"),
        g: median(results, "sales_cagr_3y"), mcap: results.reduce((s, r) => s + (num(r.market_cap_cr) || 0), 0),
    } : null, [results]);

    const fmtDate = d => { if (!d) return "—"; const t = new Date(d); return isNaN(t) ? d : t.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); };
    const ago = loadedAt ? Math.max(0, Math.round((Date.now() - loadedAt) / 60000)) : null;

    /* ─────────────────────────────── DISCOVER ─────────────────────────────── */
    const compact = view === "run";
    const header = (
        <div style={{ display: "flex", alignItems: compact ? "center" : "flex-end", justifyContent: "space-between", gap: 20, flexWrap: "wrap", marginBottom: compact ? 18 : 22 }}>
            <div>
                <div className="sp-eyebrow">FinEdge · Screener</div>
                {!compact && <h1 className="sp-h1">Find the next compounder</h1>}
                {!compact && <p className="sp-lede">{pulse ? `${pulse.n.toLocaleString("en-IN")} NSE companies, 120+ fundamentals, refreshed daily. ` : ""}Start from a curated scanner or build your own with plain filters or a query.</p>}
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <div className="sp-seg" role="tablist">
                    <button role="tab" aria-pressed={view === "discover"} onClick={() => { setView("discover"); rootRef.current?.scrollTo?.({ top: 0 }); }}>Discover</button>
                    <button role="tab" aria-pressed={view === "mine"} onClick={() => setView("mine")}>My Screens{mine.length ? ` · ${mine.length}` : ""}</button>
                    {run && run.kind !== "techno" && <button role="tab" aria-pressed={view === "run"} onClick={() => setView("run")} style={{ maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{run.name}</button>}
                </div>
                <button className="sp-btn pri" onClick={() => newScreen()}>{Icon.plus} New screen</button>
            </div>
        </div>
    );

    const body = (() => {
        if (err && !rows.length) return (
            <div className="sp-card" style={{ padding: 40, textAlign: "center" }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>Couldn't load stock data</div>
                <div style={{ fontSize: 13, color: "var(--sub)", margin: "6px 0 16px" }}>{err}</div>
                <button className="sp-btn" onClick={() => reload(true)}>{Icon.refresh} Try again</button>
            </div>
        );

        if (view === "discover") return (
            <div className="sp-fade">
                <div className="sp-tiles" style={{ marginBottom: 26 }}>
                    {[
                        ["Universe", pulse ? pulse.n.toLocaleString("en-IN") : null, "companies screened"],
                        ["Stage 2", pulse ? pulse.stage2.toLocaleString("en-IN") : null, "stocks in an uptrend"],
                        ["Debt-free", pulse ? pulse.debtFree.toLocaleString("en-IN") : null, "companies with no borrowings"],
                        ["Median P/E", pulse?.pe != null ? pulse.pe.toFixed(1) : (pulse ? "—" : null), `₹5,000 Cr+ · prices ${pulse ? fmtDate(pulse.asOf) : ""}`],
                    ].map(([k, v, s]) => (
                        <div key={k} className="sp-tile">
                            <div className="sp-tile-k">{k}</div>
                            {v == null ? <div className="sp-skel" style={{ height: 24, width: "55%", marginTop: 8 }} /> : <div className="sp-tile-v">{v}</div>}
                            <div className="sp-tile-s">{s}</div>
                        </div>
                    ))}
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {CATEGORIES.map(c => (
                            <button key={c.id} className="sp-chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
                                {c.hue != null && <span style={{ width: 7, height: 7, borderRadius: 4, background: catColor(tk, c.id) }} />}
                                {c.label}
                            </button>
                        ))}
                    </div>
                    <span style={{ font: `500 11.5px ${tk.mono}`, color: "var(--mut)" }}>Counts are live across the full universe</span>
                </div>

                <div className="sp-grid">
                    {gallery.filter(g => cat === "all" || g.s.cat === cat).map(({ s, count, top }) => (
                        <div key={s.id} className="sp-card sp-scan" role="button" tabIndex={0} onClick={() => openScanner(s)} onKeyDown={e => e.key === "Enter" && openScanner(s)}>
                            <div style={{ position: "absolute", inset: "0 0 auto 0", height: 3, background: catColor(tk, s.cat, .85) }} />
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                                <span className="sp-tag" style={{ color: catColor(tk, s.cat), background: catColor(tk, s.cat, tk.dark ? .14 : .09) }}>{CAT[s.cat].label}</span>
                                <div style={{ textAlign: "right" }}>
                                    {loading && !rows.length ? <div className="sp-skel" style={{ width: 44, height: 24 }} /> : <div className="sp-count" style={{ color: count ? "var(--tx)" : "var(--mut)" }}>{count}</div>}
                                    <div style={{ font: `500 10px ${tk.mono}`, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--mut)", marginTop: 3 }}>matches</div>
                                </div>
                            </div>
                            <div className="sp-scan-name">{s.name}</div>
                            <p className="sp-scan-thesis">{s.thesis}</p>
                            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 14 }}>
                                {s.filters.slice(0, 4).map(f => <span key={f.id} className="sp-tag" style={{ fontFamily: tk.mono, fontSize: 10.5 }}>{describeFilter(f)}</span>)}
                                {s.filters.length > 4 && <span className="sp-tag" style={{ fontSize: 10.5 }}>+{s.filters.length - 4}</span>}
                            </div>
                            <div style={{ borderTop: "1px solid var(--line)", paddingTop: 11, display: "flex", alignItems: "center", gap: 8, minHeight: 32, overflow: "hidden" }}>
                                <span style={{ font: `500 10px ${tk.mono}`, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--mut)" }}>Top</span>
                                {top.length ? top.slice(0, 2).map(r => (
                                    <span key={r.ticker} style={{ font: `600 11.5px ${tk.mono}`, color: "var(--tx)", padding: "3px 7px", borderRadius: 6, border: "1px solid var(--bd)", whiteSpace: "nowrap", flexShrink: 0 }}>{r.ticker}</span>
                                )) : <span style={{ fontSize: 12, color: "var(--mut)" }}>{loading ? "Loading…" : "No matches today"}</span>}
                                <span style={{ marginLeft: "auto", color: "var(--ac)", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap", flexShrink: 0, paddingLeft: 4 }}>Open →</span>
                            </div>
                        </div>
                    ))}
                    <div className="sp-card sp-scan" role="button" tabIndex={0} onClick={() => newScreen()} onKeyDown={e => e.key === "Enter" && newScreen()}
                        style={{ borderStyle: "dashed", boxShadow: "none", background: "transparent", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
                        <div style={{ width: 44, height: 44, borderRadius: 14, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--acFill)", color: "var(--ac)", marginBottom: 12 }}>{Icon.plus}</div>
                        <div style={{ fontWeight: 600, fontSize: 15 }}>Build your own</div>
                        <p className="sp-scan-thesis" style={{ flex: "none", maxWidth: 260, margin: "6px auto 0" }}>Combine any of 120+ metrics, compare metrics with each other, or write a query.</p>
                    </div>
                </div>
            </div>
        );

        if (view === "mine") return (
            <div className="sp-fade">
                <div style={{ font: `500 12px ${tk.mono}`, color: "var(--mut)", marginBottom: 14 }}>
                    {syncing ? "Syncing your screens…" : uid ? "Saved to your account — available on every device" : "Saved on this device · log in to sync across devices"}
                </div>
                {mine.length === 0 ? (
                    <div className="sp-card" style={{ padding: "48px 24px", textAlign: "center" }}>
                        <div style={{ fontSize: 16, fontWeight: 600 }}>No saved screens yet</div>
                        <p className="sp-lede" style={{ margin: "8px auto 18px", maxWidth: 420 }}>Open any scanner in Discover and choose “Save as my screen”, or start from scratch.</p>
                        <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                            <button className="sp-btn" onClick={() => setView("discover")}>Browse scanners</button>
                            <button className="sp-btn pri" onClick={() => newScreen()}>{Icon.plus} New screen</button>
                        </div>
                    </div>
                ) : (
                    <div className="sp-grid">
                        {mine.map(s => {
                            const count = runFilters(rows, s.filters || []).length;
                            return (
                                <div key={s.id} className="sp-card sp-scan" role="button" tabIndex={0} onClick={() => openMine(s)} onKeyDown={e => e.key === "Enter" && openMine(s)} style={{ minHeight: 170 }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                                        <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: "-.015em" }}>{s.name}</div>
                                        <div style={{ textAlign: "right" }}><div className="sp-count" style={{ fontSize: 22 }}>{count}</div>
                                            <div style={{ font: `500 10px ${tk.mono}`, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--mut)" }}>matches</div></div>
                                    </div>
                                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap", margin: "14px 0", flex: 1, alignContent: "flex-start" }}>
                                        {(s.filters || []).filter(isActive).slice(0, 5).map(f => <span key={f.id || f.col} className="sp-tag" style={{ fontFamily: tk.mono, fontSize: 10.5 }}>{describeFilter(f)}</span>)}
                                        {(s.filters || []).filter(isActive).length === 0 && <span style={{ fontSize: 12, color: "var(--mut)" }}>No filters yet</span>}
                                    </div>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                                        <span style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)" }}>{(s.filters || []).length} filter{(s.filters || []).length === 1 ? "" : "s"}</span>
                                        <button className="sp-btn ghost sm danger" onClick={e => { e.stopPropagation(); if (window.confirm(`Delete “${s.name}”?`)) deleteMine(s.id); }}>{Icon.trash} Delete</button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        );

        /* ─────────────────────────────── RUN ─────────────────────────────── */
        if (!run) return null;
        const sourceLabel = run.kind === "scanner" ? `${CAT[run.scanner?.cat]?.label || "Curated"} scanner` : run.kind === "mine" ? (syncing ? "Syncing…" : "My screen · autosaved") : run.kind === "techno" ? "TechnoFunda" : "Unsaved draft";
        const activeCount = filters.filter(isActive).length;
        return (
            <div className="sp-fade">
                {run.kind === "techno" && (
                    <div className="sp-card" style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12, marginBottom: 14, boxShadow: "none", flexWrap: "wrap" }}>
                        <span className="sp-tag" style={{ color: "var(--ac)", background: "var(--acFill)" }}>TechnoFunda</span>
                        <span style={{ fontSize: 13, color: "var(--sub)" }}>Showing fundamentals for <b style={{ color: "var(--tx)" }}>{tickerFilter?.size || 0}</b> stocks from <b style={{ color: "var(--tx)" }}>{technoFundaLabel || "a technical scan"}</b>. Add filters to narrow them down.</span>
                        <span style={{ flex: 1 }} />
                        {onBack && <button className="sp-btn sm" onClick={onBack}>{Icon.back} Back to scan</button>}
                        {onClearTickerFilter && <button className="sp-btn ghost sm" onClick={onClearTickerFilter}>Clear</button>}
                    </div>
                )}

                {/* Title bar */}
                <div style={{ display: "flex", alignItems: narrow ? "flex-start" : "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                    {run.kind !== "techno" && <button className="sp-btn ghost" onClick={() => setView(run.kind === "mine" ? "mine" : "discover")} aria-label="Back">{Icon.back}</button>}
                    <div style={{ minWidth: 0, flex: narrow ? "1 1 calc(100% - 60px)" : 1 }}>
                        {naming ? (
                            <form onSubmit={e => { e.preventDefault(); saveAsMine(nameDraft); }} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                <input className="sp-input" autoFocus value={nameDraft} onChange={e => setNameDraft(e.target.value)} placeholder="Name this screen"
                                    style={{ fontFamily: tk.sans, fontSize: 15, fontWeight: 600, width: narrow ? "100%" : 320, height: 38 }} />
                                <button className="sp-btn pri" type="submit" disabled={!nameDraft.trim()}>{Icon.save} Save</button>
                                <button className="sp-btn ghost" type="button" onClick={() => setNaming(false)}>Cancel</button>
                            </form>
                        ) : run.kind === "mine" ? (
                            <input value={run.name} onChange={e => updateRun({ name: e.target.value })} aria-label="Screen name"
                                style={{ border: 0, outline: 0, background: "transparent", color: "var(--tx)", font: `600 22px ${tk.sans}`, letterSpacing: "-.025em", width: "100%", padding: 0 }} />
                        ) : (
                            <div style={{ font: `600 22px ${tk.sans}`, letterSpacing: "-.025em" }}>{run.name}{run.dirty && run.kind === "scanner" && <span style={{ fontSize: 13, color: "var(--amber)", fontWeight: 500, marginLeft: 10 }}>edited</span>}</div>
                        )}
                        {!naming && <div style={{ font: `500 11.5px ${tk.mono}`, color: "var(--mut)", marginTop: 4, lineHeight: 1.5 }}>{sourceLabel}{run.kind === "scanner" && run.scanner ? <span className="sp-thesis"> · {run.scanner.thesis}</span> : null}</div>}
                    </div>
                    {!naming && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", width: narrow ? "100%" : "auto" }}>
                        {run.kind !== "mine" && <button className="sp-btn pri" onClick={() => { setNameDraft(run.kind === "draft" ? "" : run.name); setNaming(true); }}>{Icon.save} Save as my screen</button>}
                        {run.kind === "mine" && <button className="sp-btn" onClick={duplicate}>{Icon.copy} Duplicate</button>}
                        <button className="sp-btn" onClick={exportCsv} disabled={!results.length}>{Icon.download} CSV</button>
                        {run.kind === "mine" && <button className="sp-btn danger" onClick={() => { if (window.confirm(`Delete “${run.name}”?`)) deleteMine(run.id); }}>{Icon.trash}</button>}
                    </div>}
                </div>

                {/* Builder */}
                <div className="sp-card" style={{ marginBottom: 16, overflow: "visible" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "14px 18px", borderBottom: "1px solid var(--bd)", flexWrap: "wrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <span style={{ fontWeight: 600, fontSize: 14 }}>Filters</span>
                            <span className="sp-tag" style={{ fontFamily: tk.mono }}>{activeCount} active</span>
                        </div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <div className="sp-seg">
                                <button aria-pressed={mode === "visual"} onClick={() => setMode("visual")}><span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>{Icon.sliders} Visual</span></button>
                                <button aria-pressed={mode === "query"} onClick={() => { setQueryText(filtersToQuery(filters)); setQueryErr(""); setMode("query"); }}><span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>{Icon.code} Query</span></button>
                            </div>
                            {filters.length > 0 && mode === "visual" && <button className="sp-btn ghost sm" onClick={() => updateRun({ filters: [] })}>Clear all</button>}
                        </div>
                    </div>

                    {mode === "visual" ? (
                        <div style={{ padding: "8px 6px 12px" }}>
                            {filters.length === 0 && <div style={{ padding: "18px 14px", fontSize: 13, color: "var(--sub)" }}>No filters — showing the whole universe. Add one to start narrowing.</div>}
                            {filters.map(f => (
                                <FilterRow key={f.id} f={f} tk={tk} narrow={narrow} universe={universe} stats={stats} textOptions={textOptions}
                                    onChange={p => setFilter(f.id, p)} onRemove={() => removeFilter(f.id)} />
                            ))}
                            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", padding: "8px 12px 0" }}>
                                <button className="sp-btn sm" onClick={() => addFilter("roe")}>{Icon.plus} Add filter</button>
                                <span style={{ fontSize: 11.5, color: "var(--mut)", margin: "0 4px" }}>Quick add</span>
                                {["pe", "sales_cagr_3y", "debt_eq", "promoter_pct", "rs_rating", "trend", "red_flags"].filter(c => !filterCols.has(c)).slice(0, 5).map(c => (
                                    <button key={c} className="sp-opt" onClick={() => addFilter(c)}>+ {METRIC[c].label}</button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div style={{ padding: 16 }}>
                            <textarea className="sp-q" value={queryText} onChange={e => setQueryText(e.target.value)} spellCheck={false}
                                onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) applyQuery(); }}
                                placeholder={"roce > 20 AND sales_cagr_3y > 15\nAND pe < 0.8 * industry_pe_median\nAND trend in (stage2) AND red_flags hasnot (high_debt, beneish_risk)"} />
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
                                <div style={{ fontSize: 12, color: queryErr ? "var(--neg)" : "var(--mut)", lineHeight: 1.5 }}>
                                    {queryErr || <>Join with <b>AND</b>. Operators <span className="sp-mono">&gt; &lt; &gt;= &lt;= = != between · in (…) · is true · has / hasnot (…)</span>. Use metric names or keys; compare metrics with <span className="sp-mono">0.8 * industry_pe_median</span>. Ctrl/⌘ + Enter to run.</>}
                                </div>
                                <button className="sp-btn pri" onClick={applyQuery}>Run query</button>
                            </div>
                        </div>
                    )}

                    {/* Universe */}
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "12px 18px", borderTop: "1px solid var(--bd)", background: tk.dark ? "rgba(255,255,255,.015)" : "rgba(18,22,31,.015)", borderRadius: "0 0 18px 18px" }}>
                        <span style={{ font: `600 10.5px ${tk.mono}`, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--mut)", marginRight: 4 }}>Universe</span>
                        <div className="sp-seg">
                            <button aria-pressed={uni.set === "all"} onClick={() => setUni({ ...uni, set: "all" })}>All NSE</button>
                            <button aria-pressed={uni.set === "n500"} onClick={() => setUni({ ...uni, set: "n500" })} disabled={!n500?.size}>Nifty 500</button>
                        </div>
                        <select className="sp-select" value={uni.cap} onChange={e => setUni({ ...uni, cap: e.target.value })} aria-label="Market cap">
                            {CAP_BUCKETS.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                        </select>
                        <select className="sp-select" value="" onChange={e => e.target.value && setUni({ ...uni, sectors: [...uni.sectors, e.target.value] })} aria-label="Sector" style={{ maxWidth: 200 }}>
                            <option value="">{uni.sectors.length ? "Add sector…" : "All sectors"}</option>
                            {sectors.filter(s => !uni.sectors.includes(s)).map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                        {uni.sectors.map(s => <button key={s} className="sp-opt" aria-pressed="true" onClick={() => setUni({ ...uni, sectors: uni.sectors.filter(x => x !== s) })}>{s} ×</button>)}
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12.5, color: "var(--sub)", cursor: "pointer", marginLeft: 4 }}>
                            <input type="checkbox" checked={uni.exFin} onChange={e => setUni({ ...uni, exFin: e.target.checked })} style={{ accentColor: tk.accent }} />
                            Exclude banks & NBFCs
                        </label>
                        <span style={{ marginLeft: "auto", font: `500 11.5px ${tk.mono}`, color: "var(--mut)" }}>{universe.length.toLocaleString("en-IN")} in universe</span>
                    </div>
                </div>

                {/* Results */}
                <div className="sp-card" style={{ overflow: "visible" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 18, padding: "16px 18px", flexWrap: "wrap" }}>
                        <div>
                            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                                <span style={{ font: `600 26px ${tk.mono}`, letterSpacing: "-.03em" }}>{loading && !rows.length ? "…" : results.length.toLocaleString("en-IN")}</span>
                                <span style={{ fontSize: 13, color: "var(--sub)" }}>{results.length === 1 ? "company" : "companies"}</span>
                            </div>
                            <div style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)", marginTop: 2 }}>
                                {universe.length ? ((results.length / universe.length) * 100).toFixed(1) : "0"}% of universe{ago != null ? ` · data ${ago < 1 ? "just now" : ago < 60 ? `${ago}m ago` : `${Math.round(ago / 60)}h ago`}` : ""}
                            </div>
                        </div>
                        {sumStats && !narrow && (
                            <div style={{ display: "flex", gap: 22, paddingLeft: 18, borderLeft: "1px solid var(--bd)", flexWrap: "wrap" }}>
                                {[["Median P/E", sumStats.pe != null ? sumStats.pe.toFixed(1) : "—"], ["Median ROCE", sumStats.roce != null ? sumStats.roce.toFixed(1) + "%" : "—"],
                                ["Median ROE", sumStats.roe != null ? sumStats.roe.toFixed(1) + "%" : "—"], ["Sales CAGR 3Y", sumStats.g != null ? sumStats.g.toFixed(1) + "%" : "—"],
                                ["Combined mcap", fmtCr(sumStats.mcap)]].map(([k, v]) => (
                                    <div key={k}><div style={{ font: `500 10px ${tk.mono}`, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--mut)" }}>{k}</div>
                                        <div style={{ font: `600 14px ${tk.mono}`, marginTop: 4 }}>{v}</div></div>
                                ))}
                            </div>
                        )}
                        <span style={{ flex: 1 }} />
                        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                            <span style={{ position: "absolute", left: 10, color: "var(--mut)", display: "inline-flex" }}>{Icon.search}</span>
                            <input className="sp-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Find in results" style={{ paddingLeft: 32, width: narrow ? 160 : 200, fontFamily: tk.sans }} />
                        </div>
                        <button className="sp-btn sm" onClick={() => reload(true)} disabled={loading} title="Reload data">{Icon.refresh}</button>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 18px 12px", flexWrap: "wrap", position: "relative" }}>
                        <div style={{ display: "flex", gap: 4, overflowX: "auto", flex: 1, minWidth: 0, scrollbarWidth: "none" }}>
                            {PRESETS.map(p => <button key={p.id} className="sp-chip" style={{ height: 28 }} aria-pressed={!customCols && run.preset === p.id} onClick={() => setPreset(p.id)}>{p.label}</button>)}
                            {customCols && <button className="sp-chip" style={{ height: 28 }} aria-pressed="true">Custom</button>}
                        </div>
                        <div style={{ position: "relative" }}>
                            <button className="sp-btn sm" onClick={() => setShowCols(v => !v)} aria-expanded={showCols}>{Icon.cols} Columns</button>
                            {showCols && <ColumnPicker cols={customCols || PRESET[run.preset]?.cols || []} setCols={setColsPersist} onClose={() => setShowCols(false)} tk={tk} />}
                        </div>
                    </div>

                    {loading && !rows.length ? (
                        <div style={{ padding: 18, display: "grid", gap: 10, borderTop: "1px solid var(--bd)" }}>
                            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="sp-skel" style={{ height: 34, opacity: 1 - i * 0.09 }} />)}
                        </div>
                    ) : results.length === 0 ? (
                        <div style={{ padding: "52px 24px", textAlign: "center", borderTop: "1px solid var(--bd)" }}>
                            <div style={{ fontSize: 15, fontWeight: 600 }}>No companies match every filter</div>
                            <p className="sp-lede" style={{ margin: "8px auto 0", maxWidth: 440 }}>Each filter shows how many companies pass it on its own — loosen the one with the smallest count first.</p>
                        </div>
                    ) : narrow ? (
                        <MobileCards rows={results} cols={cols} tk={tk} openTicker={openTicker} page={page} perPage={perPage} />
                    ) : (
                        <ResultsTable rows={results} cols={cols} filterCols={filterCols} sort={run.sort || ["market_cap_cr", false]} onSort={setSort} tk={tk} openTicker={openTicker} page={page} perPage={perPage} />
                    )}
                    {results.length > 0 && <Pager page={Math.min(page, Math.max(1, Math.ceil(results.length / perPage)))} pages={Math.max(1, Math.ceil(results.length / perPage))}
                        setPage={setPage} perPage={perPage} setPerPage={n => { setPerPage(n); setPage(1); }} total={results.length} tk={tk} />}
                </div>
                <div style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)", marginTop: 12, lineHeight: 1.6 }}>
                    Dot <span style={{ display: "inline-block", width: 5, height: 5, borderRadius: 3, background: "var(--ac)", verticalAlign: "middle" }} /> marks columns you filter on. Click a company to open its dashboard. Fundamentals from the latest filings; banks, NBFCs and insurers show blank for ratios that don't apply to lenders.
                </div>
            </div>
        );
    })();

    return (
        <div className="sp" ref={rootRef}>
            <Styles tk={tk} />
            <div className="sp-wrap">
                {header}
                {body}
            </div>
            {toast && <div className="sp-fade" style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "var(--tx)", color: "var(--bg)", padding: "10px 16px", borderRadius: 10, fontSize: 13, fontWeight: 600, zIndex: 100, boxShadow: "0 12px 30px rgba(0,0,0,.2)" }}>{toast}</div>}
        </div>
    );
}
