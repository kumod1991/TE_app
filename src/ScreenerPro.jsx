// ScreenerPro.jsx — FinEdge › Screens
// Premium fundamental screener on top of public.stock_ratios.
//
//   • Discover   — query bar with live match count, market stage split, and a ledger of curated scanners.
//   • My screens — saved custom screens (localStorage + Supabase `screener_screens`, same table
//                  and filter shape as the old ScreenerModule, so existing screens carry over).
//   • Results    — filter funnel (how many companies survive each filter), visual or query editing,
//                  and a results table that scrolls with the page: the toolbar, column headings and
//                  screen medians stay pinned on top, the pager and sideways scrollbar at the bottom.
//
// Drop-in for ScreenerModule: same props.
//   <ScreenerPro T session tickerFilter technoFundaLabel onClearTickerFilter onBack />

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useContext, useDeferredValue } from "react";
import { createPortal } from "react-dom";
import { OpenTickerContext, openTickerFromEvent } from "./StockDashboard";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/* ════════════════════════════════════════════════════════════════════════════
   1. METRIC REGISTRY
   kind: how a value is shown. dir: 1 higher is better, -1 lower is better, 0 neutral.
   ════════════════════════════════════════════════════════════════════════════ */

export const GROUPS = [
    "Scores", "Valuation", "Profitability", "Growth", "Quarterly", "Balance Sheet",
    "Cash Flow", "Efficiency", "Dividends", "Ownership", "Technical", "Forensic", "Size & Price", "Filings & Data",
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
    M("pe_5y_median", "P/E 5Y Median", "Valuation", "x1", 0, "The stock's own median P/E (fills as history builds)."),

    // Profitability
    M("roce", "ROCE", "Profitability", "pct", 1, "EBIT ÷ (equity + debt). Not shown for lenders."),
    M("roe", "ROE", "Profitability", "pct", 1, "TTM net profit ÷ equity."),
    M("roa", "ROA", "Profitability", "pct", 1, "TTM net profit ÷ total assets."),
    M("roic", "ROIC", "Profitability", "pct", 1, "After-tax EBIT ÷ (equity + debt − cash)."),
    M("avg_roa_3y", "ROA 3Y Avg", "Profitability", "pct", 1, "Average ROA over the last 3 fiscal years."),
    M("avg_roa_5y", "ROA 5Y Avg", "Profitability", "pct", 1, "Average ROA over the last 5 fiscal years."),
    M("avg_roce_3y", "ROCE 3Y Avg", "Profitability", "pct", 1, "Average ROCE over the last 3 fiscal years."),
    M("avg_roce_5y", "ROCE 5Y Avg", "Profitability", "pct", 1, "Average ROCE over the last 5 fiscal years."),
    M("avg_roe_3y", "ROE 3Y Avg", "Profitability", "pct", 1, "Average ROE over the last 3 fiscal years."),
    M("avg_roe_5y", "ROE 5Y Avg", "Profitability", "pct", 1, "Average ROE over the last 5 fiscal years."),
    M("gpm", "Gross Margin", "Profitability", "pct", 1, "Gross profit ÷ revenue."),
    M("ebitda_margin", "EBITDA Margin", "Profitability", "pct", 1, "Operating margin before depreciation."),
    M("ebit_margin", "EBIT Margin", "Profitability", "pct", 1, "EBIT ÷ revenue."),
    M("pat_margin", "Net Margin", "Profitability", "pct", 1, "Net profit ÷ revenue."),
    M("opm", "OPM", "Profitability", "pct", 1, "Operating profit margin."),
    M("opm_5y_avg", "OPM 5Y Avg", "Profitability", "pct", 1, "Average operating margin over 5 fiscal years."),
    M("opm_stability", "OPM Volatility", "Profitability", "num1", -1, "Std-dev of annual operating margin. Lower = steadier business."),
    M("effective_tax_rate", "Tax Rate", "Profitability", "pct", 0, "Tax ÷ profit before tax."),

    // Growth
    M("sales_growth", "Sales Gr. TTM", "Growth", "chg", 1, "TTM revenue vs last fiscal year."),
    M("pat_growth", "Profit Gr. TTM", "Growth", "chg", 1, "TTM net profit vs last fiscal year."),
    M("eps_growth", "EPS Gr. TTM", "Growth", "chg", 1, "TTM EPS vs last fiscal year."),
    M("ebitda_growth", "EBITDA Gr. TTM", "Growth", "chg", 1, "TTM EBITDA vs last fiscal year."),
    M("ebit_growth", "EBIT Gr. TTM", "Growth", "chg", 1, "TTM EBIT vs last fiscal year."),
    M("sales_cagr_3y", "Sales CAGR 3Y", "Growth", "chg", 1, "Annualised revenue growth, fiscal year to fiscal year."),
    M("sales_cagr_5y", "Sales CAGR 5Y", "Growth", "chg", 1, "Annualised 5-year revenue growth (needs 6 annual reports)."),
    M("profit_cagr_3y", "Profit CAGR 3Y", "Growth", "chg", 1, "Annualised net-profit growth."),
    M("profit_cagr_5y", "Profit CAGR 5Y", "Growth", "chg", 1, "Annualised 5-year net-profit growth."),
    M("eps_cagr_3y", "EPS CAGR 3Y", "Growth", "chg", 1, "Annualised EPS growth."),
    M("eps_cagr_5y", "EPS CAGR 5Y", "Growth", "chg", 1, "Annualised 5-year EPS growth."),
    M("ebitda_cagr_3y", "EBITDA CAGR 3Y", "Growth", "chg", 1, "Annualised EBITDA growth."),
    M("bvps_cagr_3y", "Book Value CAGR 3Y", "Growth", "chg", 1, "Annualised book value per share growth."),
    M("ocf_cagr_3y", "OCF CAGR 3Y", "Growth", "chg", 1, "Annualised operating cash flow growth."),
    M("sales_growth_3y", "Sales Growth 3Y", "Growth", "chg", 1, "Revenue growth over 3 years. For the yearly rate, use Sales CAGR."),
    M("sales_growth_5y", "Sales Growth 5Y", "Growth", "chg", 1, "Revenue growth over 5 years. For the yearly rate, use Sales CAGR."),
    M("avg_sales_growth_3y", "Avg Sales Growth 3Y", "Growth", "chg", 1, "Average of the yearly revenue growth rates over 3 years."),
    M("avg_sales_growth_5y", "Avg Sales Growth 5Y", "Growth", "chg", 1, "Average of the yearly revenue growth rates over 5 years."),
    M("pat_growth_3y", "Profit Growth 3Y", "Growth", "chg", 1, "Net profit growth over 3 years. For the yearly rate, use Profit CAGR."),
    M("pat_growth_5y", "Profit Growth 5Y", "Growth", "chg", 1, "Net profit growth over 5 years. For the yearly rate, use Profit CAGR."),
    M("avg_pat_growth_3y", "Avg Profit Growth 3Y", "Growth", "chg", 1, "Average of the yearly net profit growth rates over 3 years."),
    M("avg_pat_growth_5y", "Avg Profit Growth 5Y", "Growth", "chg", 1, "Average of the yearly net profit growth rates over 5 years."),
    M("ebitda_growth_3y", "EBITDA Growth 3Y", "Growth", "chg", 1, "EBITDA growth over 3 years. For the yearly rate, use EBITDA CAGR."),
    M("ebitda_growth_5y", "EBITDA Growth 5Y", "Growth", "chg", 1, "EBITDA growth over 5 years."),
    M("avg_ebitda_growth_3y", "Avg EBITDA Growth 3Y", "Growth", "chg", 1, "Average of the yearly EBITDA growth rates over 3 years."),
    M("avg_ebitda_growth_5y", "Avg EBITDA Growth 5Y", "Growth", "chg", 1, "Average of the yearly EBITDA growth rates over 5 years."),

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
    M("lt_debt_eq", "LT Debt/Equity", "Balance Sheet", "x2", -1, "Long-term debt ÷ equity."),
    M("st_debt_eq", "ST Debt/Equity", "Balance Sheet", "x2", -1, "Short-term debt ÷ equity."),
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
    M("net_block", "Net Block", "Balance Sheet", "cr", 0, "Fixed assets after depreciation, ₹ crore."),
    M("net_block_1y", "Net Block 1Y", "Balance Sheet", "num2", 0, "Fixed assets after depreciation, 1-year figure."),
    M("net_block_3y", "Net Block 3Y", "Balance Sheet", "num2", 0, "Fixed assets after depreciation, 3-year figure."),
    M("net_block_5y", "Net Block 5Y", "Balance Sheet", "num2", 0, "Fixed assets after depreciation, 5-year figure."),

    // Cash flow
    M("cfo_pat", "CFO/PAT", "Cash Flow", "x2", 1, "Operating cash flow ÷ net profit, latest year."),
    M("cfo_pat_3y", "CFO/PAT 3Y", "Cash Flow", "x2", 1, "Cumulative 3-year operating cash flow ÷ net profit. Above 0.8 is healthy."),
    M("cfo_pat_5y", "CFO/PAT 5Y", "Cash Flow", "x2", 1, "Cumulative 5-year cash conversion."),
    M("cfo_ebitda", "CFO/EBITDA", "Cash Flow", "x2", 1, "Operating cash flow ÷ EBITDA."),
    M("fcf", "Free Cash Flow", "Cash Flow", "cr", 1, "Latest fiscal year, ₹ crore."),
    M("fcf_per_share", "FCF/Share", "Cash Flow", "price", 1, "Free cash flow per share (₹)."),
    M("ocf", "Operating Cash Flow", "Cash Flow", "cr", 1, "Latest fiscal year, ₹ crore."),
    M("capex", "Capex", "Cash Flow", "cr", 0, "Latest fiscal year, ₹ crore."),
    M("fcf_margin", "FCF Margin", "Cash Flow", "pct", 1, "Free cash flow ÷ revenue."),
    M("capex_to_sales", "Capex/Sales", "Cash Flow", "pct", 0, "Reinvestment intensity."),
    M("fcf_positive_years_5y", "FCF+ Years (5)", "Cash Flow", "int", 1, "Years with positive free cash flow out of the last 5."),
    M("accruals_ratio", "Accruals Ratio", "Cash Flow", "pct", -1, "(Profit − operating cash flow) ÷ assets. High = earnings not backed by cash."),

    // Efficiency
    M("asset_turnover", "Asset Turnover", "Efficiency", "x2", 1, "Revenue ÷ total assets."),
    M("fixed_asset_turnover", "Fixed Asset T/O", "Efficiency", "x2", 1, "Revenue ÷ net block."),
    M("inv_turnover", "Inventory Turnover", "Efficiency", "x2", 1, "How many times stock is sold and replaced in a year."),
    M("rec_sales", "Receivables/Sales", "Efficiency", "num2", -1, "Receivables ÷ revenue. Rising means customers are paying later."),
    M("inv_sales", "Inventory/Sales", "Efficiency", "num2", -1, "Inventory ÷ revenue."),
    M("depr_sales", "Depreciation/Sales", "Efficiency", "num2", 0, "Depreciation ÷ revenue. High in asset-heavy businesses."),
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
    M("sales_per_share", "Sales/Share", "Size & Price", "price", 1, "Revenue per share (₹)."),
    M("face_value", "Face Value", "Size & Price", "price", 0, "₹ per share."),
    M("sector", "Sector", "Size & Price", "text", 0, "Company sector."),
    M("industry", "Industry", "Size & Price", "text", 0, "Company industry."),

    // Filings & data: which numbers a row is built from
    M("latest_quarter", "Latest Quarter", "Filings & Data", "text", 0, "Last quarter with results. Use it to find who has reported.", { date: true }),
    M("latest_fy", "Latest Fiscal Year", "Filings & Data", "text", 0, "Last fiscal year with an annual report.", { date: true }),
    M("shareholding_period", "Shareholding Period", "Filings & Data", "text", 0, "Quarter of the latest shareholding filing."),
    M("price_date", "Price Date", "Filings & Data", "text", 0, "Date of the price used. An old date can mean trading is suspended.", { date: true }),
    M("years_of_history", "Years of History", "Filings & Data", "int", 1, "Annual reports available. 5-year figures need 6."),
    M("statement_basis", "Statement Basis", "Filings & Data", "text", 0, "Consolidated or standalone accounts.", { tidy: true }),
    M("ttm_basis", "TTM Basis", "Filings & Data", "text", 0, "How the trailing 12-month figures were built.", { tidy: true }),
    M("is_financial", "Financial Company", "Filings & Data", "bool", 0, "Bank, NBFC or insurer."),
    M("mcap_status", "Market Cap Check", "Filings & Data", "text", 0, "Result of the market-cap data check.", { tidy: true }),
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// How a text value reads on screen. The raw value is what filters and saved screens keep.
function textLabel(m, raw) {
    const t = raw == null ? "" : String(raw);
    if (m.date) { const d = /^(\d{4})-(\d\d)-(\d\d)/.exec(t); return d ? `${+d[3]} ${MONTHS[d[2] - 1]} ${d[1]}` : t; }
    if (m.tidy && t) { const w = t.replace(/_/g, " "); return w.charAt(0).toUpperCase() + w.slice(1); }
    return t;
}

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
    if (m.kind === "text") return textLabel(m, raw);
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
        case "price": return (v < 0 ? "-₹" : "₹") + inr(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2);
        case "count": return inr(v, 0);
        default: return String(v);
    }
}

// Short form for chips ("ROCE > 20%").
function fmtThreshold(m, v) {
    if (v === "" || v == null) return "…";
    if (!m) return String(v);
    if (m.kind === "text") return textLabel(m, v);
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

// Typed queries needn't match the stored capitals.
const isOneOf = (vals, raw) => vals.includes(raw) || vals.some(v => String(v).toLowerCase() === String(raw).toLowerCase());

function testFilter(row, f) {
    const raw = row[f.col];
    switch (f.op) {
        case "in": return raw != null && isOneOf(f.vals, raw);
        case "notin": return raw == null || !isOneOf(f.vals, raw);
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
        npm: "pat_margin", promoter: "promoter_pct", fii: "fii_pct", dii: "dii_pct",
        rs: "rs_rating", stage: "trend", score: "overall_score", fscore: "piotroski_f", piotroski: "piotroski_f",
        fixedassets: "net_block", netfixedassets: "net_block", inventoryturnover: "inv_turnover", interestcoverage: "icr",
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
   7. DATA LAYER  (memory + IndexedDB cache, stale-while-revalidate)
   ════════════════════════════════════════════════════════════════════════════ */

const DB_NAME = "te_screenerpro", DB_STORE = "kv", DB_KEY = "ratios_v3";
const PAGE_GUESS_KEY = "te_screenerpro_total"; // last known row count, so every page can be requested at once
const FRESH_MS = 30 * 60 * 1000;
const STALE_OK_MS = 72 * 60 * 60 * 1000; // shown instantly while fresh data loads behind it
const STALE_ROW_DAYS = 30; // rows not refreshed for a month are leftovers (old BSE codes, merged companies)

let _cache = { rows: null, loadedAt: 0 };
let _inflight = null;
let _diskRead = null;
let _n500 = null;

// net_block_1y/3y/5y can hold either the past amount (₹ crore) or the growth since then (%).
// Past amounts are never negative and sit near today's figure; growth rates do neither.
function settleNetBlock(rows) {
    for (const y of [1, 3, 5]) {
        const key = `net_block_${y}y`, m = METRIC[key];
        let n = 0, near = 0, neg = 0;
        for (const r of rows) {
            const now = num(r.net_block), then = num(r[key]);
            if (then == null || !(now > 0)) continue;
            n++;
            if (then < 0) neg++; else if (then / now > 0.1 && then / now < 3) near++;
        }
        if (n < 30) continue;
        if (neg / n < 0.02 && near / n > 0.65) Object.assign(m, { label: `Net Block ${y}Y Ago`, kind: "cr", desc: `Fixed assets after depreciation ${y} ${y === 1 ? "year" : "years"} ago, ₹ crore.` });
        else Object.assign(m, { label: `Net Block Growth ${y}Y`, kind: "chg", dir: 1, desc: `Growth in fixed assets over ${y} ${y === 1 ? "year" : "years"}.` });
    }
}

// How many companies have a value for each metric, so the pickers can say when a column is still empty.
let _filled = { rows: null, n: {} };
function filledCount(key) {
    if (!_cache.rows) return null;
    if (_filled.rows !== _cache.rows) _filled = { rows: _cache.rows, n: {} };
    if (_filled.n[key] == null) _filled.n[key] = _cache.rows.reduce((n, r) => n + (r[key] != null && r[key] !== "" ? 1 : 0), 0);
    return _filled.n[key];
}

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
    const out = [...byName.values()];
    settleNetBlock(out);
    return out;
}

// IndexedDB rather than localStorage: the table is several MB, which overflows the localStorage quota
// and blocks the main thread while it parses.
function openDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === "undefined") { reject(new Error("no indexedDB")); return; }
        const rq = indexedDB.open(DB_NAME, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore(DB_STORE);
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
        rq.onblocked = () => reject(new Error("blocked"));
    });
}
async function writeDisk(value) {
    try {
        const db = await openDb();
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(value, DB_KEY);
        tx.oncomplete = tx.onabort = () => db.close();
    } catch { /* private mode or quota — memory cache still works */ }
}
function readDisk() {
    if (!_diskRead) _diskRead = (async () => {
        try {
            localStorage.removeItem("te_screenerpro_v1"); // cache used by earlier versions
            const db = await openDb();
            const s = await new Promise((resolve, reject) => {
                const rq = db.transaction(DB_STORE).objectStore(DB_STORE).get(DB_KEY);
                rq.onsuccess = () => resolve(rq.result);
                rq.onerror = () => reject(rq.error);
            });
            db.close();
            if (!s?.rows?.length || Date.now() - s.loadedAt > STALE_OK_MS) return null;
            if (!_cache.rows) { settleNetBlock(s.rows); _cache = { rows: s.rows, loadedAt: s.loadedAt }; }
            return s;
        } catch { return null; }
    })();
    return _diskRead;
}

async function fetchAllRatios() {
    const PAGE = 1000;
    const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
    const get = async select => {
        // The ticker tiebreak keeps paging stable; without it equal market caps can repeat or drop rows.
        const base = `${SUPABASE_URL}/rest/v1/stock_ratios?select=${select}&order=market_cap_cr.desc.nullslast,ticker.asc&limit=${PAGE}`;
        const page = async (offset, count) => {
            const url = `${base}&offset=${offset}`;
            const opt = { headers: count ? { ...headers, Prefer: "count=exact" } : headers };
            let r = await fetch(url, opt).catch(() => null);
            if (!r || r.status >= 500 || r.status === 429) {
                await new Promise(ok => setTimeout(ok, 600));
                r = await fetch(url, opt);
            }
            // A failed page must fail the load: caching a partial market would silently hide companies.
            if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
            return { rows: await r.json(), total: count ? parseInt(r.headers.get("content-range")?.split("/")[1] || "0", 10) : 0 };
        };
        let guess = 0;
        try { guess = Number(localStorage.getItem(PAGE_GUESS_KEY)) || 0; } catch { /* no storage */ }
        const ahead = [];
        for (let o = PAGE; o < guess; o += PAGE) ahead.push(o);
        const [first, ...rest] = await Promise.all([page(0, true), ...ahead.map(o => page(o, false))]);
        const missing = [];
        for (let o = PAGE * (ahead.length + 1); o < first.total; o += PAGE) missing.push(o);
        const more = await Promise.all(missing.map(o => page(o, false)));
        try { localStorage.setItem(PAGE_GUESS_KEY, String(first.total)); } catch { /* no storage */ }
        return [first, ...rest, ...more].flatMap(p => p.rows).filter(Boolean);
    };
    let raw;
    try { raw = await get(FETCH_FIELDS.join(",")); }
    catch (e) {
        // A column this file expects isn't in the table yet (migration not run) — fall back to everything.
        if (e.status === 400) raw = await get("*"); else throw e;
    }
    const rows = prepareRows(raw);
    _cache = { rows, loadedAt: Date.now() };
    writeDisk(_cache);
    return rows;
}

const isFresh = () => !!_cache.rows && Date.now() - _cache.loadedAt < FRESH_MS;

export async function loadRatios(force = false) {
    if (!force) {
        if (!_cache.rows) await readDisk();
        if (isFresh()) return _cache.rows;
    }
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

export function makeTokens(T) {
    const dark = isDarkBg(T?.bg);
    return {
        dark,
        bg: T?.bg || (dark ? "#060d1a" : "#f2f2f0"),
        card: T?.card || (dark ? "#0f1a2b" : "#ffffff"),
        border: T?.border || (dark ? "#1e293b" : "#e3e1da"),
        borderStrong: T?.borderStrong || (dark ? "#2d3f55" : "#c7c3b6"),
        text: T?.text || (dark ? "#e2eaf4" : "#12161f"),
        sub: dark ? "#a3b4c9" : (T?.subtext || "#5c6270"), // the app's dark subtext is too faint for small text
        muted: T?.muted || (dark ? "#7d93ab" : "#6b6d66"),
        accent: T?.accent || (dark ? "#60a5fa" : "#1e3a63"),
        accentInk: dark ? "#06101f" : "#ffffff",
        pos: T?.posText || T?.pos || (dark ? "#34d399" : "#0d7a5f"),
        neg: T?.negText || T?.neg || (dark ? "#fb7185" : "#b0273e"),
        amber: T?.amber || (dark ? "#f0a23b" : "#b4650a"),
        mono: "'IBM Plex Mono', ui-monospace, monospace",
        sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    };
}

const hueFor = cat => CAT[cat]?.hue ?? 210;
const catColor = (tk, cat, a = 1) => `hsla(${hueFor(cat)}, ${tk.dark ? 62 : 52}%, ${tk.dark ? 64 : 38}%, ${a})`;

export const buildCss = tk => {
    const d = tk.dark;
    return `
.sp{--bg:${tk.bg};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};
  --ac:${tk.accent};--acInk:${tk.accentInk};--pos:${tk.pos};--neg:${tk.neg};--amber:${tk.amber};
  --acFill:${d ? "rgba(96,165,250,.13)" : "rgba(30,58,99,.07)"};--hover:${d ? "rgba(255,255,255,.04)" : "rgba(18,22,31,.035)"};
  --line:${d ? "rgba(255,255,255,.065)" : "rgba(18,22,31,.075)"};--field:${d ? "#0b1423" : "#ffffff"};--head:${d ? "#0d1726" : "#fbfbf9"};
  --rowHover:${d ? "#14223a" : "#f6f6f2"};--on:${d ? "#11203a" : "#f5f7fa"};--onHover:${d ? "#182a49" : "#edf1f6"};
  --pop:0 1px 2px rgba(0,0,0,${d ? .4 : .06}),0 20px 48px rgba(0,0,0,${d ? .5 : .14});
  position:relative;font-family:${tk.sans};font-size:13px;color:var(--tx);background:var(--bg);flex:1;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;width:100%;
  -webkit-font-smoothing:antialiased;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--bd2) transparent}
.sp::-webkit-scrollbar{width:11px}
.sp::-webkit-scrollbar-thumb{background:var(--bd2);border:3px solid var(--bg);border-radius:8px}
.sp *{box-sizing:border-box}
.sp button,.sp input,.sp select,.sp textarea{font-family:inherit}
.sp-wrap{max-width:1720px;margin:0 auto;padding:18px 28px 40px}
.sp-wrap.mid{max-width:1320px}
.sp :focus-visible{outline:2px solid var(--ac);outline-offset:2px}
.sp-num{font-variant-numeric:tabular-nums}
.sp-quiet{color:var(--mut)}

/* page bar */
.sp-bar{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid var(--bd);margin-bottom:22px}
.sp-tabs{display:flex;gap:24px;min-width:0;overflow-x:auto;scrollbar-width:none}
.sp-tabs::-webkit-scrollbar{display:none}
.sp-tab{flex:none;border:0;background:none;padding:11px 0 12px;font-size:13.5px;font-weight:500;color:var(--sub);cursor:pointer;white-space:nowrap;box-shadow:inset 0 -2px 0 transparent;max-width:260px;overflow:hidden;text-overflow:ellipsis}
.sp-tab:hover{color:var(--tx)}
.sp-tab[aria-selected=true],.sp-tab[aria-pressed=true]{color:var(--tx);font-weight:600;box-shadow:inset 0 -2px 0 var(--ac)}
.sp-tab:focus-visible{outline-offset:-2px}
.sp-tab i{font-style:normal;color:var(--mut);font-weight:500;margin-left:5px}

/* controls */
.sp-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--bd);background:var(--card);color:var(--tx);font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap;transition:border-color .12s,background-color .12s}
.sp-btn:hover{border-color:var(--bd2);background:var(--rowHover)}
.sp-btn:disabled{opacity:.45;cursor:default}
.sp-btn.pri{background:var(--ac);border-color:var(--ac);color:var(--acInk);font-weight:600}
.sp-btn.pri:hover{background:color-mix(in srgb,var(--ac) 88%,var(--tx));border-color:transparent}
.sp-btn.ghost{background:transparent;border-color:transparent;color:var(--sub)}
.sp-btn.ghost:hover{background:var(--hover);color:var(--tx)}
.sp-btn.sm{height:32px;padding:0 10px;font-size:12.5px}
.sp-btn.sq{width:32px;padding:0}
.sp-btn.danger:hover{color:var(--neg);border-color:var(--neg)}
.sp-btn[aria-pressed=true],.sp-btn[aria-expanded=true]{background:var(--acFill);color:var(--ac)}
.sp-link{border:0;background:none;padding:0;color:var(--ac);font-size:inherit;font-weight:600;cursor:pointer}
.sp-link:hover{text-decoration:underline;text-underline-offset:3px}
.sp-seg{display:inline-flex;padding:2px;border-radius:8px;background:var(--hover);border:1px solid var(--bd)}
.sp-seg button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:6px;border:0;background:transparent;color:var(--sub);font-size:12.5px;font-weight:500;cursor:pointer;white-space:nowrap}
.sp-seg button[aria-pressed=true]{background:var(--card);color:var(--tx);font-weight:600;box-shadow:0 0 0 1px var(--bd)}
.sp-seg button:disabled{opacity:.45;cursor:default}
.sp-input{height:34px;border-radius:8px;border:1px solid var(--bd);background:var(--field);color:var(--tx);padding:0 10px;font-size:13px;font-weight:500;outline:none;min-width:0;font-variant-numeric:tabular-nums}
.sp-input::placeholder,.sp-q::placeholder{color:var(--mut);opacity:.85}
.sp-input:focus,.sp-q:focus{border-color:var(--ac);box-shadow:0 0 0 3px var(--acFill);outline:none}
.sp-select{appearance:none;-webkit-appearance:none;height:34px;border-radius:8px;border:1px solid var(--bd);background-color:var(--field);color:var(--tx);padding:0 26px 0 10px;font-size:13px;font-weight:500;cursor:pointer;
  background-image:linear-gradient(45deg,transparent 50%,var(--mut) 50%),linear-gradient(135deg,var(--mut) 50%,transparent 50%);background-position:calc(100% - 13px) 50%,calc(100% - 9px) 50%;background-size:4px 4px;background-repeat:no-repeat}
.sp-select option{background:var(--card);color:var(--tx)}
.sp-tag{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:4px;font-size:10.5px;font-weight:600;white-space:nowrap;background:var(--hover);color:var(--sub)}
.sp-opt{display:inline-flex;align-items:center;height:30px;padding:0 10px;border-radius:7px;border:1px solid var(--bd);background:transparent;color:var(--sub);font-size:12.5px;font-weight:500;cursor:pointer;white-space:nowrap}
.sp-opt:hover{border-color:var(--bd2);color:var(--tx)}
.sp-opt[aria-pressed=true]{border-color:var(--ac);background:var(--acFill);color:var(--ac);font-weight:600}
.sp-x{width:30px;height:30px;border-radius:7px;border:0;background:transparent;color:var(--mut);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.sp-x:hover{background:var(--hover);color:var(--neg)}

/* query bar */
.sp-hero{padding:14px 0 30px}
.sp-h1{font-size:30px;font-weight:600;letter-spacing:-.028em;line-height:1.15;margin:0 0 18px;text-wrap:balance}
.sp-qbox{position:relative}
.sp-qline{display:flex;align-items:stretch;border:1px solid var(--bd2);border-radius:12px;background:var(--field);min-height:60px}
.sp-qline:focus-within{border-color:var(--ac);box-shadow:0 0 0 4px var(--acFill)}
.sp-qline textarea{flex:1;min-width:0;border:0;background:none;outline:none;resize:none;color:var(--tx);font:500 16px/24px ${tk.mono} !important;padding:17px 8px 17px 20px;field-sizing:content;max-height:170px}
.sp-qline textarea:focus-visible,.sp-title input:focus-visible{outline:none}
.sp-qline textarea::placeholder{color:var(--mut);opacity:.75}
.sp-qend{display:flex;align-items:center;gap:16px;padding:0 10px 0 12px;flex:none}
.sp-qcount{text-align:right;line-height:1.2;font-size:12px;color:var(--mut)}
.sp-qcount b{display:block;font-size:20px;font-weight:600;letter-spacing:-.02em;color:var(--tx);font-variant-numeric:tabular-nums}
.sp-eg{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:14px;font-size:13px;color:var(--mut)}
.sp-eg button{border:0;background:none;padding:0;color:var(--sub);cursor:pointer;font-size:13px;border-bottom:1px solid var(--bd2)}
.sp-eg button:hover{color:var(--ac);border-color:var(--ac)}
.sp-q{display:block;width:100%;min-height:104px;resize:vertical;border-radius:10px;border:1px solid var(--bd);background:var(--field);color:var(--tx);padding:13px 15px;font:500 13.5px/1.7 ${tk.mono} !important;outline:none}

/* market strip */
.sp-mkt{display:grid;grid-template-columns:minmax(0,1.7fr) repeat(3,minmax(0,.6fr));gap:32px;padding:18px 0 20px;border-top:1px solid var(--bd);border-bottom:1px solid var(--bd);margin-bottom:26px}
.sp-stage{display:flex;gap:2px;height:44px}
.sp-stage button{border:0;padding:0;cursor:pointer;background:none;min-width:58px;text-align:left;display:flex;flex-direction:column;gap:7px}
.sp-stage button>i{display:block;height:8px;border-radius:2px;width:100%;opacity:.85}
.sp-stage button:hover>i{opacity:1;height:8px;box-shadow:0 0 0 2px var(--acFill)}
.sp-stage span{font-size:12px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-stage b{color:var(--tx);font-weight:600;font-variant-numeric:tabular-nums;margin-right:4px}
.sp-fact{border:0;background:none;text-align:left;padding:0;color:var(--tx);min-width:0}
button.sp-fact{cursor:pointer}
button.sp-fact:hover b{color:var(--ac)}
.sp-fact b{display:block;font-size:20px;font-weight:600;letter-spacing:-.02em;line-height:1.2;font-variant-numeric:tabular-nums}
.sp-fact span{display:block;font-size:12.5px;color:var(--sub);margin-top:3px;line-height:1.4}

/* ledger of screens */
.sp-led-nav{display:flex;align-items:center;gap:22px;overflow-x:auto;scrollbar-width:none;margin-bottom:4px}
.sp-led-nav::-webkit-scrollbar{display:none}
.sp-led{display:grid;grid-template-columns:200px minmax(0,1fr);column-gap:32px;border-top:1px solid var(--bd);padding:8px 0 18px}
.sp-led-h{padding-top:14px}
.sp-led-h div{position:sticky;top:18px}
.sp-led-h h2{font-size:15px;font-weight:600;letter-spacing:-.01em;margin:0;display:flex;align-items:center;gap:8px}
.sp-led-h h2 i{width:8px;height:8px;border-radius:2px}
.sp-led-h p{font-size:12.5px;line-height:1.5;color:var(--sub);margin:6px 0 0;max-width:30ch}
.sp-lrow{display:grid;grid-template-columns:minmax(0,1fr) 270px 74px 74px 84px;gap:20px;align-items:center;padding:14px 12px;margin:0 -12px;border-radius:8px;cursor:pointer;position:relative}
.sp-lrow+.sp-lrow::before{content:"";position:absolute;left:12px;right:12px;top:0;height:1px;background:var(--line)}
.sp-lrow:hover{background:var(--card)}
.sp-lname{border:0;background:none;padding:0;text-align:left;cursor:pointer;color:var(--tx);font-size:14.5px;font-weight:600;letter-spacing:-.01em}
.sp-lrow:hover .sp-lname{color:var(--ac)}
.sp-lrow p{margin:3px 0 0;font-size:13px;line-height:1.5;color:var(--sub);max-width:74ch}
.sp-lrow .r{text-align:right;font-variant-numeric:tabular-nums}
.sp-lrow .big{font-size:20px;font-weight:600;letter-spacing:-.02em}
.sp-lcap{display:block;font-size:11.5px;color:var(--mut);font-weight:400;letter-spacing:0}
.sp-lead{display:flex;gap:4px 14px;flex-wrap:wrap}
.sp-lead button{border:0;background:none;padding:2px 0;font-size:12.5px;font-weight:600;color:var(--sub);cursor:pointer}
.sp-lead button:hover{color:var(--ac);text-decoration:underline;text-underline-offset:3px}

/* a screen: title + funnel */
.sp-title{display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:18px}
.sp-title h1,.sp-title input.name{font-size:24px;font-weight:600;letter-spacing:-.025em;line-height:1.2;margin:0;color:var(--tx)}
.sp-title input.name{border:0;background:none;width:100%;padding:0;outline:none;border-bottom:1px solid transparent}
.sp-title input.name:hover,.sp-title input.name:focus{border-bottom-color:var(--bd2)}
.sp-title p{margin:5px 0 0;font-size:13.5px;line-height:1.5;color:var(--sub);max-width:88ch}
.sp-panel{background:var(--card);border:1px solid var(--bd);border-radius:12px}
.sp-fun{display:flex;overflow-x:auto;scrollbar-width:thin;scrollbar-color:var(--bd2) transparent}
.sp-step{position:relative;flex:1 0 138px;min-width:0;border:0;border-right:1px solid var(--line);background:none;padding:13px 0 0;text-align:left;color:var(--tx);cursor:pointer;display:flex;flex-direction:column}
.sp-step:last-child{border-right:0}
.sp-step:first-child{border-top-left-radius:11px}
.sp-step:hover{background:var(--hover)}
.sp-step:focus-visible{outline-offset:-3px}
.sp-step .k{font-size:12px;color:var(--sub);padding:0 26px 0 14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-step .c{font-size:13.5px;font-weight:600;padding:2px 14px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.sp-step>svg{display:block;width:100%;height:38px;margin-top:10px}
.sp-step .n{font-size:12px;color:var(--mut);padding:7px 14px 11px;border-top:1px solid var(--line);white-space:nowrap;font-variant-numeric:tabular-nums}
.sp-step .n b{color:var(--tx);font-weight:600;font-size:13px}
.sp-step.tight .n em{font-style:normal;color:var(--amber);font-weight:600}
.sp-step-w{position:relative;flex:1 0 138px;display:flex;min-width:0}
.sp-step-w .sp-step{flex:1;width:100%}
.sp-step-w .sp-x{position:absolute;top:6px;right:5px;width:24px;height:24px;opacity:0}
.sp-step-w:hover .sp-x,.sp-step-w .sp-x:focus-visible{opacity:1}
@media (hover:none){.sp-step-w .sp-x{opacity:1}}
.sp-step.add>svg{width:13px;height:13px;margin:0}
.sp-step.add{flex:0 0 122px;align-items:center;justify-content:center;gap:6px;color:var(--ac);font-weight:600;font-size:12.5px;padding:0}
.sp-ed{border-top:1px solid var(--bd)}
.sp-ed-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px 6px;flex-wrap:wrap}
.sp-uni{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 16px;border-top:1px solid var(--line)}
.sp-frow{display:grid;grid-template-columns:minmax(190px,250px) 130px minmax(230px,1fr) minmax(250px,390px) 32px;gap:10px;align-items:center;padding:8px 16px}
.sp-frow+.sp-frow{border-top:1px solid var(--line)}
.sp-frow.lit{background:var(--acFill)}
.sp-metric-btn{display:flex;align-items:center;justify-content:space-between;gap:8px;height:34px;width:100%;padding:0 10px;border-radius:8px;border:1px solid var(--bd);background:var(--field);color:var(--tx);font-size:13px;font-weight:600;cursor:pointer;text-align:left}
.sp-metric-btn:hover{border-color:var(--bd2)}
.sp-pop{position:absolute;z-index:60;background:var(--card);border:1px solid var(--bd2);border-radius:10px;box-shadow:var(--pop);overflow:hidden}
.sp-pop-item{display:block;width:100%;text-align:left;border:0;background:transparent;padding:8px 12px;border-radius:6px;cursor:pointer;color:var(--tx)}
.sp-pop-item:hover,.sp-pop-item[data-hl=true]{background:var(--acFill)}
.sp-grp{padding:10px 12px 4px;font-size:12px;font-weight:600;color:var(--mut)}

/* results: the page scrolls, the headings and pager stay */
.sp-res{position:relative;margin-top:16px;background:var(--card);border:1px solid var(--bd);border-radius:12px;scroll-margin-top:0}
.sp-top{position:sticky;top:0;z-index:20;background:var(--card);border-radius:11px 11px 0 0}
.sp-top[data-stuck=true]{border-radius:0;box-shadow:0 10px 24px -16px rgba(0,0,0,${d ? .8 : .28})}
.sp-tools{display:flex;align-items:center;gap:20px;padding:0 14px 0 18px;min-height:52px;border-bottom:1px solid var(--bd)}
.sp-tools .cnt{flex:none;line-height:24px;font-size:13px;color:var(--sub);white-space:nowrap}
.sp-tools .cnt b{font-size:20px;font-weight:600;letter-spacing:-.02em;color:var(--tx);margin-right:4px;font-variant-numeric:tabular-nums}
.sp-tools .sp-tabs{flex:1;gap:18px}
.sp-tools .sp-tab{font-size:13px;padding:16px 0}
.sp-tools .act{display:flex;gap:6px;align-items:center;flex:none;position:relative}
.sp-find{position:relative;display:flex;align-items:center}
.sp-find>span{position:absolute;left:10px;color:var(--mut);display:inline-flex;pointer-events:none}
.sp-hx{overflow:hidden}
.sp-bx{overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
.sp-bx::-webkit-scrollbar{display:none}
.sp table.sp-tbl{table-layout:fixed;border-collapse:separate;border-spacing:0;font-size:13px;margin:0}
.sp .sp-tbl thead th{position:static;background:var(--head);padding:0;border:0;border-bottom:1px solid var(--line);text-align:right;font-size:12.5px;font-weight:500;letter-spacing:0;text-transform:none;color:var(--sub)}
.sp .sp-tbl thead th button{display:block;width:100%;height:36px;border:0;background:none;padding:0 14px;text-align:right;font-size:12.5px;font-weight:500;color:var(--sub);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp .sp-tbl thead th button:hover{color:var(--tx)}
.sp .sp-tbl thead th button:focus-visible{outline-offset:-2px}
.sp .sp-tbl thead th.on button{color:var(--ac);font-weight:600}
.sp .sp-tbl thead td{height:30px;padding:0 14px;background:var(--head);border:0;border-bottom:1px solid var(--bd);text-align:right;font-size:12.5px;font-weight:600;color:var(--tx);font-variant-numeric:tabular-nums;white-space:nowrap}
.sp .sp-tbl thead .co{text-align:left;padding:0 14px 0 18px;color:var(--mut);font-weight:500}
.sp .sp-tbl .co{position:sticky;left:0;z-index:2}
.sp .sp-tbl tbody tr{border:0;cursor:pointer;background:none}
.sp .sp-tbl tbody td{height:56px;padding:0 14px;border:0;border-bottom:1px solid var(--line);background:var(--card);text-align:right;white-space:nowrap;font-size:13.5px;color:var(--tx);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis}
.sp .sp-tbl.dense tbody td{height:36px;font-size:13px}
.sp .sp-tbl tbody td.co{text-align:left;padding:0 14px 0 18px}
.sp .sp-tbl tbody tr:hover td{background:var(--rowHover)}
.sp .sp-tbl tbody td.on{background:var(--on)}
.sp .sp-tbl tbody tr:hover td.on{background:var(--onHover)}
.sp .sp-tbl tbody tr:focus-visible{outline:none}
.sp .sp-tbl tbody tr:focus-visible td{background:var(--onHover)}
.sp .sp-tbl tbody tr:focus-visible td.co{box-shadow:inset 3px 0 0 var(--ac)}
[data-x="1"]>.sp-tbl .co{border-right:1px solid var(--bd) !important}
.sp-co{display:grid;grid-template-columns:30px minmax(0,1fr);align-items:baseline}
.sp-co .i{font-size:12px;color:var(--mut)}
.sp-co .t{font-weight:600;letter-spacing:.005em}
.sp-co .m{display:block;font-size:12px;color:var(--sub);overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.sp-tbl.dense .sp-co .m{display:inline;margin-left:8px}
.sp-tbl.dense .sp-co .w{overflow:hidden;text-overflow:ellipsis}
.sp-dot{display:inline-block;width:5px;height:5px;border-radius:50%;background:var(--ac);margin-right:6px;vertical-align:middle}
.sp-dock{position:sticky;bottom:0;z-index:15;background:var(--card);border-top:1px solid var(--bd);border-radius:0 0 11px 11px}
.sp-dock[data-stuck=true]{border-radius:0;box-shadow:0 -10px 24px -18px rgba(0,0,0,${d ? .8 : .28})}
.sp-xbar{overflow-x:auto;overflow-y:hidden;height:13px;}
.sp-xbar::-webkit-scrollbar{height:13px}
.sp-xbar::-webkit-scrollbar-thumb{background:var(--bd2);border:3px solid var(--card);border-radius:8px}
.sp-xbar>div{height:1px}
.sp-pager{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:7px 14px 7px 18px;font-size:12.5px;color:var(--sub);font-variant-numeric:tabular-nums}
.sp-pg{min-width:30px;height:30px;padding:0 8px;border-radius:7px;border:0;background:transparent;color:var(--sub);font-size:13px;font-weight:500;cursor:pointer}
.sp-pg:hover:not(:disabled){background:var(--hover);color:var(--tx)}
.sp-pg[aria-current=page]{background:var(--acFill);color:var(--ac);font-weight:600}
.sp-pg:disabled{opacity:.35;cursor:default}
.sp-mrow{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--line);padding:14px 16px;color:var(--tx);cursor:pointer}
.sp-mrow dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 14px;margin:11px 0 0}
.sp-mrow dt{font-size:11.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-mrow dd{margin:2px 0 0;font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums}
.sp-empty{padding:56px 24px 64px;text-align:center}
.sp-empty h2{font-size:17px;font-weight:600;margin:0;letter-spacing:-.01em}
.sp-empty p{margin:7px auto 18px;max-width:54ch;font-size:13.5px;line-height:1.55;color:var(--sub)}
.sp-skel{border-radius:5px;background:var(--line);animation:sp-pulse 1.4s ease-in-out infinite}
@keyframes sp-pulse{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.sp *{animation:none !important;transition:none !important}}

@media (max-width:1180px){
  .sp-frow{grid-template-columns:1fr 130px 1fr 32px}.sp-frow .hint{grid-column:1/-1}
  .sp-led{grid-template-columns:1fr}.sp-led-h div{position:static}.sp-led-h p{max-width:none}
  .sp-lrow{grid-template-columns:minmax(0,1fr) 74px 74px 84px}.sp-lrow .sp-lead{display:none}
  .sp-tools{flex-wrap:wrap;gap:0 16px;padding-top:8px}.sp-tools .sp-tabs{order:3;flex:1 0 100%}.sp-tools .act{margin-left:auto}.sp-tools .sp-tab{padding:10px 0 11px}
}
@media (max-width:760px){
  .sp-wrap{padding:8px 14px 28px}.sp-bar{margin-bottom:16px}.sp-tabs{gap:18px}
  .sp-hero{padding:4px 0 22px}.sp-h1{font-size:23px;margin-bottom:14px}
  .sp-qline{flex-direction:column}.sp-qline textarea{padding:14px 14px 8px;font-size:16px !important;min-height:74px}.sp-qend{justify-content:space-between;padding:0 8px 8px 14px}.sp-qcount{text-align:left}.sp-qcount b{display:inline;margin-right:5px}
  .sp-mkt{grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 14px}.sp-mkt>:first-child{grid-column:1/-1}.sp-fact b{font-size:17px}.sp-fact span{font-size:12px}
  .sp-stage button{min-width:62px}
  .sp-lrow{grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:start}.sp-lrow .opt{display:none}
  .sp-title h1,.sp-title input.name{font-size:20px}
  .sp-frow{grid-template-columns:1fr;gap:8px;position:relative;padding:12px 48px 14px 14px}.sp-frow>.sp-x{position:absolute;top:14px;right:10px}
  .sp-res{margin-left:-14px;margin-right:-14px;border-radius:0;border-left:0;border-right:0}
  .sp-top,.sp-dock{border-radius:0}.sp-tools{padding:8px 14px 0}
  .sp-tools .act{margin:6px 0 0;flex:1 0 100%}.sp-tools .act .sp-find{flex:1}.sp-tools .act .sp-find input{width:100% !important}
}`;
};

function Styles({ tk }) {
    const css = useMemo(() => buildCss(tk), [tk]);
    return <style>{css}</style>;
}

export const Icon = {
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
    rows: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2.5 3.5h11M2.5 6.5h11M2.5 9.5h11M2.5 12.5h11" /></svg>,
    trash: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>,
};

/* ════════════════════════════════════════════════════════════════════════════
   10. SMALL PIECES
   ════════════════════════════════════════════════════════════════════════════ */

export function useNarrow(px) {
    const get = () => typeof window !== "undefined" && window.innerWidth <= px;
    const [v, setV] = useState(get);
    useEffect(() => {
        const on = () => setV(get());
        window.addEventListener("resize", on);
        return () => window.removeEventListener("resize", on);
    }, [px]);
    return v;
}

export function useOutside(ref, onOut, active) {
    useEffect(() => {
        if (!active) return undefined;
        const h = e => { if (ref.current && !ref.current.contains(e.target)) onOut(); };
        const k = e => { if (e.key === "Escape") onOut(); };
        document.addEventListener("mousedown", h);
        document.addEventListener("keydown", k);
        return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
    }, [active, onOut, ref]);
}

// (Pieces exported below are shared with TechScreens.jsx so both screeners look and scroll the same.)
// One tooltip for the whole page, drawn on <body> so the scrolling table can never clip it.
export function Tooltip({ rootRef, tk }) {
    const [tip, setTip] = useState(null);
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        const show = e => {
            const el = e.target.closest?.("[data-tip]");
            if (!el || !el.dataset.tip) { setTip(null); return; }
            const b = el.getBoundingClientRect();
            const below = b.top < 90;
            const x = Math.min(window.innerWidth - 145, Math.max(145, b.left + b.width / 2));
            setTip({ text: el.dataset.tip, x, y: below ? b.bottom + 8 : b.top - 8, below });
        };
        const hide = () => setTip(null);
        root.addEventListener("mouseover", show);
        root.addEventListener("mouseleave", hide);
        root.addEventListener("mousedown", hide);
        root.addEventListener("scroll", hide, true);
        return () => {
            root.removeEventListener("mouseover", show);
            root.removeEventListener("mouseleave", hide);
            root.removeEventListener("mousedown", hide);
            root.removeEventListener("scroll", hide, true);
        };
    }, [rootRef]);
    if (!tip) return null;
    return createPortal(
        <div role="tooltip" style={{
            position: "fixed", left: tip.x, top: tip.y, transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`, maxWidth: 270, padding: "7px 10px", borderRadius: 7,
            background: tk.dark ? "#e2eaf4" : "#12161f", color: tk.dark ? "#06101f" : "#fff", font: `500 12px/1.45 ${tk.sans}`, zIndex: 9999, pointerEvents: "none",
        }}>{tip.text}</div>, document.body);
}

export const Dash = () => <span style={{ color: "var(--mut)", opacity: .6 }}>–</span>;

function ScoreBar({ v, tk }) {
    const n = num(v);
    if (n == null) return <Dash />;
    const c = n >= 75 ? tk.pos : n >= 50 ? tk.accent : n >= 30 ? tk.amber : tk.neg;
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 9 }}>
            <span style={{ width: 44, height: 4, borderRadius: 1, background: "var(--line)" }}>
                <span style={{ display: "block", width: `${Math.max(3, Math.min(100, n))}%`, height: "100%", borderRadius: 1, background: c }} />
            </span>
            <span style={{ minWidth: 20, fontWeight: 600 }}>{Math.round(n)}</span>
        </span>
    );
}

function Cell({ m, v, tk }) {
    if (!m) return v ?? "";
    if (m.kind === "score") return <ScoreBar v={v} tk={tk} />;
    if (m.kind === "rs") {
        const n = num(v);
        if (n == null) return <Dash />;
        return <span style={{ fontWeight: 600, color: n >= 80 ? tk.pos : n >= 40 ? undefined : tk.neg }}>{Math.round(n)}</span>;
    }
    if (m.kind === "stage") {
        if (!v) return <Dash />;
        const c = stageColor(tk, v);
        return <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 500 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: c }} />{STAGE_LABEL[v]?.split(" · ")[1] || v}</span>;
    }
    if (m.kind === "flags") {
        const list = (Array.isArray(v) ? v : []).filter(x => x !== "mcap_review");
        if (!list.length) return <span style={{ color: "var(--mut)" }}>None</span>;
        return <span data-tip={list.map(f => FLAG_LABEL[f] || f).join(", ")} style={{ color: tk.neg, fontWeight: 600 }}>{list.length === 1 ? FLAG_LABEL[list[0]] || "1 flag" : `${list.length} flags`}</span>;
    }
    if (m.kind === "bool") return v == null ? <Dash /> : v ? <span style={{ fontWeight: 600 }}>Yes</span> : <span style={{ color: "var(--mut)" }}>No</span>;
    const s = fmtValue(m, v);
    if (s === "") return <Dash />;
    const n = num(v);
    const signed = m.kind === "chg" || m.kind === "pp";
    const color = signed && n ? (n > 0 ? tk.pos : tk.neg) : n != null && n < 0 ? tk.neg : undefined;
    return <span style={{ color }}>{s}</span>;
}
const stageColor = (tk, v) => ({ stage1: tk.dark ? "#64748b" : "#a3a59c", stage2: tk.pos, stage3: tk.amber, stage4: tk.neg }[v] || tk.muted);

/* ── Query box with metric suggestions ─────────────────────────────────────── */

// Reads the longest valid part of a half-typed query, so the live count doesn't vanish on every keystroke.
function parseLoose(text) {
    const full = parseQuery(text);
    if (!full.error) return { ...full, complete: true };
    const cutAt = [...String(text).matchAll(/\s+and\s+/gi)].map(m => m.index).reverse();
    for (const i of cutAt) {
        const p = parseQuery(text.slice(0, i));
        if (!p.error) return { ...p, complete: false };
    }
    return { filters: [], complete: false };
}

function suggestMetrics(text, caret) {
    const before = text.slice(0, caret);
    const m = /(?:^|\band\s+|[*<>=]\s*)([a-z][a-z0-9_/ ]*)$/i.exec(before);
    if (!m) return null;
    const word = m[1];
    const t = norm(word);
    if (!t || /\s(is|in|has|hasnot|between|not|notin)\b/i.test(word)) return null;
    if (/\s$/.test(word) && resolveMetric(word)) return null;
    const score = x => { const l = norm(x.label), k = norm(x.key); return ALIAS.get(t) === x.key ? 0 : l === t || k === t ? 1 : l.startsWith(t) || k.startsWith(t) ? 2 : l.includes(t) || k.includes(t) ? 3 : t.length > 2 && norm(x.desc).includes(t) ? 4 : 9; };
    const list = METRICS.map(x => [score(x), x]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0]).slice(0, 40).map(([, x]) => x);
    return list.length ? { list, start: caret - word.length, end: caret } : null;
}

function QueryBox({ value, onChange, onRun, hero = false, placeholder, tk, autoFocus }) {
    const ref = useRef(null);
    const [sug, setSug] = useState(null);
    const [hl, setHl] = useState(-1);
    const refresh = el => { setSug(suggestMetrics(el.value, el.selectionStart)); setHl(-1); };
    const accept = x => {
        const next = value.slice(0, sug.start) + x.key + " " + value.slice(sug.end).replace(/^\s+/, "");
        const at = sug.start + x.key.length + 1;
        onChange(next); setSug(null);
        requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(at, at); });
    };
    return (
        <div style={{ position: "relative", flex: 1, minWidth: 0, display: "flex" }}>
            <textarea ref={ref} className={hero ? undefined : "sp-q"} rows={hero ? 1 : 4} value={value} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoFocus={autoFocus}
                aria-label="Screen query" placeholder={placeholder}
                onChange={e => { onChange(e.target.value); refresh(e.target); }} onClick={e => refresh(e.target)} onBlur={() => setTimeout(() => setSug(null), 120)}
                onKeyDown={e => {
                    if (sug) {
                        if (e.key === "ArrowDown") { e.preventDefault(); setHl(h => (h + 1) % sug.list.length); return; }
                        if (e.key === "ArrowUp") { e.preventDefault(); setHl(h => (h <= 0 ? sug.list.length : h) - 1); return; }
                        if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); accept(sug.list[Math.max(0, hl)]); return; }
                        if (e.key === "Enter" && hl >= 0) { e.preventDefault(); accept(sug.list[hl]); return; }
                        if (e.key === "Escape") { e.preventDefault(); setSug(null); return; }
                    }
                    if (e.key === "Enter" && !e.shiftKey && (hero || e.metaKey || e.ctrlKey)) { e.preventDefault(); setSug(null); onRun(); }
                }} />
            {sug && (
                <div className="sp-pop" style={{ top: "calc(100% + 6px)", left: 0, width: 440, maxWidth: "100%", maxHeight: 356, overflowY: "auto", padding: 5 }}>
                    {sug.list.map((x, i) => (
                        <button key={x.key} ref={i === hl ? el => el?.scrollIntoView({ block: "nearest" }) : undefined} type="button" tabIndex={-1} className="sp-pop-item" data-hl={i === hl} onMouseDown={e => { e.preventDefault(); accept(x); }}>
                            <span style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
                                <span style={{ fontSize: 13, fontWeight: 600 }}>{x.label}</span>
                                <span style={{ font: `500 12px ${tk.mono}`, color: "var(--mut)" }}>{x.key}</span>
                            </span>
                            <span style={{ display: "block", fontSize: 12, color: "var(--sub)", marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{filledCount(x.key) === 0 ? "No data in the table yet. " : ""}{x.desc}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/* ── Filter funnel ─────────────────────────────────────────────────────────── */

// "ROE" / "> 17%" — the two halves of a filter, for the funnel.
function filterParts(f) {
    const m = METRIC[f.col];
    const label = m?.label || f.col;
    if (!isActive(f)) return [label, "Set a value"];
    if (f.op === "has" || f.op === "hasnot" || f.op === "is") return [label, f.op === "is" ? (f.val === true || f.val === "true" ? "Yes" : "No") : f.op === "hasnot" && f.vals.length > 3 ? "No major flags" : describeFilter(f)];
    if (f.op === "in") return [label, f.vals.map(v => m.kind === "stage" ? STAGE_LABEL[v]?.split(" · ")[1] || v : textLabel(m, v)).join(", ")];
    if (f.op === "notin") return [label, "Not " + f.vals.map(v => fmtThreshold(m, v)).join(", ")];
    return [label, describeFilter(f).slice(label.length).trim()];
}

function Funnel({ steps, start, universeLabel, tightId, onEdit, onRemove, onAdd, editing }) {
    // Square-root height: a linear scale would flatten everything after the first cut.
    const y = n => 38 - Math.max(n > 0 ? 1.5 : 0, Math.sqrt(start ? n / start : 0) * 36);
    const shape = (a, b) => `M0 ${y(a)} C28 ${y(a)} 26 ${y(b)} 54 ${y(b)} L100 ${y(b)} L100 38 L0 38Z`;
    const svg = (a, b, tight) => (
        <svg viewBox="0 0 100 38" preserveAspectRatio="none" aria-hidden="true"><path d={shape(a, b)} fill={tight ? "var(--amber)" : "var(--ac)"} fillOpacity={tight ? .32 : .2} /></svg>
    );
    return (
        <div className="sp-fun" aria-label="How each filter narrows the market">
            <button className="sp-step" onClick={() => onEdit("universe")} aria-expanded={editing}>
                <span className="k">Starting from</span><span className="c">{universeLabel}</span>
                {svg(start, start)}
                <span className="n"><b>{start.toLocaleString("en-IN")}</b> companies</span>
            </button>
            {steps.map(({ f, before, left }) => {
                const [k, c] = filterParts(f);
                const on = isActive(f), tight = f.id === tightId;
                const cutPct = before ? Math.round((1 - left / before) * 100) : 0;
                return (
                    <div key={f.id} className="sp-step-w">
                        <button className={`sp-step${tight ? " tight" : ""}`} onClick={() => onEdit(f.id)} data-tip={METRIC[f.col]?.desc}>
                            <span className="k">{k}</span><span className="c" style={on ? undefined : { color: "var(--mut)", fontWeight: 500 }}>{c}</span>
                            {svg(before, left, tight)}
                            <span className="n">{on ? <><b>{left.toLocaleString("en-IN")}</b> {tight ? <em>cuts {cutPct}%</em> : "left"}</> : "Not applied yet"}</span>
                        </button>
                        <button className="sp-x" onClick={() => onRemove(f.id)} aria-label={`Remove ${k} filter`}>{Icon.x}</button>
                    </div>
                );
            })}
            <button className="sp-step add" onClick={onAdd}>{Icon.plus} Add filter</button>
        </div>
    );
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
                <div className="sp-pop" style={{ top: 40, left: 0, width: narrow ? "calc(100vw - 48px)" : 380 }}>
                    <div style={{ padding: 10, borderBottom: "1px solid var(--bd)", display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ color: "var(--mut)", display: "inline-flex" }}>{Icon.search}</span>
                        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${METRICS.length} metrics, e.g. ROCE or promoter`}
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
                                    {head && <div className="sp-grp">{head}</div>}
                                    <button className="sp-pop-item" role="option" aria-selected={x.key === value} data-hl={i === hl}
                                        onMouseEnter={() => setHl(i)} onClick={() => pick(x.key)}>
                                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
                                            <span style={{ fontSize: 13, fontWeight: x.key === value ? 700 : 600 }}>{x.label}</span>
                                            <span style={{ font: `500 12px ${tk.mono}`, color: "var(--mut)" }}>{x.key}</span>
                                        </div>
                                        <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 2, lineHeight: 1.4 }}>{filledCount(x.key) === 0 ? "No data in the table yet. " : ""}{x.desc}</div>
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

function FilterRow({ f, onChange, onRemove, universe, stats, textOptions, tk, narrow, lit }) {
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
    const optLabel = v => m?.kind === "stage" ? STAGE_LABEL[v] : m?.kind === "flags" ? FLAG_LABEL[v] || v : m ? textLabel(m, v) : v;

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
                    {options.filter(o => !(f.vals || []).includes(o)).map(o => <option key={o} value={o}>{optLabel(o)}</option>)}
                </select>
                {(f.vals || []).map(v => (
                    <button key={v} className="sp-opt" aria-pressed="true" onClick={() => toggle(v)}>{optLabel(v)} <span style={{ marginLeft: 6, opacity: .7 }}>×</span></button>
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
                <span style={{ color: "var(--mut)", fontSize: 12.5 }}>{["pct", "chg"].includes(m?.kind) ? "%" : m?.kind === "cr" ? "Cr" : m?.kind === "pp" ? "pp" : m?.kind === "days" ? "days" : ""}</span>
                {f.op !== "between" && <button className="sp-btn ghost sm" data-tip="Compare with another metric, e.g. P/E < 0.8 × Industry P/E" onClick={() => onChange({ valType: "column", rhsCol: "industry_pe_median", rhsMul: "1" })}>ƒ</button>}
            </div>
        );
    }

    const isNum = m && !["bool", "stage", "flags", "text"].includes(m.kind);
    const rowRef = useRef(null);
    useEffect(() => { if (lit) rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [lit]);
    return (
        <div ref={rowRef} className={`sp-frow${lit ? " lit" : ""}`}>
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
                        ? <div style={{ fontSize: 12.5, fontWeight: 600, fontVariantNumeric: "tabular-nums", color: "var(--tx)" }}>{passCount.toLocaleString("en-IN")} <span style={{ fontWeight: 500, color: "var(--mut)" }}>pass on its own</span></div>
                        : <div style={{ fontSize: 12.5, color: "var(--mut)" }}>Not applied until it has a value</div>}
                    {isNum && q && <div style={{ fontSize: 12, fontVariantNumeric: "tabular-nums", color: "var(--mut)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        Median {fmtValue(m, q.p50)}, top quarter {m.dir < 0 ? "≤" : "≥"} {fmtValue(m, m.dir < 0 ? q.p25 : q.p75)}
                    </div>}
                </div>
            </div>
            <button className="sp-x" onClick={onRemove} aria-label="Remove filter" title="Remove filter">{Icon.x}</button>
        </div>
    );
}

/* ── Results table ───────────────────────────────────────────────────────────
   The page is the only vertical scroller. Headings live in their own table inside the sticky toolbar
   (a heading inside a sideways-scrolling box can't stick to the page), and share fixed column widths
   and sideways position with the body. */

const COMPANY_W = 292;
const KIND_W = { score: 132, cr: 118, stage: 112, flags: 150, price: 100, bool: 96, text: 170 };
const colWidth = c => { const m = METRIC[c]; return Math.max(KIND_W[m?.kind] || 92, Math.round((m?.label || c).length * 6.9 + 48)); };
const tableWidth = cols => COMPANY_W + cols.reduce((s, c) => s + colWidth(c), 0);
const ColGroup = ({ cols }) => <colgroup><col style={{ width: COMPANY_W }} />{cols.map(c => <col key={c} style={{ width: colWidth(c) }} />)}</colgroup>;
const NO_MEDIAN = new Set(["price", "stage", "flags", "text", "bool"]);

export function useSideScroll(width) {
    const head = useRef(null), body = useRef(null), bar = useRef(null);
    const [over, setOver] = useState(false);
    const sync = useCallback(e => {
        const x = e.currentTarget.scrollLeft;
        for (const r of [head, body, bar]) {
            const el = r.current;
            if (!el) continue;
            if (Math.abs(el.scrollLeft - x) > 0.5) el.scrollLeft = x;
            if (r !== bar) el.dataset.x = x > 1 ? "1" : "0";
        }
    }, []);
    useLayoutEffect(() => {
        const el = body.current;
        if (!el) return undefined;
        const measure = () => setOver(width > el.clientWidth + 1);
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    });
    const wheel = useCallback(e => { if (e.deltaX && body.current) body.current.scrollLeft += e.deltaX; }, []);
    return { head, body, bar, over, sync, wheel };
}

function TableHead({ side, cols, filterCols, sort, onSort, medians, total, width }) {
    return (
        <div className="sp-hx" ref={side.head} onScroll={side.sync} onWheel={side.wheel}>
            <table className="sp-tbl" style={{ width: `max(100%, ${width}px)` }}>
                <ColGroup cols={cols} />
                <thead>
                    <tr>
                        <th className="co" scope="col">Company</th>
                        {cols.map(c => {
                            const m = METRIC[c], on = sort[0] === c;
                            return (
                                <th key={c} scope="col" className={on ? "on" : ""} aria-sort={on ? (sort[1] ? "ascending" : "descending") : "none"}>
                                    <button onClick={() => onSort(c)} data-tip={m?.desc}>{filterCols.has(c) && <i className="sp-dot" />}{m?.label || c}{on ? (sort[1] ? " ↑" : " ↓") : ""}</button>
                                </th>
                            );
                        })}
                    </tr>
                    <tr>
                        <td className="co">Median of {total.toLocaleString("en-IN")}</td>
                        {cols.map(c => <td key={c}>{medians[c] ?? ""}</td>)}
                    </tr>
                </thead>
            </table>
        </div>
    );
}

function TableBody({ side, rows, cols, sort, tk, openTicker, start, dense, width }) {
    const open = (e, r) => openTicker && openTickerFromEvent(e, r.ticker, openTicker);
    return (
        <div className="sp-bx" ref={side.body} onScroll={side.sync}>
            <table className={`sp-tbl${dense ? " dense" : ""}`} aria-label="Companies matching this screen" style={{ width: `max(100%, ${width}px)` }}>
                <ColGroup cols={cols} />
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={r.ticker} tabIndex={0} onClick={e => open(e, r)} onKeyDown={e => { if (e.key === "Enter") open(e, r); }}
                            onAuxClick={e => { if (e.button === 1) open(e, r); }}>
                            <td className="co">
                                <div className="sp-co">
                                    <span className="i">{start + i + 1}</span>
                                    <span className="w" style={{ minWidth: 0 }}>
                                        <span className="t">{r.ticker}</span>
                                        {r.is_financial && <span className="sp-tag" data-tip="Bank, NBFC or insurer: ROCE, EV and working-capital ratios don't apply" style={{ marginLeft: 7 }}>Financial</span>}
                                        <span className="m" title={r.industry || undefined}>{titleCase(r.name)}</span>
                                    </span>
                                </div>
                            </td>
                            {cols.map(c => <td key={c} className={sort[0] === c ? "on" : undefined}><Cell m={METRIC[c]} v={r[c]} tk={tk} /></td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function MobileRows({ rows, cols, tk, openTicker }) {
    return rows.map(r => (
        <button key={r.ticker} className="sp-mrow" onClick={e => openTicker && openTickerFromEvent(e, r.ticker, openTicker)}>
            <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span style={{ minWidth: 0 }}>
                    <b style={{ fontSize: 14.5, fontWeight: 600 }}>{r.ticker}</b>
                    <span style={{ display: "block", fontSize: 12.5, color: "var(--sub)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{titleCase(r.name)}</span>
                </span>
                <span className="sp-num" style={{ textAlign: "right", flex: "none" }}>
                    <b style={{ fontSize: 14.5, fontWeight: 600 }}>{fmtValue(METRIC.current_price, r.current_price)}</b>
                    <span style={{ display: "block", fontSize: 12.5, color: "var(--sub)" }}>{fmtValue(METRIC.market_cap_cr, r.market_cap_cr)}</span>
                </span>
            </span>
            <dl>{cols.filter(c => c !== "current_price" && c !== "market_cap_cr").slice(0, 6).map(c => (
                <div key={c} style={{ minWidth: 0 }}><dt>{METRIC[c]?.label}</dt><dd><Cell m={METRIC[c]} v={r[c]} tk={tk} /></dd></div>
            ))}</dl>
        </button>
    ));
}

export function Pager({ page, pages, setPage, perPage, setPerPage, total, narrow }) {
    const nums = [];
    for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p - page) <= 1) nums.push(p); else if (nums[nums.length - 1] !== "…") nums.push("…");
    return (
        <div className="sp-pager">
            <span>{((page - 1) * perPage + 1).toLocaleString("en-IN")}–{Math.min(page * perPage, total).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
            {pages > 1 && <div style={{ display: "flex", gap: 2, alignItems: "center" }}>
                <button className="sp-pg" disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Previous page">‹</button>
                {!narrow && nums.map((p, i) => p === "…" ? <span key={"e" + i} style={{ padding: "0 4px" }}>…</span>
                    : <button key={p} className="sp-pg" aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>{p}</button>)}
                <button className="sp-pg" disabled={page === pages} onClick={() => setPage(page + 1)} aria-label="Next page">›</button>
            </div>}
            {!narrow && <select className="sp-select" value={perPage} onChange={e => setPerPage(Number(e.target.value))} aria-label="Rows per page" style={{ height: 30, fontSize: 12.5 }}>
                {[25, 50, 100, 200].map(n => <option key={n} value={n}>{n} rows</option>)}
            </select>}
        </div>
    );
}

export function titleCase(s) {
    const t = String(s || "").trim();
    if (!t || /[a-z]/.test(t)) return t;
    return t.toLowerCase().replace(/(^|[\s(/&.-])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/\b(Ltd|Limited|Inds?|Ind|Co|Corp)\b\.?/g, x => x);
}

function ColumnPicker({ cols, setCols, onClose, tk }) {
    const ref = useRef(null);
    const [q, setQ] = useState("");
    useOutside(ref, onClose, true);
    const t = norm(q);
    const list = METRICS.filter(m => (!t || norm(m.label).includes(t) || norm(m.group).includes(t)));
    const groups = GROUPS.map(g => [g, list.filter(m => m.group === g)]).filter(([, l]) => l.length);
    return (
        <div ref={ref} className="sp-pop" style={{ top: 42, right: 0, width: 560, maxWidth: "calc(100vw - 32px)" }}>
            <div style={{ padding: 12, borderBottom: "1px solid var(--bd)", display: "flex", gap: 10, alignItems: "center" }}>
                <span style={{ color: "var(--mut)", display: "inline-flex" }}>{Icon.search}</span>
                <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Find a column"
                    style={{ flex: 1, border: 0, outline: 0, background: "transparent", color: "var(--tx)", font: `500 13px ${tk.sans}` }} />
                <span style={{ fontSize: 12, color: "var(--mut)" }}>{cols.length} shown</span>
            </div>
            <div style={{ maxHeight: "min(420px, 60vh)", overflow: "auto", padding: "8px 14px 14px" }}><div style={{ columns: "2 220px", columnGap: 20 }}>
                {groups.map(([g, l]) => (
                    <div key={g} style={{ breakInside: "avoid", marginBottom: 12 }}>
                        <div className="sp-grp" style={{ padding: "8px 0 4px" }}>{g}</div>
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
            </div></div>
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
const META_KEY = "screenerpro_meta"; // { [screenId]: { preset, sort, cols, uni } } — view prefs that the remote table doesn't hold
const readMeta = () => { try { return JSON.parse(localStorage.getItem(META_KEY) || "{}"); } catch { return {}; } };
const writeMeta = m => { try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch { } };

const NO_FILTERS = [];
const CAT_NOTE = {
    quality: "Businesses that earn well on their capital, year after year.",
    growth: "Sales and profits rising faster than the market expects.",
    value: "Priced low against earnings, cash or industry peers.",
    momentum: "Sound fundamentals with the chart already agreeing.",
    income: "Steady dividends the business can afford.",
    ownership: "Promoters and institutions raising their stakes.",
    forensic: "Accounting strength, and warnings worth knowing.",
};
const DENSE_KEY = "screenerpro_dense";
const UNI_ALL = { set: "all", cap: "any", sectors: [], exFin: false };

// Is the company in the starting group (index, size, sectors)?
function inUniverse(r, uni, n500) {
    if (uni.set === "n500" && n500?.size && !n500.has(r.ticker)) return false;
    if (uni.cap !== "any") { const v = num(r.market_cap_cr); if (v == null || !CAP_BUCKETS.find(b => b.id === uni.cap)?.test(v)) return false; }
    if (uni.sectors.length && !uni.sectors.includes(r.sector)) return false;
    return !(uni.exFin && r.is_financial);
}

// Where the person was. Opening a stock unmounts this page; coming back restores the screen, page and scroll.
let _view = null;

export default function ScreenerPro({ T, session = null, tickerFilter = null, technoFundaLabel = null, onClearTickerFilter, onBack = null }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const rootRef = useRef(null);
    const narrow = useNarrow(760);
    const openTicker = useContext(OpenTickerContext);
    const uid = session?.user?.id || null;
    const [saved] = useState(() => (_view && _view.tickerFilter === tickerFilter && _view.uid === uid ? _view : null));

    // ── data
    const [rows, setRows] = useState(() => _cache.rows || NO_FILTERS);
    const [loading, setLoading] = useState(!isFresh());
    const [err, setErr] = useState("");
    const [loadedAt, setLoadedAt] = useState(_cache.loadedAt);
    const [n500, setN500] = useState(_n500);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const reload = useCallback(async force => {
        setErr("");
        setLoading(true);
        const show = () => { if (alive.current && _cache.rows) { setRows(_cache.rows); setLoadedAt(_cache.loadedAt); } };
        try {
            if (!force && !_cache.rows) { await readDisk(); show(); } // last visit's data first, fresh data behind it
            await loadRatios(force);
            show();
        } catch (e) { if (alive.current) setErr(e.message || "The data request failed"); }
        finally { if (alive.current) setLoading(false); }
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
    const [view, setView] = useState(saved?.view || (tickerFilter ? "run" : "discover"));
    const [run, setRun] = useState(() => saved ? saved.run : tickerFilter
        ? { kind: "techno", id: "technofunda", name: technoFundaLabel || "TechnoFunda", filters: [], sort: ["market_cap_cr", false], preset: "overview", dirty: false }
        : null);
    const seenFilter = useRef(saved ? tickerFilter : undefined);
    useEffect(() => {
        if (seenFilter.current === tickerFilter) return;
        seenFilter.current = tickerFilter;
        if (tickerFilter) { setRun({ kind: "techno", id: "technofunda", name: technoFundaLabel || "TechnoFunda", filters: [], sort: ["market_cap_cr", false], preset: "overview", dirty: false }); setView("run"); }
        else if (run?.kind === "techno") { setRun(null); setView("discover"); }
    }, [tickerFilter]); // eslint-disable-line react-hooks/exhaustive-deps

    const [cat, setCat] = useState(saved?.cat || "all");
    const [mode, setMode] = useState("visual"); // visual | query
    const [queryText, setQueryText] = useState("");
    const [queryErr, setQueryErr] = useState("");
    const [uni, setUniState] = useState(saved?.uni || UNI_ALL);
    const setUni = next => { // a saved screen remembers its starting group
        setUniState(next);
        if (run?.kind === "mine") { const meta = readMeta(); meta[run.id] = { ...(meta[run.id] || {}), uni: next }; writeMeta(meta); }
    };
    const [search, setSearch] = useState(saved?.search || "");
    const [page, setPage] = useState(saved?.page || 1);
    const [perPage, setPerPage] = useState(saved?.perPage || 50);
    const [showCols, setShowCols] = useState(false);
    const [customCols, setCustomCols] = useState(saved?.customCols || null);
    const [naming, setNaming] = useState(false);
    const [nameDraft, setNameDraft] = useState("");
    const [toast, setToast] = useState("");
    const toastTimer = useRef(0);
    const flash = msg => { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(""), 2200); };
    const [editing, setEditing] = useState(saved?.editing || false); // filter editor open
    const [litId, setLitId] = useState(null);
    const [heroText, setHeroText] = useState(saved?.heroText || "");
    const [heroErr, setHeroErr] = useState("");
    const [dense, setDense] = useState(() => { try { return localStorage.getItem(DENSE_KEY) === "1"; } catch { return false; } });
    const toggleDense = () => { setDense(!dense); try { localStorage.setItem(DENSE_KEY, dense ? "0" : "1"); } catch { /* not saved */ } };

    const scrollPos = useRef(saved?.scroll || 0);
    useLayoutEffect(() => { if (saved?.scroll && rootRef.current) rootRef.current.scrollTop = saved.scroll; }, [saved]);
    const latest = useRef(null);
    latest.current = { uid, tickerFilter, view, run, cat, uni, search, page, perPage, customCols, editing, heroText };
    useEffect(() => () => { _view = { ...latest.current, scroll: scrollPos.current }; }, []);

    const openRun = (r, edit = false) => {
        const meta = readMeta()[r.id] || {};
        setRun({ preset: "overview", sort: ["market_cap_cr", false], ...r, ...(meta.preset ? { preset: meta.preset } : {}), ...(meta.sort ? { sort: meta.sort } : {}), dirty: false });
        setCustomCols(meta.cols || null);
        setMode("visual"); setQueryErr(""); setSearch(""); setPage(1); setNaming(false); setEditing(edit); setLitId(null); setShowCols(false); setUniState({ ...UNI_ALL, ...meta.uni });
        setView("run");
        requestAnimationFrame(() => rootRef.current?.scrollTo?.({ top: 0 }));
    };
    const openScanner = s => openRun({ kind: "scanner", id: s.id, name: s.name, filters: s.filters.map(f => ({ ...f })), sort: s.sort, preset: s.preset, scanner: s });
    const openMine = s => openRun({ kind: "mine", id: s.id, name: s.name, filters: (s.filters || []).map(f => ({ ...f, id: f.id || newFilter().id })) });
    const newScreen = (filters = [newFilter("market_cap_cr", { op: ">", val: "500" }), newFilter("roce", { op: ">", val: "" })]) =>
        openRun({ kind: "draft", id: "draft_" + Date.now().toString(36), name: "Untitled screen", filters }, true);

    // ── universe
    const sectors = useMemo(() => [...new Set(rows.map(r => r.sector).filter(Boolean))].sort(), [rows]);
    const textOptions = useCallback(col => [...new Set(rows.map(r => r[col]).filter(Boolean))].sort((a, b) => METRIC[col]?.date ? String(b).localeCompare(String(a)) : String(a).localeCompare(String(b))), [rows]);
    const universe = useMemo(() => rows.filter(r =>
        !(run?.kind === "techno" && tickerFilter?.size && !tickerFilter.has(r.ticker)) && inUniverse(r, uni, n500)), [rows, uni, n500, run?.kind, tickerFilter]);

    const statsCache = useRef(new Map());
    useEffect(() => { statsCache.current = new Map(); }, [universe]);
    const stats = useCallback(col => {
        if (!statsCache.current.has(col)) statsCache.current.set(col, quantiles(universe, col));
        return statsCache.current.get(col);
    }, [universe]);

    // ── results
    const filters = run?.filters || NO_FILTERS;
    const results = useMemo(() => {
        let r = runFilters(universe, filters);
        const t = search.trim().toLowerCase();
        if (t) r = r.filter(x => String(x.ticker).toLowerCase().includes(t) || String(x.name || "").toLowerCase().includes(t));
        return sortRows(r, run?.sort?.[0] || "market_cap_cr", !!run?.sort?.[1]);
    }, [universe, filters, search, run?.sort]);
    const pageKey = useRef([filters, search, uni]);
    useEffect(() => {
        const k = [filters, search, uni];
        if (k.every((v, i) => v === pageKey.current[i])) return;
        pageKey.current = k;
        setPage(1);
    }, [filters, search, uni]);
    const funnel = useMemo(() => {
        let left = universe;
        const steps = filters.map(f => {
            const before = left.length;
            if (isActive(f)) left = left.filter(r => testFilter(r, f));
            return { f, before, left: left.length };
        });
        const cuts = steps.filter(s => isActive(s.f) && s.before > 0 && s.left < s.before);
        const tight = cuts.length > 1 ? cuts.reduce((a, b) => (b.left / b.before < a.left / a.before ? b : a)) : null;
        return { steps, tightId: tight?.f.id || null, end: left.length };
    }, [universe, filters]);
    // When nothing matches: which single filter, if dropped, brings companies back.
    const rescue = useMemo(() => {
        if (funnel.end || !universe.length) return NO_FILTERS;
        const act = filters.filter(isActive);
        return act.map(f => ({ f, n: runFilters(universe, act.filter(x => x !== f)).length })).filter(x => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 3);
    }, [funnel.end, universe, filters]);

    const filterCols = useMemo(() => new Set(filters.filter(isActive).map(f => f.col)), [filters]);
    const cols = useMemo(() => {
        const base = customCols || PRESET[run?.preset || "overview"]?.cols || PRESET.overview.cols;
        const extra = [...filterCols].filter(c => !base.includes(c) && METRIC[c]?.kind !== "text");
        return [...base, ...extra];
    }, [customCols, run?.preset, filterCols]);

    // ── scanner gallery: counts + top names
    const gallery = useMemo(() => SCANNERS.map(s => {
        const hits = sortRows(runFilters(rows, s.filters), s.sort[0], s.sort[1]);
        return { s, count: hits.length, top: hits.slice(0, 3), pe: median(hits, "pe"), roce: median(hits, "roce") };
    }), [rows]);

    const myRows = useMemo(() => { const meta = readMeta(); return mine.map(s => {
        const act = (s.filters || []).filter(isActive), group = { ...UNI_ALL, ...meta[s.id]?.uni };
        const hits = runFilters(rows.filter(r => inUniverse(r, group, n500)), act);
        return { s, act, count: hits.length, pe: median(hits, "pe"), roce: median(hits, "roce") };
    }); }, [mine, rows, n500, uni]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── mutations on the running screen
    const updateRun = (patch, markDirty = true) => {
        const next = { ...run, ...patch, dirty: markDirty || run.dirty };
        if (next.kind === "mine" && ("filters" in patch || "name" in patch)) {
            persistMine(mine.map(s => s.id === next.id ? { ...s, name: next.name, filters: next.filters } : s), next.id);
            next.dirty = false;
        }
        setRun(next);
    };
    const setFilter = (id, patch) => updateRun({ filters: filters.map(f => f.id === id ? { ...f, ...patch } : f) });
    const addFilter = (col = "roe") => { const f = newFilter(col); updateRun({ filters: [...filters, f] }); setMode("visual"); setEditing(true); setLitId(f.id); };
    const editFilter = id => {
        if (editing && (id === "universe" || litId === id)) { setEditing(false); setLitId(null); return; }
        setMode("visual"); setEditing(true); setLitId(id);
    };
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
        const meta = readMeta(); meta[id] = { preset: run.preset, sort: run.sort, cols: customCols, uni }; writeMeta(meta);
        setRun({ ...run, kind: "mine", id, name: sc.name, dirty: false });
        setNaming(false);
        flash(uid ? "Saved to your account" : "Saved on this device");
    };
    const deleteMine = id => {
        const list = mine.filter(s => s.id !== id);
        clearTimeout(pushTimers.current[id]); // a pending autosave would bring the screen back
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
    };

    // ── summary of the market (Discover)
    const pulse = useMemo(() => {
        if (!rows.length) return null;
        const stages = { stage1: 0, stage2: 0, stage3: 0, stage4: 0 };
        let debtFree = 0, asOf = "";
        for (const r of rows) {
            if (r.trend in stages) stages[r.trend]++;
            if (r.is_debt_free) debtFree++;
            if (r.price_date && r.price_date > asOf) asOf = r.price_date;
        }
        return { n: rows.length, stages, staged: Object.values(stages).reduce((a, b) => a + b, 0), debtFree, asOf, pe: median(rows.filter(r => num(r.market_cap_cr) >= 5000), "pe") };
    }, [rows]);

    const medians = useMemo(() => {
        const out = {};
        for (const c of cols) {
            const m = METRIC[c];
            if (!m) continue;
            if (m.kind === "bool") { const known = results.filter(r => r[c] != null); if (known.length) out[c] = `${Math.round(known.filter(r => r[c]).length / known.length * 100)}% yes`; continue; }
            if (NO_MEDIAN.has(m.kind)) continue;
            const v = median(results, c);
            if (v != null) out[c] = fmtValue(m, v);
        }
        return out;
    }, [results, cols]);
    const totalMcap = useMemo(() => results.reduce((s, r) => s + (num(r.market_cap_cr) || 0), 0), [results]);

    const heroLive = useDeferredValue(heroText);
    const heroParsed = useMemo(() => {
        if (!heroLive.trim() || !rows.length) return null;
        const p = parseLoose(heroLive);
        return p.filters.length ? { n: runFilters(rows, p.filters).length, complete: p.complete } : null;
    }, [heroLive, rows]);
    const runHero = (text = heroText) => {
        const { filters: fs, error } = parseQuery(text);
        if (error) { setHeroErr(error); return; }
        if (!fs.length) return;
        setHeroErr("");
        openRun({ kind: "draft", id: "draft_" + Date.now().toString(36), name: "Untitled screen", filters: fs });
    };

    // ── pinned toolbar + sideways scroll
    const resRef = useRef(null), sentinel = useRef(null), endSentinel = useRef(null);
    const [stuck, setStuck] = useState(false);
    const [docked, setDocked] = useState(false);
    const hasTable = view === "run" && results.length > 0;
    useEffect(() => {
        if (!sentinel.current) return undefined;
        const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 1), { root: rootRef.current });
        io.observe(sentinel.current);
        const end = new IntersectionObserver(([e]) => setDocked(!e.isIntersecting && e.boundingClientRect.top > 0), { root: rootRef.current });
        if (endSentinel.current) end.observe(endSentinel.current);
        return () => { io.disconnect(); end.disconnect(); };
    }, [view, run?.id]);
    const width = useMemo(() => tableWidth(cols), [cols]);
    const side = useSideScroll(width);
    const pages = Math.max(1, Math.ceil(results.length / perPage));
    const pageNow = Math.min(page, pages);
    const goPage = p => {
        setPage(p);
        const root = rootRef.current, el = resRef.current;
        if (root && el) { const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top; if (top < 0) root.scrollTop += top + 1; }
    };
    const slice = useMemo(() => results.slice((pageNow - 1) * perPage, pageNow * perPage), [results, pageNow, perPage]);

    const fmtDate = d => { if (!d) return "—"; const t = new Date(d); return isNaN(t) ? d : t.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); };
    const ago = loadedAt ? Math.max(0, Math.round((Date.now() - loadedAt) / 60000)) : null;
    const agoText = ago == null ? "" : ago < 1 ? "just now" : ago < 60 ? `${ago} min ago` : ago < 1440 ? `${Math.round(ago / 60)} h ago` : `${Math.round(ago / 1440)} d ago`;
    const booting = loading && !rows.length;
    const top = () => rootRef.current?.scrollTo?.({ top: 0 });
    const capLabel = CAP_BUCKETS.find(b => b.id === uni.cap)?.label.split(" · ")[0];
    const universeLabel = [run?.kind === "techno" ? technoFundaLabel || "Technical scan" : uni.set === "n500" ? "Nifty 500" : "All companies", uni.cap !== "any" ? capLabel + " cap" : null,
        uni.sectors.length ? (uni.sectors.length === 1 ? uni.sectors[0] : `${uni.sectors.length} sectors`) : null, uni.exFin ? "ex financials" : null].filter(Boolean).join(", ");

    const ledgerRow = ({ key, name, sub, count, tops, pe, roce, onOpen, extra }) => (
        <div key={key} className="sp-lrow" onClick={onOpen}>
            <div style={{ minWidth: 0 }}>
                <button className="sp-lname" onClick={e => { e.stopPropagation(); onOpen(); }}>{name}</button>
                <p>{sub}</p>
            </div>
            <div className="sp-lead">
                {extra || (tops.length ? tops.map(r => <button key={r.ticker} data-tip={titleCase(r.name)} onClick={e => { e.stopPropagation(); if (openTicker) openTickerFromEvent(e, r.ticker, openTicker); }}>{r.ticker}</button>)
                    : <span className="sp-quiet" style={{ fontSize: 12.5 }}>{booting ? "" : "No matches today"}</span>)}
            </div>
            <div className="r opt">{pe != null ? pe.toFixed(1) : "–"}<span className="sp-lcap">P/E</span></div>
            <div className="r opt">{roce != null ? roce.toFixed(1) + "%" : "–"}<span className="sp-lcap">ROCE</span></div>
            <div className="r big">{booting ? <span className="sp-skel" style={{ display: "inline-block", width: 34, height: 20 }} /> : count.toLocaleString("en-IN")}<span className="sp-lcap">{count === 1 ? "company" : "companies"}</span></div>
        </div>
    );

    const header = (
        <div className="sp-bar">
            <div className="sp-tabs" role="tablist" aria-label="Screener">
                <button className="sp-tab" role="tab" aria-selected={view === "discover"} onClick={() => { setView("discover"); top(); }}>Discover</button>
                <button className="sp-tab" role="tab" aria-selected={view === "mine"} onClick={() => { setView("mine"); top(); }}>My screens{mine.length ? <i>{mine.length}</i> : null}</button>
                {run && <button className="sp-tab" role="tab" aria-selected={view === "run"} onClick={() => setView("run")}>{run.name}</button>}
            </div>
            <button className="sp-btn sm" onClick={() => newScreen()}>{Icon.plus} New screen</button>
        </div>
    );

    /* ─────────────────────────────── DISCOVER ─────────────────────────────── */
    const discover = () => (
        <>
            <div className="sp-hero">
                <h1 className="sp-h1">{pulse ? `Screen ${pulse.n.toLocaleString("en-IN")} companies in one line` : "Screen every company in one line"}</h1>
                <div className="sp-qline">
                    <QueryBox hero value={heroText} onChange={v => { setHeroText(v); setHeroErr(""); }} onRun={() => runHero()} tk={tk} placeholder="roce > 20 and debt_eq < 0.5 and pe < 30" />
                    <div className="sp-qend">
                        <div className="sp-qcount" aria-live="polite">{heroParsed && <><b>{heroParsed.n.toLocaleString("en-IN")}</b>{heroParsed.complete ? "match" : "so far"}</>}</div>
                        <button className="sp-btn pri" style={{ height: 40 }} disabled={!heroText.trim()} onClick={() => runHero()}>Run screen</button>
                    </div>
                </div>
                <div className="sp-eg">
                    {heroErr ? <span role="alert" style={{ color: "var(--neg)" }}>{heroErr}. Join conditions with “and”, for example roe &gt; 15 and pe &lt; 25.</span> : <>
                        <span>Try</span>
                        {[["Cheap and growing", "pe < 20 and sales_cagr_3y > 15 and roce > 15"], ["Cheaper than its industry", "pe < 0.7 * industry_pe_median and roe > 15 and market_cap_cr > 1000"], ["Funds buying an uptrend", "trend in (stage2) and inst_change_qoq > 1 and rs_rating > 70"]].map(([l, q]) =>
                            <button key={l} onClick={() => { setHeroText(q); setHeroErr(""); }}>{l}</button>)}
                    </>}
                </div>
            </div>

            <div className="sp-mkt">
                <div className="sp-stage" aria-label="Companies by trend stage">
                    {pulse ? (pulse.staged ? Object.entries(pulse.stages).map(([k, n]) => (
                        <button key={k} style={{ flex: `${Math.max(1, n)} 1 0` }} data-tip={`Open ${STAGE_LABEL[k].replace(" · ", ": ").toLowerCase()} stocks`}
                            onClick={() => openRun({ kind: "draft", id: "draft_" + k, name: `${STAGE_LABEL[k].split(" · ")[1]} stage`, filters: [newFilter("trend", { op: "in", vals: [k] })], sort: ["rs_rating", false], preset: "technical" })}>
                            <i style={{ background: stageColor(tk, k) }} /><span><b>{n.toLocaleString("en-IN")}</b>{STAGE_LABEL[k].split(" · ")[1]}</span>
                        </button>
                    )) : <span className="sp-quiet">Trend stages aren't available yet</span>) : <div className="sp-skel" style={{ flex: 1, height: 8 }} />}
                </div>
                <button className="sp-fact" onClick={() => openRun({ kind: "draft", id: "draft_debtfree", name: "Debt-free companies", filters: [newFilter("is_debt_free", { op: "is", val: true })], preset: "health" })}>
                    <b>{pulse ? pulse.debtFree.toLocaleString("en-IN") : "–"}</b><span>debt-free companies</span></button>
                <div className="sp-fact"><b>{pulse?.pe != null ? pulse.pe.toFixed(1) : "–"}</b><span>median P/E above ₹5,000 Cr</span></div>
                <div className="sp-fact"><b>{pulse ? fmtDate(pulse.asOf).replace(/ \d{4}$/, "") : "–"}</b><span>latest closing prices</span></div>
            </div>

            <div className="sp-led-nav" role="group" aria-label="Scanner type">
                {CATEGORIES.map(c => <button key={c.id} className="sp-tab" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.label}</button>)}
            </div>
            {CATEGORIES.filter(c => c.id !== "all" && (cat === "all" || cat === c.id)).map(c => (
                <section key={c.id} className="sp-led">
                    <div className="sp-led-h"><div><h2><i style={{ background: catColor(tk, c.id) }} />{c.label}</h2><p>{CAT_NOTE[c.id]}</p></div></div>
                    <div>{gallery.filter(g => g.s.cat === c.id).map(({ s, count, top: tops, pe, roce }) => ledgerRow({ key: s.id, name: s.name, sub: s.thesis, count, tops, pe, roce, onOpen: () => openScanner(s) }))}</div>
                </section>
            ))}
        </>
    );

    /* ─────────────────────────────── MY SCREENS ─────────────────────────────── */
    const myScreens = () => (
        <>
            <div className="sp-title" style={{ marginBottom: 14 }}><div><h1>My screens</h1>
                <p>{syncing ? "Syncing your screens…" : uid ? "Saved to your account, so they're on every device you use." : "Saved on this device only. Log in to keep them on every device."}</p></div></div>
            {mine.length === 0 ? (
                <div className="sp-panel sp-empty">
                    <h2>No saved screens yet</h2>
                    <p>Open a scanner in Discover, change it to suit you and choose “Save as my screen”. Or start with an empty one.</p>
                    <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                        <button className="sp-btn" onClick={() => setView("discover")}>Browse scanners</button>
                        <button className="sp-btn pri" onClick={() => newScreen()}>New screen</button>
                    </div>
                </div>
            ) : (
                <div style={{ borderTop: "1px solid var(--bd)", paddingTop: 6 }}>
                    {myRows.map(({ s, act, count, pe, roce }) => ledgerRow({
                        key: s.id, name: s.name, sub: act.length ? act.slice(0, 5).map(describeFilter).join(", ") + (act.length > 5 ? ` and ${act.length - 5} more` : "") : "No filters yet",
                        count, tops: [], pe, roce, onOpen: () => openMine(s),
                        extra: <span style={{ marginLeft: "auto" }}><button onClick={e => { e.stopPropagation(); if (window.confirm(`Delete “${s.name}”?`)) deleteMine(s.id); }}>Delete</button></span>,
                    }))}
                </div>
            )}
        </>
    );

    /* ─────────────────────────────── RUN ─────────────────────────────── */
    const runView = () => {
        const isTechno = run.kind === "techno";
        const note = run.kind === "scanner" ? run.scanner?.thesis : run.kind === "mine" ? (syncing ? "Syncing…" : "Changes save automatically.") : isTechno
            ? `Fundamentals for the ${tickerFilter?.size || 0} stocks from ${technoFundaLabel || "your technical scan"}. Add filters to narrow them down.` : "Not saved yet.";
        const searching = search.trim();
        return (
            <>
                <div className="sp-title">
                    <div style={{ flex: "1 1 320px", minWidth: 0 }}>
                        {naming ? (
                            <form onSubmit={e => { e.preventDefault(); saveAsMine(nameDraft); }} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                <input className="sp-input" autoFocus value={nameDraft} onChange={e => setNameDraft(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setNaming(false); }} placeholder="Name this screen" aria-label="Screen name"
                                    style={{ fontSize: 15, fontWeight: 600, width: narrow ? "100%" : 340, height: 38 }} />
                                <button className="sp-btn pri" type="submit" disabled={!nameDraft.trim()}>Save</button>
                                <button className="sp-btn ghost" type="button" onClick={() => setNaming(false)}>Cancel</button>
                            </form>
                        ) : run.kind === "mine" ? <input className="name" value={run.name} onChange={e => updateRun({ name: e.target.value })} aria-label="Screen name" />
                            : <h1>{run.name}{run.dirty && run.kind === "scanner" && <span style={{ fontSize: 13, letterSpacing: 0, color: "var(--amber)", fontWeight: 500, marginLeft: 10 }}>Edited</span>}</h1>}
                        {!naming && <p>{note}</p>}
                    </div>
                    {!naming && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {isTechno && onBack && <button className="sp-btn" onClick={onBack}>{Icon.back} Back to scan</button>}
                        {isTechno && onClearTickerFilter && <button className="sp-btn ghost" onClick={onClearTickerFilter}>Clear scan</button>}
                        {run.kind === "mine" && <button className="sp-btn danger" onClick={() => { if (window.confirm(`Delete “${run.name}”?`)) deleteMine(run.id); }}>{Icon.trash} Delete</button>}
                        {run.kind === "mine" && <button className="sp-btn" onClick={duplicate}>{Icon.copy} Duplicate</button>}
                        <button className="sp-btn" onClick={exportCsv} disabled={!results.length}>{Icon.download} Export CSV</button>
                        {run.kind !== "mine" && <button className="sp-btn pri" onClick={() => { setNameDraft(run.kind === "draft" && run.name === "Untitled screen" ? "" : run.name); setNaming(true); }}>Save as my screen</button>}
                    </div>}
                </div>

                <div className="sp-panel">
                    <Funnel steps={funnel.steps} start={universe.length} universeLabel={universeLabel} tightId={funnel.tightId} editing={editing} onEdit={editFilter} onRemove={removeFilter} onAdd={() => addFilter(["roe", "pe", "sales_cagr_3y", "debt_eq"].find(c => !filters.some(f => f.col === c)) || "roce")} />
                    {editing && (
                        <div className="sp-ed">
                            <div className="sp-ed-h">
                                <div className="sp-seg">
                                    <button aria-pressed={mode === "visual"} onClick={() => setMode("visual")}>{Icon.sliders} Filters</button>
                                    <button aria-pressed={mode === "query"} onClick={() => { setQueryText(filtersToQuery(filters)); setQueryErr(""); setMode("query"); }}>{Icon.code} Query</button>
                                </div>
                                <div style={{ display: "flex", gap: 6 }}>
                                    {filters.length > 0 && mode === "visual" && <button className="sp-btn ghost sm" onClick={() => updateRun({ filters: [] })}>Clear all</button>}
                                    <button className="sp-btn sm" onClick={() => { setEditing(false); setLitId(null); }}>Done</button>
                                </div>
                            </div>
                            {mode === "visual" ? (
                                <div>
                                    {filters.length === 0 && <div style={{ padding: "10px 16px 14px", color: "var(--sub)" }}>No filters, so every company in the starting group is listed.</div>}
                                    {filters.map(f => <FilterRow key={f.id} f={f} lit={litId === f.id} tk={tk} narrow={narrow} universe={universe} stats={stats} textOptions={textOptions} onChange={p => setFilter(f.id, p)} onRemove={() => removeFilter(f.id)} />)}
                                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", padding: "8px 16px 14px" }}>
                                        <span style={{ fontSize: 12.5, color: "var(--mut)", marginRight: 4 }}>Add</span>
                                        {["pe", "sales_cagr_3y", "debt_eq", "promoter_pct", "rs_rating", "trend", "red_flags", "roe"].filter(c => !filters.some(f => f.col === c)).slice(0, 6).map(c => <button key={c} className="sp-opt" onClick={() => addFilter(c)}>{METRIC[c].label}</button>)}
                                        <button className="sp-opt" onClick={() => addFilter("roce")}>Another metric…</button>
                                    </div>
                                </div>
                            ) : (
                                <div style={{ padding: "8px 16px 16px" }}>
                                    <QueryBox value={queryText} onChange={v => { setQueryText(v); setQueryErr(""); }} onRun={applyQuery} tk={tk} autoFocus placeholder={"roce > 20 AND sales_cagr_3y > 15\nAND pe < 0.8 * industry_pe_median\nAND trend in (stage2)"} />
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, marginTop: 10, flexWrap: "wrap" }}>
                                        <div role={queryErr ? "alert" : undefined} style={{ flex: "1 1 300px", fontSize: 12.5, color: queryErr ? "var(--neg)" : "var(--sub)", lineHeight: 1.5 }}>
                                            {queryErr || "Join conditions with AND. You can use > < >= <= = !=, between 5 and 20, in (…), is true, has (…) and hasnot (…). Ctrl or ⌘ + Enter runs it."}
                                        </div>
                                        <button className="sp-btn pri" onClick={applyQuery}>Run screen</button>
                                    </div>
                                </div>
                            )}
                            <div className="sp-uni">
                                <span style={{ fontSize: 12.5, color: "var(--sub)", marginRight: 2 }}>Starting from</span>
                                {!isTechno && <div className="sp-seg">
                                    <button aria-pressed={uni.set === "all"} onClick={() => setUni({ ...uni, set: "all" })}>All companies</button>
                                    <button aria-pressed={uni.set === "n500"} onClick={() => setUni({ ...uni, set: "n500" })} disabled={!n500?.size}>Nifty 500</button>
                                </div>}
                                <select className="sp-select" value={uni.cap} onChange={e => setUni({ ...uni, cap: e.target.value })} aria-label="Market cap">
                                    {CAP_BUCKETS.map(b => <option key={b.id} value={b.id}>{b.label.replace(" · ", ", ")}</option>)}
                                </select>
                                <select className="sp-select" value="" onChange={e => e.target.value && setUni({ ...uni, sectors: [...uni.sectors, e.target.value] })} aria-label="Sector" style={{ maxWidth: 200 }}>
                                    <option value="">{uni.sectors.length ? "Add a sector…" : "All sectors"}</option>
                                    {sectors.filter(s => !uni.sectors.includes(s)).map(s => <option key={s} value={s}>{s}</option>)}
                                </select>
                                {uni.sectors.map(s => <button key={s} className="sp-opt" aria-pressed="true" aria-label={`Remove ${s}`} onClick={() => setUni({ ...uni, sectors: uni.sectors.filter(x => x !== s) })}>{s} ×</button>)}
                                <label style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--sub)", cursor: "pointer" }}>
                                    <input type="checkbox" checked={uni.exFin} onChange={e => setUni({ ...uni, exFin: e.target.checked })} style={{ accentColor: tk.accent }} />
                                    Exclude banks and NBFCs
                                </label>
                            </div>
                        </div>
                    )}
                </div>

                <div ref={sentinel} style={{ height: 1, marginTop: 15 }} />
                <div className="sp-res" ref={resRef} style={{ marginTop: 0 }}>
                    <div className="sp-top" data-stuck={stuck}>
                        <div className="sp-tools">
                            <div className="cnt"><b>{booting ? "…" : results.length.toLocaleString("en-IN")}</b>{results.length === 1 ? "company" : "companies"}{results.length > 0 && !narrow && <span className="sp-quiet">, {fmtCr(totalMcap)} in all</span>}</div>
                            <div className="sp-tabs" role="group" aria-label="Column set">
                                {customCols && <button className="sp-tab" aria-pressed="true">Custom</button>}
                                {PRESETS.map(p => <button key={p.id} className="sp-tab" aria-pressed={!customCols && run.preset === p.id} onClick={() => setPreset(p.id)}>{p.label}</button>)}
                            </div>
                            <div className="act">
                                <div className="sp-find"><span>{Icon.search}</span>
                                    <input className="sp-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Find a company" aria-label="Find in results" style={{ paddingLeft: 31, width: 170, height: 32 }} /></div>
                                {narrow ? (
                                    <select className="sp-select" style={{ height: 32, maxWidth: 150 }} value={run.sort?.[0]} onChange={e => setSort(e.target.value)} aria-label="Sort by">
                                        {[...new Set([run.sort?.[0], ...cols])].filter(c => METRIC[c]).map(c => <option key={c} value={c}>{METRIC[c].label}</option>)}
                                    </select>
                                ) : <button className="sp-btn sm sq" aria-pressed={dense} onClick={toggleDense} aria-label="Compact rows" data-tip={dense ? "Roomier rows" : "Compact rows"}>{Icon.rows}</button>}
                                {narrow && <button className="sp-btn sm sq" onClick={() => setSort(run.sort?.[0])} aria-label={run.sort?.[1] ? "Lowest first" : "Highest first"}>{run.sort?.[1] ? "↑" : "↓"}</button>}
                                <button className="sp-btn sm sq" onClick={() => setShowCols(true)} aria-expanded={showCols} aria-label="Choose columns" data-tip="Choose columns">{Icon.cols}</button>
                                <button className="sp-btn sm sq" onClick={() => reload(true)} disabled={loading} aria-label="Refresh data" data-tip={loading ? "Refreshing…" : `Refresh data, updated ${agoText}`}>{Icon.refresh}</button>
                                {showCols && <ColumnPicker cols={customCols || PRESET[run.preset]?.cols || []} setCols={setColsPersist} onClose={() => setShowCols(false)} tk={tk} />}
                            </div>
                        </div>
                        {hasTable && !narrow && <TableHead side={side} cols={cols} filterCols={filterCols} sort={run.sort || ["market_cap_cr", false]} onSort={setSort} medians={medians} total={results.length} width={width} />}
                    </div>

                    {booting ? (
                        <div style={{ padding: 18, display: "grid", gap: 14 }}>{Array.from({ length: 10 }).map((_, i) => <div key={i} className="sp-skel" style={{ height: 28 }} />)}</div>
                    ) : results.length === 0 ? (
                        <div className="sp-empty">
                            {searching && funnel.end > 0 ? <>
                                <h2>“{searching}” isn't in this screen</h2>
                                <p>The {funnel.end.toLocaleString("en-IN")} companies that pass your filters don't include it.</p>
                                <button className="sp-btn" onClick={() => setSearch("")}>Clear search</button>
                            </> : rescue.length ? <>
                                <h2>No company passes every filter</h2>
                                <p>Removing any one of these brings some back.</p>
                                <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                                    {rescue.map(({ f, n }) => <button key={f.id} className="sp-btn" onClick={() => removeFilter(f.id)}>Remove {describeFilter(f)} <b style={{ color: "var(--ac)" }}>{n.toLocaleString("en-IN")}</b></button>)}
                                </div>
                            </> : <>
                                <h2>No company matches</h2>
                                <p>Several filters are each too strict here. Loosen a couple of them, or widen the group you start from.</p>
                                <button className="sp-btn" onClick={() => { setMode("visual"); setEditing(true); top(); }}>Edit filters</button>
                            </>}
                        </div>
                    ) : narrow ? <MobileRows rows={slice} cols={cols} tk={tk} openTicker={openTicker} />
                        : <TableBody side={side} rows={slice} cols={cols} sort={run.sort || ["market_cap_cr", false]} tk={tk} openTicker={openTicker} start={(pageNow - 1) * perPage} dense={dense} width={width} />}

                    {results.length > 0 && !booting && (
                        <div className="sp-dock" data-stuck={docked}>
                            {!narrow && side.over && <div className="sp-xbar" ref={side.bar} onScroll={side.sync} tabIndex={-1} aria-hidden="true"><div style={{ width }} /></div>}
                            <Pager page={pageNow} pages={pages} setPage={goPage} perPage={perPage} setPerPage={n => { setPerPage(n); goPage(1); }} total={results.length} narrow={narrow} />
                        </div>
                    )}
                </div>
                <div ref={endSentinel} style={{ height: 1 }} />
                <p style={{ fontSize: 12.5, color: "var(--mut)", margin: "13px 0 0", lineHeight: 1.6, maxWidth: "100ch" }}>
                    <i className="sp-dot" />marks a column you filter on. Figures come from the latest filings. Banks, NBFCs and insurers show a dash for ratios that don't apply to lenders.
                </p>
            </>
        );
    };

    return (
        <div className="sp" ref={rootRef} onScroll={e => { if (e.target === rootRef.current) scrollPos.current = e.currentTarget.scrollTop; }}>
            <Styles tk={tk} />
            <div className={`sp-wrap${view === "run" ? "" : " mid"}`}>
                {header}
                {err && rows.length > 0 && <div role="status" style={{ marginBottom: 16, color: "var(--amber)", fontSize: 13 }}>Couldn't refresh the data, so this is from {agoText}. <button className="sp-link" onClick={() => reload(true)}>Try again</button></div>}
                {err && !rows.length ? (
                    <div className="sp-panel sp-empty">
                        <h2>Stock data didn't load</h2>
                        <p>{err}. Check your connection, then try again.</p>
                        <button className="sp-btn pri" onClick={() => reload(true)}>Try again</button>
                    </div>
                ) : view === "mine" ? myScreens() : view === "run" && run ? runView() : discover()}
            </div>
            <Tooltip rootRef={rootRef} tk={tk} />
            {toast && <div role="status" style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "var(--tx)", color: "var(--bg)", padding: "10px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 100 }}>{toast}</div>}
        </div>
    );
}
