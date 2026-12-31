// TechScreens.jsx — TechEdge › Screens
//
//   • Overview — where today's setups sit in the price cycle, every screen in one ledger, and the
//                stocks that turn up on the most screens.
//   • A screen — results table that scrolls with the page: toolbar, headings and medians stay pinned.
//
// Every screen is one entry in SCREENS below. To add one: add its table to TABLES, then an entry here.
// Look, tooltips, paging and sideways scrolling are shared with ScreenerPro.jsx.
//
//   <TechScreens T industryMap onTechnoFundaScan />

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useContext, useSyncExternalStore } from "react";
import { OpenTickerContext, openTickerFromEvent, canHoverPointer } from "./StockDashboard";
import { ChartPreviewPopover, prefetchWeeklyCharts } from "./ChartPreviewPopover";
import { makeTokens, buildCss, useNarrow, useOutside, useSideScroll, Tooltip, Pager, titleCase, Icon, Dash, fmtValue } from "./ScreenerPro";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/* ════════════════════════════════════════════════════════════════════════════
   1. TABLES — one pre-computed Supabase table per screen, refreshed after the close
   ════════════════════════════════════════════════════════════════════════════ */

const TABLES = {
    rsRatingLeaders: ["rs_rating_leaders", "order=rs_rating.desc.nullslast&limit=1000"],
    rsImproving: ["rs_improving", "order=rs_change_2w.desc.nullslast&limit=1000"],
    powerTrend: ["power_trend", "order=rs_rating.desc.nullslast&limit=1000"],
    stage2Early: ["stage2_early", "order=rs_rating.desc.nullslast&limit=1000"],
    adxDi: ["adx_di_screen", "order=di_spread.desc.nullslast&limit=1000"],
    rsiMomentum: ["rsi_momentum_screen", "order=rsi_change_5d.desc.nullslast&limit=1000"],
    volumeMomentum: ["volume_momentum_screen", "order=cmf_change_5d.desc.nullslast&limit=1000"],
    volumeBreakout: ["volume_breakout", "order=rel_vol.desc.nullslast&limit=1000"],
    high52wBreakout: ["high_52w_breakout", "order=rel_vol.desc.nullslast&limit=1000"],
    pivotBreakout: ["pivot_breakout", "order=breakout_pct.desc.nullslast&limit=2000"],
    freshBreakout: ["fresh_breakout", "order=pct_from_pivot.desc.nullslast&limit=1000"],
    freshBreakoutWeekly: ["fresh_breakout_weekly", "order=pct_from_breakout.desc.nullslast&limit=1000"],
    multiyearBreakout: ["multiyear_high_breakout", "order=pct_from_high_3y.desc.nullslast&limit=1000"],
    multiyearHighSoon: ["multiyear_high_soon", "order=pct_to_high.desc.nullslast&limit=1000"],
    weeklyBreakoutSoon: ["weekly_breakout_soon", "order=pct_to_breakout.asc.nullslast&limit=1000"],
    freshGap: ["fresh_gap_breakout", "order=current_vs_breakout_pct.desc.nullslast&limit=1000"],
    gapTight: ["post_gap_tight_base", "order=breakout_score.desc.nullslast&limit=1000"],
    gapConsolidation: ["post_gap_consolidation", "order=breakout_score.desc.nullslast&limit=1000"],
    gapExtended: ["post_gap_extended", "order=breakout_score.desc.nullslast&limit=1000"],
    pb50dma: ["pullback_to_50dma", "order=rs_rating.desc.nullslast&limit=1000"],
    pivotRetest: ["pivot_retest", "order=pct_from_pivot.desc.nullslast&limit=2000"],
    pbShallow: ["shallow_pullback", "order=rs_rating.desc.nullslast&limit=1000"],
    pbWeekly: ["weekly_pullback", "order=rs_rating.desc.nullslast&limit=1000"],
    pbVolDryup: ["volume_dryup_pullback", "order=rs_rating.desc.nullslast&limit=1000"],
    multiyearPullback: ["multiyear_breakout_pullback", "order=pullback_from_breakout.desc.nullslast&limit=1000"],
    tightBase: ["leadership_tight_base", "order=range_20d_pct.asc.nullslast&limit=1000"],
    vcp: ["leadership_vcp", "order=vcp_score.desc.nullslast&limit=1000"],
    nearBreakout: ["leadership_near_breakout", "order=breakout_score.desc.nullslast&limit=1000"],
    weeklyTight: ["leadership_weekly_tight", "order=weekly_tight_score.desc.nullslast&limit=1000"],
    highTightFlag: ["leadership_high_tight_flag", "order=high_tight_flag_score.desc.nullslast&limit=1000"],
    minervini: ["minervini_screen", "passes_all=eq.true&order=rs_rating.desc&limit=500"],
    trend7of8: ["trend_template_7of8", "order=criteria_met.desc.nullslast,rs_rating.desc.nullslast&limit=1000"],
    weinstein: ["weinstein_stages", "market_cap_cr=gte.500&order=rs_rating.desc.nullslast&limit=2000"],
    morningStar: ["pattern_filters", "pattern=eq.MORNING_STAR&order=week_end.desc,detected_at.desc&limit=300"],
    bullishEngulfing: ["pattern_filters", "pattern=eq.BULLISH_ENGULFING&order=week_end.desc,detected_at.desc&limit=300"],
    hammer: ["pattern_filters", "pattern=eq.HAMMER&order=week_end.desc,detected_at.desc&limit=300"],
    stage4: ["stage4_downtrend", "order=bear_strength_score.desc.nullslast,distance_from_sma200.asc.nullslast&limit=1000"],
    freshBreakdown: ["fresh_breakdown", "order=bearish_score.desc.nullslast,breakdown_pct.asc.nullslast&limit=1000"],
    bearishTight: ["bearish_tight_base", "order=bearish_tight_score.desc.nullslast,distance_to_support_pct.asc.nullslast&limit=1000"],
};

/* ════════════════════════════════════════════════════════════════════════════
   2. COLUMNS — kind: how a value is shown. dir: 1 higher first, -1 lower first.
   ════════════════════════════════════════════════════════════════════════════ */

const C = (label, kind, dir = 1, desc = "") => ({ label, kind, dir, desc });
const COLS = {
    screens: C("On screens", "screens", 1, "How many of the bullish screens this stock is on. Hover a number to see which."),
    close: C("Price", "price", 1, "Latest close."),
    ret_3m: C("3M return", "chg"), ret_6m: C("6M return", "chg"), ret_12m: C("12M return", "chg"),
    rs_rating: C("RS rating", "rs", 1, "Strength against the whole market, 1 to 99."),
    rs_rating_current: C("RS rating", "rs", 1, "Strength against the whole market, 1 to 99."),
    rs_rating_1w: C("RS a week ago", "rs"), rs_rating_2w: C("RS 2 weeks ago", "rs"),
    rs_change_1w: C("RS change 1W", "snum0"), rs_change_2w: C("RS change 2W", "snum0"),
    rs_3m: C("RS 3M", "num2", 1, "Return relative to the index over 3 months. Above 1 is outperforming."),
    rs_6m: C("RS 6M", "num2", 1, "Return relative to the index over 6 months."), rs_12m: C("RS 12M", "num2", 1, "Return relative to the index over 12 months."),
    rel_volume: C("Rel. volume", "mult", 1, "Volume against its recent average."),
    vol_ratio: C("Volume ratio", "mult", -1, "Volume against its average. Low means sellers are absent."),
    market_cap_cr: C("Market cap", "cr"), volume: C("Volume", "vol"), volume_20ma: C("20D avg volume", "vol"),
    sma20: C("20 SMA", "price"), sma50: C("50 SMA", "price"), sma150: C("150 SMA", "price"), sma200: C("200 SMA", "price"),
    high_52w: C("52W high", "price"), pct_from_52w_high: C("From 52W high", "chg"), pct_from_52w_low: C("From 52W low", "chg"),
    trend: C("Trend stage", "text"), stage_label: C("Stage", "text"),
    adx: C("ADX (14)", "num1", 1, "Trend strength. Above 20 is trending."), di_plus: C("DI+", "num1"), di_minus: C("DI−", "num1", -1), di_spread: C("DI spread", "snum1", 1, "DI+ minus DI−. Wider means buyers are in control."),
    adx_change_5d: C("ADX change 5D", "snum1"), rsi: C("RSI (14)", "num1"), rsi_5d_ago: C("RSI 5D ago", "num1"), rsi_change_5d: C("RSI change 5D", "snum1"),
    obv_strength_20d: C("OBV strength 20D", "snum2"), cmf_21: C("CMF (21)", "snum2", 1, "Chaikin money flow. Above 0 is accumulation."), cmf_change_5d: C("CMF change 5D", "snum2"),
    pivot_high: C("Pivot high", "price"), pct_above_pivot: C("Above pivot", "chg2", -1, "How far price has moved past the pivot. Lower is earlier."),
    pct_from_pivot: C("From pivot", "chg2"), pivot_20d: C("20D pivot", "price"), distance_from_pivot_pct: C("From pivot", "chg2"),
    breakout_level: C("Breakout level", "price"), pct_from_breakout: C("From breakout", "chg2"), pct_to_breakout: C("To breakout", "chg2", -1, "Rise needed to reach the breakout level."),
    breakout_gap_pct: C("Gap size", "chg2"), weeks_since_breakout: C("Weeks since", "int", -1, "Weeks since the breakout."), base_range_8w_pct: C("8W range", "pct", -1),
    high_3y: C("3Y high", "price"), pct_from_high_3y: C("Above 3Y high", "chg2"),
    historical_high: C("Old high", "price", 1, "The multi-year high."), high_date: C("High set on", "date"), high_age_years: C("Age of high", "years", 1, "How long that high has stood."), pct_to_high: C("From old high", "chg2"),
    breakout_date: C("Broke out on", "date"), pullback_from_breakout: C("Pullback", "chg2", 1, "Move since the breakout."),
    pct_from_sma50: C("From 50 SMA", "chg2"), range_20d_pct: C("20D range", "pct", -1, "High to low over 20 days. Smaller is tighter."),
    range_recent_10d_pct: C("Last 10D range", "pct", -1), range_prior_10d_pct: C("Prior 10D range", "pct", -1), range_5d_pct: C("5D range", "pct", -1), range_3d_pct: C("3D range", "pct", -1),
    volume_contraction_pct: C("Volume change", "chg", -1, "Recent volume against the earlier part of the base. Negative means drying up."), volume_change_pct: C("Volume change", "chg", -1),
    range_4w_pct: C("4W range", "pct", -1), range_prior_2w_pct: C("Prior 2W range", "pct", -1), range_recent_2w_pct: C("Last 2W range", "pct", -1),
    vcp_score: C("VCP score", "int"), breakout_score: C("Setup score", "int"), weekly_tight_score: C("Tightness score", "int"), high_tight_flag_score: C("Flag score", "int"),
    advance_pct: C("Prior advance", "chg"), drawdown_from_flag_high_pct: C("Off flag high", "chg"), consolidation_range_pct: C("Flag range", "pct", -1),
    criteria_met: C("Criteria met", "of8"), mansfield_rs: C("Mansfield RS", "snum2"), mansfield_rs_slope: C("Mansfield slope", "snum2"),
    distance_from_sma50: C("From 50 SMA", "chg", -1), distance_from_sma200: C("From 200 SMA", "chg", -1), bear_strength_score: C("Bear score", "int"),
    previous_20d_low: C("20D low", "price"), breakdown_pct: C("Below low", "chg2", -1), bearish_score: C("Bear score", "int"),
    breakdown_level: C("Support", "price"), distance_to_support_pct: C("To support", "chg2", -1), setup_status: C("Status", "status"), base_range_pct: C("Base range", "pct", -1), bearish_tight_score: C("Bear score", "int"),
    week_end: C("Week ending", "date"),
};
const PERFORMANCE = ["close", "ret_3m", "ret_6m", "ret_12m", "rs_rating", "rs_3m", "rs_6m", "rs_12m", "pct_from_52w_high", "pct_from_52w_low"];
const TREND = ["close", "trend", "sma50", "sma150", "sma200", "high_52w", "pct_from_52w_high", "rel_volume", "market_cap_cr"];

/* ════════════════════════════════════════════════════════════════════════════
   3. SCREENS
   sort: [column, ascending] · sortAbs: closest to zero first · cols: what the setup is judged on
   ════════════════════════════════════════════════════════════════════════════ */

const CATS = [
    { id: "leaders", name: "Market leaders", note: "The strongest stocks, and the ones getting stronger.", hue: 222, phase: "trend" },
    { id: "momentum", name: "Momentum", note: "Trend strength, RSI and volume flow all rising.", hue: 322, phase: "trend" },
    { id: "breakouts", name: "Breakouts", note: "Clearing resistance, or about to.", hue: 158, phase: "breakout" },
    { id: "gaps", name: "Gaps", note: "Gapped above a weekly breakout level, and what happened next.", hue: 199, phase: "breakout" },
    { id: "pullbacks", name: "Pullbacks", note: "Leaders resting at support.", hue: 36, phase: "pullback" },
    { id: "bases", name: "Tight bases", note: "Quiet, narrow ranges before a move.", hue: 176, phase: "base" },
    { id: "legends", name: "Legends", note: "Minervini's Trend Template and Weinstein's stages.", hue: 250, phase: "trend" },
    { id: "patterns", name: "Chart patterns", note: "Reversal candles on the weekly chart.", hue: 280, phase: null },
    { id: "bearish", name: "Bearish", note: "Downtrends and breakdowns.", hue: 356, phase: "breakdown", bear: true },
];
const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));
const PHASES = [
    { id: "base", name: "Basing" }, { id: "breakout", name: "Breaking out" }, { id: "trend", name: "Trending" },
    { id: "pullback", name: "Pulling back" }, { id: "breakdown", name: "Breaking down" },
];

const by = tf => r => r.pivot_type === tf;
const gapMap = r => ({ close: r.current_price, pct_from_breakout: r.current_vs_breakout_pct, rel_volume: r.current_volume_ratio_10w });
const GAP_COLS = ["pct_from_breakout", "breakout_gap_pct", "weeks_since_breakout", "base_range_8w_pct", "rel_volume", "rs_rating", "ret_3m"];
const PIVOTS = ["10D", "20D", "10W", "20W"];

const SCREENS = [
    { id: "ml-rsrating", cat: "leaders", title: "RS Rating Leaders", sum: "The market's strongest stocks relative to everything else.", rule: "RS rating above 90.", table: "rsRatingLeaders", sort: ["rs_rating", false], cols: ["rs_rating", "ret_3m", "ret_6m", "ret_12m", "rel_volume", "market_cap_cr"] },
    { id: "ml-rsimproving", cat: "leaders", title: "RS Improving", sum: "Relative strength is climbing week over week.", rule: "RS rating today is above a week ago, which is above two weeks ago.", table: "rsImproving", sort: ["rs_change_2w", false], cols: ["rs_rating_current", "rs_rating_1w", "rs_rating_2w", "rs_change_1w", "rs_change_2w", "rel_volume", "ret_3m"] },
    { id: "ml-powertrend", cat: "leaders", title: "Power Trend", sum: "Strong uptrend, rising strength and a positive 3-month return.", rule: "Close > 50 SMA > 150 SMA > 200 SMA, RS rating above 80 and rising against one and two weeks ago, positive 3M return.", table: "powerTrend", sort: ["rs_rating", false], cols: ["rs_rating", "rs_change_2w", "ret_3m", "ret_6m", "ret_12m", "pct_from_52w_high", "rel_volume"] },
    { id: "ml-stage2early", cat: "leaders", title: "Stage 2 Early", sum: "Fresh uptrends with relative strength building.", rule: "Close > 50 SMA > 150 SMA, 150 SMA at or above 200 SMA, RS rating above 50 and improving against one and two weeks ago.", table: "stage2Early", sort: ["rs_rating", false], cols: ["rs_rating", "rs_change_2w", "ret_3m", "ret_6m", "pct_from_52w_high", "rel_volume", "market_cap_cr"] },

    { id: "ml-adxdi", cat: "momentum", title: "ADX/DI Momentum", sum: "Strong, rising trend with buyers in control, near highs.", rule: "ADX (14) above 20 and rising, DI+ above DI− by 5 or more and rising, Stage 2 trend, RS rating above 75 or not available, within 15% of the 52-week high, relative volume above 1, market cap above ₹500 Cr.", table: "adxDi", sort: ["di_spread", false], cols: ["adx", "di_plus", "di_minus", "di_spread", "adx_change_5d", "rs_rating", "rel_volume", "market_cap_cr"] },
    { id: "ml-rsimomentum", cat: "momentum", title: "RSI Momentum", sum: "Healthy, rising momentum close to 52-week highs.", rule: "RSI (14) between 55 and 75 and above its level 5 sessions ago, Stage 2 trend, RS rating above 75 or not available, within 15% of the 52-week high, relative volume above 1, market cap above ₹500 Cr.", table: "rsiMomentum", sort: ["rsi_change_5d", false], cols: ["rsi", "rsi_5d_ago", "rsi_change_5d", "rs_rating", "rel_volume", "market_cap_cr"] },
    { id: "mom-volumemomentum", cat: "momentum", title: "Volume Momentum", sum: "Volume flow rising into strength.", rule: "On-balance volume strong over 20 sessions and rising over 5, with Chaikin money flow (21) trending up.", table: "volumeMomentum", sort: ["cmf_change_5d", false], cols: ["cmf_21", "cmf_change_5d", "obv_strength_20d", "rs_rating", "rel_volume", "market_cap_cr"] },

    { id: "bo-vol", cat: "breakouts", title: "Volume Breakout", sum: "Breaking out on about twice normal volume in an uptrend.", rule: "Price breakout on 2× average volume with a Stage 2 trend.", table: "volumeBreakout", sort: ["rel_volume", false], cols: ["rel_volume", "rs_rating", "pct_from_52w_high", "ret_3m", "market_cap_cr"] },
    { id: "bo-52w", cat: "breakouts", title: "52W High Breakout", sum: "Within 7% of the 52-week high with volume and strength.", rule: "Close at 93% or more of the 52-week high, Stage 2 trend, expanding volume, RS rating 80 or more.", table: "high52wBreakout", map: r => ({ pct_from_52w_low: r.low_52w > 0 && r.close != null ? (r.close / r.low_52w - 1) * 100 : null }), sort: ["pct_from_52w_high", false], cols: ["pct_from_52w_high", "pct_from_52w_low", "rel_volume", "rs_rating", "ret_3m"] },
    { id: "bo-pivot", cat: "breakouts", title: "Pivot Breakout", sum: "Closing above a recent pivot high.", rule: "Close above the chosen pivot high with a Stage 2 trend (50 SMA > 150 SMA > 200 SMA).", table: "pivotBreakout", tf: "10W", map: r => ({ close: r.price, pivot_high: r.pivot, pct_above_pivot: r.breakout_pct }), sort: ["pct_above_pivot", true], cols: ["pivot_high", "pct_above_pivot", "rel_volume", "rs_rating", "ret_3m"] },
    { id: "bo-fresh", cat: "breakouts", title: "Fresh Breakout", sum: "Just cleared its 20-day high on heavy volume.", rule: "Close above the 20-day pivot high but within 3% of it, relative volume 1.5 or more, 50 SMA > 150 SMA > 200 SMA, RS rating 70 or more.", table: "freshBreakout", map: r => ({ pivot_high: r.pivot_high_20d }), sort: ["pct_from_pivot", true], cols: ["pivot_high", "pct_from_pivot", "rel_volume", "rs_rating", "pct_from_52w_high", "ret_3m"] },
    { id: "bo-fresh-weekly", cat: "breakouts", title: "Fresh Breakout", weekly: true, sum: "Weekly close just broke above its breakout level.", rule: "Weekly close above the prior weekly breakout level on raised weekly volume.", table: "freshBreakoutWeekly", map: r => ({ rel_volume: r.weekly_rel_volume }), sort: ["pct_from_breakout", false], cols: ["breakout_level", "pct_from_breakout", "rel_volume", "rs_rating", "pct_from_52w_high", "ret_3m"] },
    { id: "bo-multiyear", cat: "breakouts", title: "Multiyear High Breakout", sum: "Breaking above its 3-year high.", rule: "Close above the highest price of the past 3 years.", table: "multiyearBreakout", sort: ["pct_from_high_3y", false], cols: ["high_3y", "pct_from_high_3y", "rel_volume", "rs_rating", "ret_3m", "ret_12m"] },
    { id: "bo-multiyear-soon", cat: "breakouts", title: "Multiyear High Soon", sum: "Closing in on a multi-year high.", rule: "Below a multi-year high and approaching it, closest first.", table: "multiyearHighSoon", sort: ["pct_to_high", false], cols: ["historical_high", "pct_to_high", "high_age_years", "high_date", "rs_rating", "rel_volume", "ret_3m", "market_cap_cr"] },
    { id: "bo-weekly-breakout-soon", cat: "breakouts", title: "Weekly Breakout Soon", sum: "Weekly close nearing its resistance level.", rule: "Weekly close below weekly resistance and approaching it, closest first.", table: "weeklyBreakoutSoon", map: r => ({ close: r.weekly_close, breakout_level: r.weekly_resistance }), sort: ["pct_to_breakout", true], cols: ["breakout_level", "pct_to_breakout", "rs_rating", "rel_volume", "ret_3m", "market_cap_cr"] },

    { id: "gap-fresh-weekly", cat: "gaps", title: "Fresh Gap Breakout", weekly: true, sum: "Gapped above a prior weekly breakout level.", rule: "Weekly price gaps above a prior weekly breakout level with raised weekly volume.", table: "freshGap", map: gapMap, sort: ["pct_from_breakout", false], cols: GAP_COLS },
    { id: "gap-post-tight-base-weekly", cat: "gaps", title: "Post Breakout Tight Base", weekly: true, sum: "Holding tight above a recent gap breakout.", rule: "Gapped above a prior weekly breakout level and has held or tightened above it for several weeks.", table: "gapTight", map: gapMap, sort: ["pct_from_breakout", false], cols: GAP_COLS },
    { id: "gap-post-consolidation-weekly", cat: "gaps", title: "Post Breakout Consolidation", weekly: true, sum: "Consolidating above a recent gap breakout.", rule: "Gapped above a prior weekly breakout level and has consolidated above it since.", table: "gapConsolidation", map: gapMap, sort: ["pct_from_breakout", false], cols: GAP_COLS },
    { id: "gap-post-extended-weekly", cat: "gaps", title: "Post Breakout Extended", weekly: true, sum: "Has run well past a recent gap breakout.", rule: "Gapped above a prior weekly breakout level and has since run well beyond it.", table: "gapExtended", map: gapMap, sort: ["pct_from_breakout", false], cols: GAP_COLS },

    { id: "pb-50dma", cat: "pullbacks", title: "Pullback to 50 DMA", sum: "Leaders resting at their 50-day average.", rule: "Close within 3% of the 50 SMA, close and 50 SMA above the 200 SMA, RS rating 85 or more.", table: "pb50dma", map: r => ({ pct_from_sma50: r.pct_from_50dma }), sort: ["rs_rating", false], cols: ["pct_from_sma50", "sma50", "rs_rating", "rel_volume", "ret_3m"] },
    { id: "pb-pivotretest", cat: "pullbacks", title: "Pivot Retest", sum: "Pulling back to retest a breakout pivot.", rule: "Price back within 3% of the chosen pivot high, close > 50 SMA > 200 SMA, RS rating 85 or more.", table: "pivotRetest", tf: "20D", sort: ["pct_from_pivot", true], sortAbs: true, cols: ["pivot_high", "pct_from_pivot", "rs_rating", "rel_volume", "ret_3m"] },
    { id: "pb-shallow", cat: "pullbacks", title: "Shallow Pullback", sum: "Leaders dipping just below their 20-day pivot.", rule: "Close 0 to 5% below the 20-day pivot, RS rating 80 or more.", table: "pbShallow", map: r => ({ pivot_high: r.pivot_high_20d }), sort: ["rs_rating", false], cols: ["pivot_high", "pct_from_pivot", "rs_rating", "rel_volume", "ret_3m"] },
    { id: "pb-weekly", cat: "pullbacks", title: "Weekly Pullback", sum: "Healthy pullback on the weekly chart.", rule: "Close above 95% of the 10-week pivot high and above the 50 SMA, RS rating 75 or more.", table: "pbWeekly", map: r => ({ pivot_high: r.pivot_high_10w }), sort: ["rs_rating", false], cols: ["pivot_high", "pct_from_pivot", "rs_rating", "rel_volume", "ret_3m"] },
    { id: "pb-voldryup", cat: "pullbacks", title: "Volume Dry-up Pullback", sum: "Pullback near the 50-day on drying-up volume.", rule: "Pullback near the 50 SMA on below-average volume, RS rating 60 or more.", table: "pbVolDryup", map: r => ({ pct_from_sma50: r.pct_from_50dma, vol_ratio: r.rel_vol }), sort: ["rs_rating", false], cols: ["pct_from_sma50", "vol_ratio", "sma50", "rs_rating", "ret_3m"] },
    { id: "pb-multiyear", cat: "pullbacks", title: "Multiyear High + Pullback", sum: "Pullback after a multi-year-high breakout.", rule: "Broke out above a multi-year high, then pulled back from the breakout.", table: "multiyearPullback", map: r => ({ breakout_level: r.breakout_price, pct_from_52w_high: r.pct_to_high }), sort: ["pullback_from_breakout", false], cols: ["breakout_date", "breakout_level", "pullback_from_breakout", "historical_high", "pct_to_high", "high_age_years", "rs_rating", "rel_volume"] },

    { id: "tb-strict", cat: "bases", title: "Strict Tight Base", sum: "Strong stocks in a tight, quiet 20-day range.", rule: "RS rating above 80, Stage 2 trend, 20-day range of 10% or less, the last 10 days tighter than the 10 before, on falling volume.", table: "tightBase", sort: ["range_20d_pct", true], cols: ["range_20d_pct", "range_recent_10d_pct", "range_prior_10d_pct", "volume_contraction_pct", "rs_rating", "pct_from_52w_high"] },
    { id: "tb-vcp", cat: "bases", title: "Volatility Contraction", sum: "Price range and volume shrinking step by step.", rule: "Range contracts from 20 to 10 to 5 to 3 days with volume falling too. The VCP score ranks the tightest, driest setups.", table: "vcp", sort: ["vcp_score", false], cols: ["vcp_score", "range_20d_pct", "range_recent_10d_pct", "range_5d_pct", "range_3d_pct", "volume_contraction_pct", "rs_rating"] },
    { id: "tb-nearbo", cat: "bases", title: "Tight Near Breakout", sum: "Tight base sitting just below its breakout point.", rule: "Close > 50 SMA > 150 SMA > 200 SMA, RS rating above 80, 20-day range of 12% or less and tightening, close below but within 5% of the 20-day high, relative volume 0.8 or more, close at 90% or more of the 52-week high.", table: "nearBreakout", sort: ["breakout_score", false], cols: ["breakout_score", "pivot_20d", "distance_from_pivot_pct", "range_20d_pct", "range_recent_10d_pct", "rel_volume", "volume_change_pct", "rs_rating"] },
    { id: "tb-weekly", cat: "bases", title: "Weekly Tight Base", sum: "Tight and tightening weekly base in a strong uptrend.", rule: "Close > 50 SMA > 150 SMA > 200 SMA, RS rating above 80. On completed weekly bars: 4-week range of 15% or less, the last 2 weeks tighter than the 2 before, on falling volume. Close at 85% or more of the 52-week high.", table: "weeklyTight", sort: ["weekly_tight_score", false], cols: ["weekly_tight_score", "range_4w_pct", "range_prior_2w_pct", "range_recent_2w_pct", "volume_contraction_pct", "rs_rating", "pct_from_52w_high"] },
    { id: "tb-htf", cat: "bases", title: "High Tight Flag", sum: "Big run-up, shallow dip, then a tight flag.", rule: "An advance of 30% or more 21 to 60 sessions back, close at 85% or more of its peak, latest 20-day range of 15% or less and tightening on falling volume, Stage 2 trend, RS rating above 80, close at 85% or more of the 52-week high.", table: "highTightFlag", sort: ["high_tight_flag_score", false], cols: ["high_tight_flag_score", "advance_pct", "drawdown_from_flag_high_pct", "consolidation_range_pct", "range_recent_10d_pct", "volume_contraction_pct", "rs_rating"] },

    { id: "mv-trend", cat: "legends", title: "Trend Template — All 8 Criteria", sum: "Meets all 8 Minervini Trend Template criteria.", rule: "Price above the 150 and 200 SMA, 150 SMA above 200 SMA, 200 SMA rising for a month, 50 SMA above both, price above the 50 SMA, 30% or more above the 52-week low, within 25% of the 52-week high, RS rating 70 or more.", table: "minervini", map: r => ({ close: r.adj_close, high_52w: r.w52_high, pct_from_52w_high: r.w52_high > 0 ? (r.adj_close / r.w52_high - 1) * 100 : null, pct_from_52w_low: r.w52_low > 0 ? (r.adj_close / r.w52_low - 1) * 100 : null }), sort: ["rs_rating", false], cols: ["rs_rating", "pct_from_52w_high", "pct_from_52w_low", "ret_3m", "ret_6m", "ret_12m", "rel_volume"] },
    { id: "tt-7of8", cat: "legends", title: "Trend Template — 7 of 8", sum: "Meets 7 of the 8 Trend Template criteria.", rule: "Exactly 7 of the 8 Trend Template criteria. Stocks that meet all 8 are on the screen above.", table: "trend7of8", map: r => ({ pct_from_52w_low: r.pct_above_52w_low }), filter: r => r.criteria_met === 7, sort: ["rs_rating", false], cols: ["criteria_met", "rs_rating", "pct_from_52w_high", "pct_from_52w_low", "ret_3m", "ret_6m", "ret_12m", "rel_volume"] },
    { id: "weinstein-tier1", cat: "legends", title: "Weinstein Tier-I", sum: "Confirmed Stage 2 advances with improving strength.", rule: "Stage 2 with the 150 SMA rising, Mansfield RS above zero and still improving, RS rating 70 or more.", table: "weinstein", map: r => ({ close: r.adj_close }), filter: r => r.stage === 2 && r.sma150_direction === "rising" && r.mansfield_rs > 0 && r.mansfield_rs_slope > 0 && r.rs_rating >= 70, sort: ["rs_rating", false], cols: ["rs_rating", "mansfield_rs", "mansfield_rs_slope", "sma150", "breakout_level", "market_cap_cr"] },
    {
        id: "weinstein-tier2", cat: "legends", title: "Weinstein Tier-II", sum: "Near-breakout names heading into Stage 2.", rule: "Stage 1 or 2, from 8% below to 2% above the breakout level, RS rating 60 or more.", table: "weinstein",
        map: r => ({ close: r.adj_close, pct_to_breakout: r.breakout_level > 0 && r.adj_close > 0 ? (r.breakout_level / r.adj_close - 1) * 100 : null }),
        filter: r => (r.stage === 1 || r.stage === 2) && r.breakout_level > 0 && r.close >= r.breakout_level * 0.92 && r.close <= r.breakout_level * 1.02 && r.rs_rating >= 60,
        sort: ["pct_to_breakout", true], sortAbs: true, cols: ["breakout_level", "pct_to_breakout", "rs_rating", "mansfield_rs_slope", "stage_label", "market_cap_cr"],
    },

    { id: "cp-MORNING_STAR", cat: "patterns", title: "Morning Star", weekly: true, sum: "A down candle, a small undecided one, then a strong up candle.", rule: "Three-candle weekly reversal. Shows the latest detected week only.", table: "morningStar", latestWeek: true, sort: ["ret_3m", false], cols: ["week_end", "ret_3m", "ret_6m", "ret_12m", "rs_rating"] },
    { id: "cp-BULLISH_ENGULFING", cat: "patterns", title: "Bullish Engulfing", weekly: true, sum: "A down candle fully covered by the next up candle.", rule: "Two-candle weekly reversal. Shows the latest detected week only.", table: "bullishEngulfing", latestWeek: true, sort: ["ret_3m", false], cols: ["week_end", "ret_3m", "ret_6m", "ret_12m", "rs_rating"] },
    { id: "cp-HAMMER", cat: "patterns", title: "Hammer", weekly: true, sum: "A long lower wick: sellers pushed down, buyers pushed back.", rule: "Small body near the top of the weekly range with a long lower wick. Shows the latest detected week only.", table: "hammer", latestWeek: true, sort: ["ret_3m", false], cols: ["week_end", "ret_3m", "ret_6m", "ret_12m", "rs_rating"] },

    { id: "bs-stage4downtrend", cat: "bearish", title: "Stage 4 Downtrend", sum: "Below all key averages with weak relative strength.", rule: "Close below the 50, 150 and 200 SMA with weak relative strength, ranked by bear score and distance below the 200 SMA.", table: "stage4", sort: ["bear_strength_score", false], cols: ["bear_strength_score", "distance_from_sma50", "distance_from_sma200", "rs_rating", "mansfield_rs", "ret_3m"] },
    { id: "bs-freshbreakdown", cat: "bearish", title: "Fresh Breakdown", sum: "Just broke below the 20-day low on volume.", rule: "Close below the previous 20-day low with volume above its 20-day average.", table: "freshBreakdown", map: r => ({ volume_20ma: r.avg_volume_20d, rel_volume: r.volume_ratio }), sort: ["bearish_score", false], cols: ["bearish_score", "previous_20d_low", "breakdown_pct", "rel_volume", "rs_rating", "ret_3m", "market_cap_cr"] },
    { id: "bs-bearishtightbase", cat: "bearish", title: "Bearish Tight Base", sum: "Tight base sitting just above support.", rule: "Tight, low-volatility base just above support on falling volume, ranked by bear score and closeness to support.", table: "bearishTight", sort: ["bearish_tight_score", false], cols: ["bearish_tight_score", "breakdown_level", "distance_to_support_pct", "setup_status", "base_range_pct", "volume_contraction_pct", "rs_rating"] },
];
const SCREEN = Object.fromEntries(SCREENS.map(s => [s.id, s]));
const MOST = { id: "most", cat: null, title: "On the most screens", sum: "Stocks that turn up on two or more bullish screens, most first.", rule: "Counts every bullish screen on this page once per stock. Chart patterns and bearish screens aren't counted.", sort: ["screens", false], cols: ["rs_rating", "ret_3m", "ret_6m", "ret_12m", "rel_volume", "pct_from_52w_high", "market_cap_cr"] };
const fullTitle = s => s.title + (s.weekly && s.cat !== "patterns" ? " (Weekly)" : "");
// Names the Watchlist page uses when it links to a screen.
const WATCHLIST_NAME = { "RS Leader": "ml-rsrating", "Vol Breakout": "bo-vol", "52W High BO": "bo-52w", "Pivot BO": "bo-pivot", "Fresh BO": "bo-fresh", "Pullback 50DMA": "pb-50dma", "Shallow PB": "pb-shallow", "Weekly PB": "pb-weekly", "Vol Dry-up": "pb-voldryup" };
const findScreen = name => { const t = String(name || "").trim().toLowerCase(); return SCREENS.find(s => fullTitle(s).toLowerCase() === t)?.id || null; };

/* ════════════════════════════════════════════════════════════════════════════
   4. DATA — one store for every table: memory, then IndexedDB, then Supabase
   ════════════════════════════════════════════════════════════════════════════ */

const FRESH_MS = 30 * 60 * 1000;
const KEEP_MS = 4 * 24 * 60 * 60 * 1000; // older copies are shown instantly while fresh ones load
const DB = "te_techscreens";

const store = { tables: {}, version: 0, disk: null, loading: null, listeners: new Set(), sets: { nifty500: null, fo: null } };
let notifyTimer = 0;
const notify = () => { // several tables land together: redraw once
    if (notifyTimer) return;
    notifyTimer = setTimeout(() => { notifyTimer = 0; store.version++; store.listeners.forEach(f => f()); }, 60);
};
const subscribe = f => { store.listeners.add(f); return () => store.listeners.delete(f); };

function idb(mode, run) {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === "undefined") { reject(new Error("no indexedDB")); return; }
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
        rq.onerror = () => reject(rq.error);
        rq.onsuccess = () => {
            const db = rq.result, tx = db.transaction("kv", mode), r = run(tx.objectStore("kv"));
            tx.oncomplete = () => { db.close(); resolve(r.result); };
            tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
        };
    });
}
function readDisk() {
    if (!store.disk) store.disk = (async () => {
        try {
            // Caches from earlier versions: they filled localStorage's 5 MB and made other saves fail.
            Object.keys(localStorage).filter(k => /^te_scr_[a-z0-9]+_v1$/.test(k)).forEach(k => localStorage.removeItem(k));
            const saved = await idb("readonly", s => s.get("tables"));
            for (const [k, t] of Object.entries(saved || {})) {
                if (TABLES[k] && !store.tables[k] && Array.isArray(t.rows) && Date.now() - t.at < KEEP_MS) store.tables[k] = t;
            }
            notify();
        } catch { /* private mode: load from the network */ }
    })();
    return store.disk;
}

const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
async function getRows(path) {
    const url = `${SUPABASE_URL}/rest/v1/${path}`;
    let r = await fetch(url, { headers }).catch(() => null);
    if (!r || r.status >= 500 || r.status === 429) {
        await new Promise(ok => setTimeout(ok, 700));
        r = await fetch(url, { headers });
    }
    const rows = r.ok ? await r.json() : null;
    if (!Array.isArray(rows)) throw new Error(`HTTP ${r.status}`);
    return rows;
}

function loadTables(force = false) {
    if (store.loading) return store.loading;
    store.loading = (async () => {
        await readDisk();
        const due = Object.keys(TABLES).filter(k => force || !store.tables[k] || store.tables[k].error || Date.now() - store.tables[k].at > FRESH_MS);
        await Promise.all(due.map(async k => {
            const [table, query] = TABLES[k];
            try { store.tables[k] = { rows: await getRows(`${table}?select=*&${query}`), at: Date.now() }; }
            catch (e) { console.error(`[Screens] ${table}:`, e); store.tables[k] = { rows: store.tables[k]?.rows || null, at: store.tables[k]?.at || 0, error: true }; }
            notify();
        }));
        if (due.length) idb("readwrite", s => s.put(Object.fromEntries(Object.entries(store.tables).filter(([, t]) => t.rows && !t.error)), "tables")).catch(() => { });
    })().finally(() => { store.loading = null; notify(); });
    notify();
    return store.loading;
}

// Ticker lists for Nifty 500 and F&O. A failed or empty load isn't kept, so the next visit retries.
const SETS = { nifty500: ["nifty_constituents?select=ticker&limit=1000", "ticker"], fo: ["v_fo_stocks?select=symbol&limit=1000", "symbol"] };
async function loadSet(id) {
    if (store.sets[id]?.size) return;
    try { store.sets[id] = new Set((await getRows(SETS[id][0])).map(r => r[SETS[id][1]]).filter(Boolean)); }
    catch { store.sets[id] = new Set(); }
    notify();
}

// Call on hover to have everything ready before the page opens.
export function prefetchTechScreens() { return loadTables().catch(() => { }); }

/* ════════════════════════════════════════════════════════════════════════════
   5. FROM TABLES TO SCREENS
   ════════════════════════════════════════════════════════════════════════════ */

// ETFs, liquid funds and bonds that leak into the tables. Matched on ticker or name.
const NOT_SHARES = [/ETF/i, /BEES/i, /LIQ/i, /GSEC/i, /SDL/i, /BOND/i, /NCD/i, /MUTUAL/i, /MULTICAP/i, /GILT/i, /VALUE360/i, /MIDSMALL/i, /SMALL250/i, /EQUAL/i, /NIFTY500/i, /50/i, /100/i, /150/i, /200/i, /250/i, /300/i, /350/i, /400/i, /500/i, /NEXT/i];
const isShare = r => !NOT_SHARES.some(re => re.test(r.ticker || "") || re.test(r.stock_name || r.name || ""));
const num = v => (v == null || v === "" || isNaN(Number(v))) ? null : Number(v);
const plain = t => String(t || "").replace(/\.(NS|BO)$/i, "");

// Rows of one screen, cleaned and sorted. Cached until its table changes.
const cleanCache = new Map();
function cleanRows(s, tf) {
    const raw = store.tables[s.table]?.rows;
    if (!raw) return null;
    const key = s.id + (tf || "");
    const hit = cleanCache.get(key);
    if (hit && hit.raw === raw) return hit.rows;
    let src = raw;
    if (s.latestWeek) { const w = raw.reduce((m, r) => (r.week_end > m ? r.week_end : m), ""); src = raw.filter(r => r.week_end === w); }
    if (tf) src = src.filter(by(tf));
    const seen = new Set(), rows = [];
    for (const r of src) {
        if (!r.ticker || seen.has(r.ticker) || !isShare(r)) continue;
        const o = { ...r };
        for (const k in COLS) if (typeof o[k] === "string" && !/text|date|status/.test(COLS[k].kind)) o[k] = num(o[k]);
        o.name = r.stock_name || r.name || "";
        o.rel_volume = num(r.rel_volume ?? r.rel_vol ?? r.weekly_rel_vol);
        o.pct_from_52w_high = num(r.pct_from_52w_high ?? r.pct_from_high);
        if (s.map) for (const [k, v] of Object.entries(s.map(r))) o[k] = num(v);
        if (s.filter && !s.filter(o)) continue;
        seen.add(r.ticker);
        rows.push(o);
    }
    sortBy(rows, s.sort[0], s.sort[1], s.sortAbs);
    cleanCache.set(key, { raw, rows });
    return rows;
}

function sortBy(rows, key, asc, abs) {
    const val = r => { const v = r[key]; if (v == null || v === "") return null; const n = Number(v); return isNaN(n) ? String(v) : abs ? Math.abs(n) : n; };
    return rows.sort((a, b) => {
        const x = val(a), y = val(b);
        if (x == null || y == null) return (x == null) - (y == null);
        const d = typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) : x - y;
        return (asc ? d : -d) || (b.rs_rating ?? 0) - (a.rs_rating ?? 0) || a.ticker.localeCompare(b.ticker);
    });
}

// Not every table carries returns, RS or market cap. The same stock on another screen usually does.
const SHARED = ["name", "ret_3m", "ret_6m", "ret_12m", "rs_rating", "rs_3m", "rs_6m", "rs_12m", "market_cap_cr", "sma50", "sma150", "sma200", "high_52w", "pct_from_52w_high", "pct_from_52w_low", "rel_volume", "trend", "close"];

function buildScreens(universe, tfs) {
    const set = universe === "all" ? null : store.sets[universe];
    const waiting = universe !== "all" && !set;
    const out = {}, merged = new Map(), on = new Map();
    let updated = 0;
    for (const s of SCREENS) {
        const t = store.tables[s.table];
        const all = cleanRows(s, tfs[s.id]);
        const rows = all && !waiting ? (set?.size ? all.filter(r => set.has(r.ticker)) : all) : null;
        out[s.id] = { rows: rows || [], ready: !!rows, error: !rows && !!t?.error };
        for (const r of all || []) {
            const u = Date.parse(r.updated_at || "");
            if (u > updated) updated = u;
            let m = merged.get(r.ticker);
            if (!m) merged.set(r.ticker, m = { ticker: r.ticker });
            for (const k of SHARED) if (m[k] == null || m[k] === "") m[k] = r[k];
        }
        if (rows && s.cat !== "patterns" && s.cat !== "bearish") for (const r of rows) { const l = on.get(r.ticker); if (l) l.push(s.id); else on.set(r.ticker, [s.id]); }
    }
    for (const s of SCREENS) {
        const o = out[s.id];
        let sum = 0, n = 0;
        o.rows = o.rows.map(r => {
            const m = merged.get(r.ticker), x = { ...r, on: on.get(r.ticker) || [] };
            for (const k of SHARED) if (x[k] == null || x[k] === "") x[k] = m[k];
            x.screens = x.on.length;
            if (x.ret_3m != null) { sum += Number(x.ret_3m); n++; }
            return x;
        });
        o.avg = n && n >= o.rows.length / 2 ? sum / n : null;
    }
    const most = [];
    for (const [t, ids] of on) if (ids.length >= 2) most.push({ ...merged.get(t), on: ids, screens: ids.length });
    out.most = { rows: sortBy(most, "screens", false), ready: SCREENS.some(s => out[s.id].ready), avg: null };
    return { screens: out, updated };
}

/* ── What's new since the last visit ───────────────────────────────────────────
   Remembers which stocks each screen held on the previous day this page was opened (this browser only). */

const SNAP_KEY = "tradeedge_screens_snap_v1";
const PIN_KEY = "tradeedge_screens_pins_v1";
const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
let snap = null;
function getSnap() {
    if (snap) return snap;
    const s = readJson(SNAP_KEY, {}), today = new Date().toLocaleDateString("en-CA");
    snap = !s.date ? { date: today, prevDate: "", prev: {}, cur: {} }
        : s.date !== today ? { date: today, prevDate: s.date, prev: s.cur || {}, cur: {} }
            : { date: s.date, prevDate: s.prevDate || "", prev: s.prev || {}, cur: s.cur || {} };
    return snap;
}
// null when there's no earlier visit to compare with.
const newTickers = (universe, id, rows) => {
    const prev = getSnap().prev[`${universe}:${id}`];
    if (!prev) return null;
    const seen = new Set(prev);
    return new Set(rows.filter(r => !seen.has(plain(r.ticker))).map(r => r.ticker));
};

/* ════════════════════════════════════════════════════════════════════════════
   6. LOOK — ScreenerPro's stylesheet plus what only this page needs
   ════════════════════════════════════════════════════════════════════════════ */

const catHue = (tk, id) => `hsl(${CAT[id]?.hue ?? 210} ${tk.dark ? "62% 66%" : "54% 38%"})`;

const pageCss = tk => `
.ts-head{display:flex;align-items:flex-end;justify-content:space-between;gap:28px;flex-wrap:wrap;margin-bottom:20px}
.ts-head h1{font-size:30px;font-weight:600;letter-spacing:-.028em;line-height:1.15;margin:0;text-wrap:balance}
.ts-head p{margin:7px 0 0;font-size:13.5px;line-height:1.5;color:var(--sub)}

/* the price cycle */
.ts-cyc{position:relative;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));background:var(--card);border:1px solid var(--bd);border-radius:12px;margin-bottom:26px;overflow:hidden}
.ts-cyc svg{position:absolute;left:0;top:0;width:100%;height:92px;pointer-events:none}
.ts-ph{position:relative;border:0;background:none;text-align:left;padding:100px 18px 15px;color:var(--tx);cursor:pointer;min-width:0}
.ts-ph+.ts-ph{border-left:1px solid var(--line)}
.ts-ph:hover{background:var(--hover)}
.ts-ph[aria-pressed=true]{background:var(--acFill)}
.ts-ph:focus-visible{outline-offset:-3px}
.ts-ph span{display:block;font-size:13px;color:var(--sub)}
.ts-ph b{font-size:22px;font-weight:600;letter-spacing:-.025em;font-variant-numeric:tabular-nums;line-height:1.25}
.ts-ph em{font-style:normal;font-size:12.5px;font-weight:600;color:var(--pos);margin-left:8px;font-variant-numeric:tabular-nums}
.ts-ph.bear em{color:var(--neg)}

.ts-cols{display:grid;grid-template-columns:minmax(0,1fr) 316px;gap:44px;align-items:start}
.ts-bar{position:sticky;top:0;z-index:12;background:var(--bg);display:flex;align-items:center;gap:18px;border-bottom:1px solid var(--bd);min-height:50px}
.ts-bar .sp-tabs{flex:1;gap:18px}
.ts-bar .sp-tab{font-size:13px;padding:15px 0 16px}
.ts-sec{display:grid;grid-template-columns:148px minmax(0,1fr);column-gap:24px;border-bottom:1px solid var(--bd);padding:8px 0 10px}
.ts-sec h2{font-size:14.5px;font-weight:600;letter-spacing:-.01em;margin:14px 0 0;display:flex;align-items:center;gap:8px}
.ts-sec h2 i,.ts-sq{width:8px;height:8px;border-radius:2px;flex:none;display:inline-block}
.ts-sec>div>p{font-size:12.5px;line-height:1.5;color:var(--sub);margin:5px 0 0}
.ts-row{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 218px 58px 66px 62px 26px;gap:14px;align-items:center;padding:11px 0 11px 12px;margin-left:-12px;border-radius:8px;cursor:pointer}
.ts-row+.ts-row::before{content:"";position:absolute;left:12px;right:0;top:0;height:1px;background:var(--line)}
.ts-row:hover{background:var(--card)}
.ts-row:hover .sp-lname{color:var(--ac)}
.ts-row.none .sp-lname,.ts-row.none .big{color:var(--mut);font-weight:500}
.ts-row p{margin:2px 0 0;font-size:13px;line-height:1.45;color:var(--sub)}
.ts-row .sp-lead{max-height:24px;overflow:hidden}
.ts-row .r{text-align:right;font-variant-numeric:tabular-nums;font-size:13px}
.ts-row .big{font-size:18px;font-weight:600;letter-spacing:-.02em}
.ts-row .new{color:var(--pos);font-weight:600}
.ts-row.bear .new{color:var(--neg)}
.ts-caps{display:grid;grid-template-columns:minmax(0,1fr) 218px 58px 66px 62px 26px;gap:14px;margin-left:172px;padding:10px 0 0;font-size:12px;color:var(--mut)}
.ts-caps span:nth-child(n+3){text-align:right}
.ts-pin{border:0;background:none;width:26px;height:26px;border-radius:6px;padding:0;color:var(--mut);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;opacity:0}
.ts-row:hover .ts-pin,.ts-pin:focus-visible,.ts-pin[aria-pressed=true]{opacity:1}
.ts-pin[aria-pressed=true]{color:var(--ac)}
.ts-pin:hover{color:var(--tx);background:var(--hover)}
@media (hover:none){.ts-pin{opacity:.6}}

/* most-screened stocks */
.ts-rail{position:sticky;top:0;padding-top:14px}
.ts-rail h2{font-size:15px;font-weight:600;letter-spacing:-.01em;margin:0}
.ts-rail>p{font-size:12.5px;line-height:1.5;color:var(--sub);margin:4px 0 8px}
.ts-top{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;width:100%;text-align:left;border:0;border-top:1px solid var(--line);background:none;padding:9px 0;color:var(--tx);cursor:pointer}
.ts-top:hover b{color:var(--ac)}
.ts-top b{font-size:13px;font-weight:600}
.ts-top .n{font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;text-align:right}
.ts-top .m{font-size:12px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ts-dots{display:flex;gap:3px;align-items:center;justify-content:flex-end}
.ts-dots i{width:6px;height:6px;border-radius:1.5px}

/* one screen */
.ts-stat{display:flex;gap:30px;flex-wrap:wrap}
.ts-stat div{font-size:12.5px;color:var(--sub)}
.ts-stat b{display:block;font-size:18px;font-weight:600;letter-spacing:-.02em;color:var(--tx);font-variant-numeric:tabular-nums;line-height:1.35}
.ts-rule{margin:0 0 18px;font-size:13px;line-height:1.55;color:var(--sub);max-width:104ch}
.ts-rule b{color:var(--tx);font-weight:600}
.ts-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:9px 14px 9px 18px;border-bottom:1px solid var(--bd)}
.ts-chip{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 4px 0 10px;border:1px solid var(--bd);border-radius:8px;font-size:12.5px;color:var(--sub)}
.ts-chip select,.ts-chip input{border:0;background:none;outline:none;color:var(--tx);font-size:12.5px;font-weight:600;height:26px}
.ts-chip select option{background:var(--card);color:var(--tx)}
.ts-chip input{width:58px;text-align:right}
.ts-chip:focus-within{border-color:var(--ac)}
.ts-chip .sp-x{width:24px;height:24px}
.ts-new{margin-left:7px;color:var(--pos);font-size:11.5px;font-weight:600}
.sp .sp-tbl tbody td.sc{font-weight:600}

@media (max-width:1240px){.ts-cols{grid-template-columns:1fr;gap:26px}.ts-rail{position:static;order:-1;padding-top:0}.ts-tops{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 28px}.ts-tops .ts-top:nth-child(n+7){display:none}}
@media (max-width:980px){.ts-sec{grid-template-columns:1fr}.ts-sec h2{margin-top:10px}.ts-caps{display:none}.ts-row{grid-template-columns:minmax(0,1fr) 58px 66px 62px 26px}.ts-row .sp-lead{display:none}.ts-bar{flex-wrap:wrap;padding-top:8px;gap:0 14px}.ts-bar .sp-tabs{order:3;flex:1 0 100%}.ts-bar .sp-tab{padding:10px 0 11px}}
@media (max-width:760px){
  .ts-head h1{font-size:23px}.ts-head{gap:14px;margin-bottom:16px}
  .ts-cyc{grid-template-columns:repeat(5,124px);overflow-x:auto;scrollbar-width:none;margin-left:-14px;margin-right:-14px;border-radius:0;border-left:0;border-right:0}.ts-cyc::-webkit-scrollbar{display:none}.ts-cyc svg{width:620px;height:70px}.ts-ph{padding:76px 12px 12px}.ts-ph b{font-size:19px}
  .ts-row{grid-template-columns:minmax(0,1fr) auto auto;gap:12px;margin:0;padding:12px 0}.ts-row+.ts-row::before{left:0}.ts-row .opt{display:none}
  .ts-tops{grid-template-columns:1fr}.ts-tops .ts-top:nth-child(n+6){display:none}
  .ts-bar .sp-seg{flex:1}.ts-bar .sp-seg button{flex:1;padding:0 8px;justify-content:center}.ts-bar .sp-find{flex:0 0 130px}.ts-bar .sp-find input{width:130px !important}
  .sp-tools .act{flex-wrap:wrap}.sp-tools .act .sp-find{flex:1 0 100%}
  .ts-stat{gap:22px}.ts-chips{padding:9px 14px}
}`;

/* ── Values ────────────────────────────────────────────────────────────────── */

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDay = (d, year = true) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(d || "")); return m ? `${+m[3]} ${MON[+m[2] - 1]}${year ? " " + m[1] : ""}` : String(d || ""); };
const istDay = ts => new Date(ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const sentence = s => { const t = String(s).toLowerCase().replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
const sign = (v, d) => { const t = v.toFixed(d); return Number(t) === 0 ? t.replace("-", "") : (v > 0 ? "+" : "") + t; };

function show(key, v) {
    const m = COLS[key];
    if (v == null || v === "" || !m) return "";
    if (m.kind === "text" || m.kind === "status") return sentence(String(v).replace(/^stage\s*_?(\d)$/i, "Stage $1"));
    if (m.kind === "date") return fmtDay(v);
    const n = num(v);
    if (n == null) return "";
    switch (m.kind) {
        case "price": case "pct": case "cr": return fmtValue(m, n);
        case "chg":
        case "chg2": return sign(n, Math.abs(n) >= 100 ? 0 : 1) + "%";
        case "mult": return n.toFixed(2) + "×";
        case "num1": return n.toFixed(1);
        case "num2": return n.toFixed(2);
        case "snum0": return sign(Math.round(n), 0);
        case "snum1": return sign(n, 1);
        case "snum2": return sign(n, 2);
        case "years": return n.toFixed(1) + " yrs";
        case "of8": return `${Math.round(n)} of 8`;
        case "vol": return n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
        default: return String(Math.round(n));
    }
}
// Colour only where the sign or level is the message.
const SIGNED = new Set(["ret_3m", "ret_6m", "ret_12m", "rs_change_1w", "rs_change_2w", "adx_change_5d", "rsi_change_5d", "cmf_21", "cmf_change_5d", "obv_strength_20d", "mansfield_rs", "mansfield_rs_slope", "distance_from_sma50", "distance_from_sma200", "pct_from_breakout", "breakdown_pct"]);
function tone(key, v) {
    const n = num(v);
    if (n == null) return undefined;
    if (SIGNED.has(key)) return n > 0 ? "var(--pos)" : n < 0 ? "var(--neg)" : undefined;
    if (COLS[key].kind === "rs") return n >= 80 ? "var(--pos)" : n < 40 ? "var(--neg)" : undefined;
    if (key === "rel_volume") return n >= 2 ? "var(--pos)" : undefined;
    return undefined;
}
const onNames = ids => ids.map(id => fullTitle(SCREEN[id])).join(", ");
function Value({ k, r }) {
    if (k === "screens") return r.screens ? <span data-tip={onNames(r.on)}>{r.screens}</span> : <Dash />;
    const s = show(k, r[k]);
    if (!s) return <Dash />;
    if (k === "setup_status") return <span style={{ color: /CONFIRMED/i.test(r[k]) ? "var(--neg)" : /NEAR/i.test(r[k]) ? "var(--amber)" : undefined }}>{s}</span>;
    return <span style={{ color: tone(k, r[k]) }}>{s}</span>;
}

const Star = ({ on }) => <svg width="14" height="14" viewBox="0 0 24 24" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 17v5" /><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z" /></svg>;

/* ── The cycle: base, breakout, trend, pullback, breakdown ─────────────────── */

const CYCLE = "M0 66 C12 58 22 72 34 65 S58 60 70 66 S92 62 104 65 S126 61 140 65 S170 60 186 63 S196 62 204 58 C224 50 232 34 262 32 S290 36 306 30 S340 34 360 28 S392 32 404 27 S436 14 456 20 S488 24 506 13 S546 20 566 11 S590 15 604 13 C626 22 634 34 660 38 S690 27 704 33 S740 42 760 36 S786 30 802 38 C822 52 834 46 850 58 S884 54 902 68 S944 66 962 78 S988 78 1000 84";

function Cycle({ phases, active, onPick, tk }) {
    return (
        <div className="ts-cyc" role="group" aria-label="Setups by stage of the price cycle">
            <svg viewBox="0 0 1000 92" preserveAspectRatio="none" aria-hidden="true">
                <path d={`${CYCLE} L1000 92 L0 92Z`} fill={tk.accent} fillOpacity={tk.dark ? .12 : .07} />
                <path d={CYCLE} fill="none" stroke={tk.accent} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {phases.map(p => (
                <button key={p.id} className={`ts-ph${p.id === "breakdown" ? " bear" : ""}`} aria-pressed={active === p.id} onClick={() => onPick(active === p.id ? null : p.id)}>
                    <span>{p.name}</span>
                    {p.ready ? <><b>{p.count.toLocaleString("en-IN")}</b>{p.fresh > 0 && <em>+{p.fresh.toLocaleString("en-IN")} new</em>}</> : <i className="sp-skel" style={{ display: "block", width: 48, height: 20, margin: "4px 0" }} />}
                </button>
            ))}
        </div>
    );
}

/* ── Column picker, filters ────────────────────────────────────────────────── */

function Columns({ all, cols, setCols, onReset, onClose, tk }) {
    const ref = useRef(null);
    useOutside(ref, onClose, true);
    return (
        <div ref={ref} className="sp-pop" style={{ top: 40, right: 0, width: 440, maxWidth: "calc(100vw - 32px)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "11px 14px", borderBottom: "1px solid var(--bd)", fontSize: 13 }}>
                <span style={{ color: "var(--sub)" }}>{cols.length} columns shown</span>
                <button className="sp-link" onClick={onReset}>Reset</button>
            </div>
            <div style={{ maxHeight: "min(420px,60vh)", overflow: "auto", padding: "8px 14px 12px" }}><div style={{ columns: "2 180px", columnGap: 20 }}>
                {all.map(k => (
                    <label key={k} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", fontSize: 13, cursor: "pointer", breakInside: "avoid", color: cols.includes(k) ? "var(--tx)" : "var(--sub)" }}>
                        <input type="checkbox" checked={cols.includes(k)} onChange={() => setCols(cols.includes(k) ? cols.filter(c => c !== k) : [...cols, k])} style={{ accentColor: tk.accent }} />{COLS[k].label}
                    </label>
                ))}
            </div></div>
        </div>
    );
}

const isNumCol = k => !["text", "date", "status"].includes(COLS[k].kind);
const passes = (r, f) => {
    if (f.key === "also") return !f.val || r.on.includes(f.val);
    const t = num(f.val), v = num(r[f.key]);
    if (t == null) return true;
    return v != null && (f.op === ">" ? v >= t : v <= t);
};

function Chips({ filters, setFilters, options, freshOnly, setFreshOnly, freshCount, self }) {
    const set = (id, patch) => setFilters(filters.map(f => f.id === id ? { ...f, ...patch } : f));
    return (
        <div className="ts-chips">
            {freshCount > 0 && <button className="sp-opt" aria-pressed={freshOnly} onClick={() => setFreshOnly(!freshOnly)}>New only</button>}
            {filters.map(f => (
                <span key={f.id} className="ts-chip">
                    {f.key === "also" ? <>Also on
                        <select value={f.val} onChange={e => set(f.id, { val: e.target.value })} aria-label="Also on this screen"><option value="">Choose a screen</option>
                            {CATS.filter(c => !c.bear && c.id !== "patterns").map(c => <optgroup key={c.id} label={c.name}>{SCREENS.filter(s => s.cat === c.id && s.id !== self).map(s => <option key={s.id} value={s.id}>{fullTitle(s)}</option>)}</optgroup>)}
                        </select></>
                        : <>
                            <select value={f.key} onChange={e => set(f.id, { key: e.target.value })} aria-label="Column">{options.map(k => <option key={k} value={k}>{COLS[k].label}</option>)}</select>
                            <select value={f.op} onChange={e => set(f.id, { op: e.target.value })} aria-label="Condition"><option value=">">at least</option><option value="<">at most</option></select>
                            <input inputMode="decimal" value={f.val} onChange={e => set(f.id, { val: e.target.value })} placeholder="value" aria-label="Value" autoFocus />
                        </>}
                    <button className="sp-x" aria-label="Remove filter" onClick={() => setFilters(filters.filter(x => x.id !== f.id))}>{Icon.x}</button>
                </span>
            ))}
            <button className="sp-btn sm ghost" onClick={() => setFilters([...filters, { id: Date.now(), key: options.includes("rs_rating") ? "rs_rating" : options[0], op: ">", val: "" }])}>{Icon.plus} Condition</button>
            {!filters.some(f => f.key === "also") && <button className="sp-btn sm ghost" onClick={() => setFilters([...filters, { id: Date.now(), key: "also", val: "" }])}>{Icon.plus} Also on another screen</button>}
            {(filters.length > 0 || freshOnly) && <button className="sp-btn sm ghost" onClick={() => { setFilters([]); setFreshOnly(false); }}>Clear</button>}
        </div>
    );
}

async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* older browsers and plain http */ }
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.cssText = "position:fixed;top:-1000px";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* blocked */ }
    ta.remove();
    return ok;
}

function saveCsv(name, cols, rows) {
    const esc = v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [["Ticker", "Company", ...cols.map(k => COLS[k].label)], ...rows.map(r => [r.ticker, r.name, ...cols.map(k => r[k])])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + lines.map(l => l.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = `${name.replace(/[^\w\- ]+/g, "").trim()} ${new Date().toLocaleDateString("en-CA")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ════════════════════════════════════════════════════════════════════════════
   7. ONE SCREEN
   ════════════════════════════════════════════════════════════════════════════ */

const NAME_W = 280;
const KIND_W = { price: 104, cr: 116, date: 120, status: 150, text: 110, vol: 120 };
const colW = k => Math.max(KIND_W[COLS[k].kind] || 88, Math.round(COLS[k].label.length * 6.9 + 44));
const Group = ({ cols }) => <colgroup><col style={{ width: NAME_W }} />{cols.map(k => <col key={k} style={{ width: colW(k) }} />)}</colgroup>;
const DENSE_KEY = "screenerpro_dense"; // shared with the FinEdge screener

function Detail({ s, data, fresh, prevDate, tf, setTf, siblings, onOpen, onBack, tk, T, industryMap, onTechnoFundaScan, rootRef, saved, keep, flash }) {
    const openTicker = useContext(OpenTickerContext);
    const narrow = useNarrow(760);
    const [tab, setTab] = useState(saved?.tab || "setup");
    const [custom, setCustom] = useState(saved?.custom || null);
    const [sort, setSort] = useState(saved?.sort || null); // null: the screen's own ranking
    const [find, setFind] = useState(saved?.find || "");
    const [filters, setFilters] = useState(saved?.filters || []);
    const [freshOnly, setFreshOnly] = useState(saved?.freshOnly || false);
    const [filtering, setFiltering] = useState(saved?.filtering || false);
    const [picking, setPicking] = useState(false);
    const [page, setPage] = useState(saved?.page || 1);
    const [perPage, setPerPage] = useState(saved?.perPage || 50);
    const [dense, setDense] = useState(() => { try { return localStorage.getItem(DENSE_KEY) === "1"; } catch { return false; } });
    keep.current = { tab, custom, sort, find, filters, freshOnly, filtering, page, perPage };

    // Only offer columns this screen has values for.
    const filled = useMemo(() => new Set(Object.keys(COLS).filter(k => data.rows.some(r => r[k] != null && r[k] !== ""))), [data.rows]);
    const sets = useMemo(() => {
        const pick = l => [...new Set(l)].filter(k => filled.has(k));
        return { setup: pick(["close", s.sort[0], ...s.cols, "screens"]), performance: pick([...PERFORMANCE, "screens"]), trend: pick([...TREND, "screens"]) };
    }, [filled, s]);
    const cols = custom || sets[tab];
    const allCols = useMemo(() => Object.keys(COLS).filter(k => filled.has(k)), [filled]);

    const rows = useMemo(() => {
        const t = find.trim().toLowerCase();
        const act = filters.filter(f => f.val !== "");
        let r = data.rows;
        if (freshOnly && fresh) r = r.filter(x => fresh.has(x.ticker));
        if (act.length) r = r.filter(x => act.every(f => passes(x, f)));
        if (t) r = r.filter(x => x.ticker.toLowerCase().includes(t) || x.name?.toLowerCase().includes(t));
        return sort ? sortBy([...r], sort[0], sort[1]) : r;
    }, [data.rows, find, filters, freshOnly, fresh, sort]);
    const pageKey = useRef([find, filters, freshOnly, sort, s.id, tf]);
    useEffect(() => {
        const k = [find, filters, freshOnly, sort, s.id, tf];
        if (k.every((v, i) => v === pageKey.current[i])) return;
        pageKey.current = k; setPage(1);
    }, [find, filters, freshOnly, sort, s.id, tf]);
    const pages = Math.max(1, Math.ceil(rows.length / perPage)), pageNow = Math.min(page, pages), start = (pageNow - 1) * perPage;
    const slice = useMemo(() => rows.slice(start, start + perPage), [rows, start, perPage]);
    useEffect(() => { // charts for this page, once the table is up
        if (!slice.length) return undefined;
        const t = setTimeout(() => prefetchWeeklyCharts(slice.map(r => r.ticker)), 250);
        return () => clearTimeout(t);
    }, [slice]);

    const medians = useMemo(() => {
        const out = {};
        for (const k of cols) {
            if (["price", "text", "date", "status"].includes(COLS[k].kind)) continue;
            const v = rows.map(r => num(r[k])).filter(x => x != null).sort((a, b) => a - b);
            if (v.length) out[k] = show(k, v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) || Math.round(v[v.length >> 1]);
        }
        return out;
    }, [rows, cols]);
    const width = NAME_W + cols.reduce((a, k) => a + colW(k), 0);
    const side = useSideScroll(width);
    const shown = sort || (s.sortAbs ? [] : s.sort);
    const onSort = k => setSort(shown[0] === k ? [k, !shown[1]] : [k, COLS[k].dir < 0]);

    const top = useRef(null), end = useRef(null), res = useRef(null);
    const [stuck, setStuck] = useState(false), [docked, setDocked] = useState(false);
    useEffect(() => {
        const a = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 1), { root: rootRef.current });
        const b = new IntersectionObserver(([e]) => setDocked(!e.isIntersecting && e.boundingClientRect.top > 0), { root: rootRef.current });
        a.observe(top.current); b.observe(end.current);
        return () => { a.disconnect(); b.disconnect(); };
    }, [rootRef]);
    const goPage = p => {
        setPage(p);
        const d = res.current.getBoundingClientRect().top - rootRef.current.getBoundingClientRect().top;
        if (d < 0) rootRef.current.scrollTop += d + 1;
    };

    // Weekly chart: hover on a computer, first tap on a phone (second tap opens the stock).
    const [peek, setPeek] = useState(null);
    const peekTimer = useRef(0);
    const peekAt = (r, el) => setPeek({ r, rect: el.getBoundingClientRect() });
    const hoverIn = (r, el) => { clearTimeout(peekTimer.current); peekTimer.current = setTimeout(() => peekAt(r, el), 140); };
    const hoverOut = () => { clearTimeout(peekTimer.current); setPeek(null); };
    useEffect(() => {
        const root = rootRef.current, hide = () => { clearTimeout(peekTimer.current); setPeek(null); };
        root?.addEventListener("scroll", hide, { passive: true });
        return () => { root?.removeEventListener("scroll", hide); clearTimeout(peekTimer.current); };
    }, [rootRef]);
    const open = (e, r) => {
        if (e.type === "click" && !canHoverPointer() && peek?.r.ticker !== r.ticker) { peekAt(r, e.currentTarget.querySelector(".co") || e.currentTarget); return; }
        hoverOut();
        if (openTicker) openTickerFromEvent(e, r.ticker, openTicker);
    };
    const copy = async () => flash(await copyText(slice.map(r => plain(r.ticker)).join(",")) ? `${slice.length} tickers copied` : "Couldn't copy the tickers");

    return (
        <>
            <div className="sp-bar">
                <div className="sp-tabs">
                    <button className="sp-tab" onClick={onBack} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{Icon.back} All screens</button>
                    {siblings.map(x => <button key={x.id} className="sp-tab" aria-pressed={x.id === s.id} onClick={() => onOpen(x.id)}>{x.title}{x.weekly && siblings.some(y => y !== x && y.title === x.title) ? " (Weekly)" : ""}<i>{x.count}</i></button>)}
                </div>
            </div>

            <div className="sp-title" style={{ marginBottom: 12 }}>
                <div style={{ flex: "1 1 360px", minWidth: 0 }}>
                    <h1>{fullTitle(s)}</h1>
                    <p>{s.sum}</p>
                </div>
                <div className="ts-stat">
                    {data.avg != null && <div><b style={{ color: data.avg >= 0 ? "var(--pos)" : "var(--neg)" }}>{sign(data.avg, 1)}%</b>average 3M return</div>}
                    {fresh?.size > 0 && <div><b>{fresh.size}</b>new since {fmtDay(prevDate, false)}</div>}
                </div>
            </div>
            <p className="ts-rule"><b>Rule</b> {s.rule}</p>
            {s.tf && <div className="sp-seg" role="group" aria-label="Pivot period" style={{ marginBottom: 14 }}>{PIVOTS.map(p => <button key={p} aria-pressed={tf === p} onClick={() => setTf(p)}>{p.replace("D", " days").replace("W", " weeks")}</button>)}</div>}

            <div ref={top} style={{ height: 1 }} />
            <div className="sp-res" ref={res} style={{ marginTop: 0 }}>
                <div className="sp-top" data-stuck={stuck}>
                    <div className="sp-tools">
                        <div className="cnt"><b>{data.ready ? rows.length.toLocaleString("en-IN") : "…"}</b>{rows.length === 1 ? "stock" : "stocks"}</div>
                        <div className="sp-tabs" role="group" aria-label="Columns">
                            {custom && <button className="sp-tab" aria-pressed="true">Custom</button>}
                            {[["setup", "Setup"], ["performance", "Performance"], ["trend", "Trend"]].map(([id, l]) => <button key={id} className="sp-tab" aria-pressed={!custom && tab === id} onClick={() => { setTab(id); setCustom(null); }}>{l}</button>)}
                        </div>
                        <div className="act">
                            <div className="sp-find"><span>{Icon.search}</span><input className="sp-input" value={find} onChange={e => setFind(e.target.value)} placeholder="Find a stock" aria-label="Find a stock in this screen" style={{ paddingLeft: 31, width: 150, height: 32 }} /></div>
                            <button className="sp-btn sm" aria-pressed={filtering || filters.length > 0 || freshOnly} onClick={() => setFiltering(!filtering)}>{Icon.sliders} Filter{filters.length ? ` (${filters.length})` : ""}</button>
                            {!narrow && <button className="sp-btn sm sq" aria-pressed={dense} aria-label="Compact rows" data-tip={dense ? "Roomier rows" : "Compact rows"} onClick={() => { setDense(!dense); try { localStorage.setItem(DENSE_KEY, dense ? "0" : "1"); } catch { /* not saved */ } }}>{Icon.rows}</button>}
                            <button className="sp-btn sm sq" aria-label="Choose columns" data-tip="Choose columns" aria-expanded={picking} onClick={() => setPicking(true)}>{Icon.cols}</button>
                            <button className="sp-btn sm sq" aria-label="Copy tickers" data-tip={`Copy the ${slice.length} tickers on this page`} disabled={!slice.length} onClick={copy}>{Icon.copy}</button>
                            <button className="sp-btn sm sq" aria-label="Export CSV" data-tip="Export CSV" disabled={!rows.length} onClick={() => saveCsv(fullTitle(s), cols, rows)}>{Icon.download}</button>
                            {onTechnoFundaScan && <button className="sp-btn sm" disabled={!rows.length} data-tip="Open these stocks in the FinEdge screener" onClick={() => onTechnoFundaScan({ label: fullTitle(s), tickers: new Set(rows.map(r => plain(r.ticker))) })}>Fundamentals</button>}
                            {picking && <Columns all={allCols} cols={cols} setCols={setCustom} onReset={() => setCustom(null)} onClose={() => setPicking(false)} tk={tk} />}
                        </div>
                    </div>
                    {filtering && <Chips filters={filters} setFilters={setFilters} options={allCols.filter(isNumCol)} freshOnly={freshOnly} setFreshOnly={setFreshOnly} freshCount={fresh?.size || 0} self={s.id} />}
                    {narrow && rows.length > 0 && <div className="ts-chips"><span style={{ color: "var(--sub)", fontSize: 12.5 }}>Sort by</span>
                        <select className="sp-select" style={{ height: 32, flex: 1 }} value={shown[0] || ""} onChange={e => onSort(e.target.value)} aria-label="Sort by">{!shown[0] && <option value="">Best match</option>}{cols.map(k => <option key={k} value={k}>{COLS[k].label}</option>)}</select>
                        <button className="sp-btn sm sq" aria-label="Reverse order" onClick={() => shown[0] && setSort([shown[0], !shown[1]])}>{shown[1] ? "↑" : "↓"}</button></div>}
                    {!narrow && rows.length > 0 && (
                        <div className="sp-hx" ref={side.head} onScroll={side.sync} onWheel={side.wheel}>
                            <table className="sp-tbl" style={{ width: `max(100%, ${width}px)` }}>
                                <Group cols={cols} />
                                <thead>
                                    <tr><th className="co" scope="col">Stock</th>{cols.map(k => { const on = shown[0] === k; return <th key={k} scope="col" className={on ? "on" : ""} aria-sort={on ? (shown[1] ? "ascending" : "descending") : "none"}><button onClick={() => onSort(k)} data-tip={COLS[k].desc || undefined}>{COLS[k].label}{on ? (shown[1] ? " ↑" : " ↓") : ""}</button></th>; })}</tr>
                                    <tr><td className="co">Median of {rows.length.toLocaleString("en-IN")}</td>{cols.map(k => <td key={k}>{medians[k] ?? ""}</td>)}</tr>
                                </thead>
                            </table>
                        </div>
                    )}
                </div>

                {!data.ready ? (data.error ? (
                    <div className="sp-empty"><h2>This screen didn't load</h2><p>The data request failed. Your other screens aren't affected.</p><button className="sp-btn pri" onClick={() => loadTables()}>Try again</button></div>
                ) : <div style={{ padding: 18, display: "grid", gap: 14 }}>{Array.from({ length: 10 }).map((_, i) => <div key={i} className="sp-skel" style={{ height: 28 }} />)}</div>)
                    : !rows.length ? (data.rows.length ? (
                        <div className="sp-empty"><h2>No stock passes your filters</h2><p>{data.rows.length.toLocaleString("en-IN")} {data.rows.length === 1 ? "stock is" : "stocks are"} on this screen without them.</p><button className="sp-btn" onClick={() => { setFilters([]); setFreshOnly(false); setFind(""); }}>Clear filters</button></div>
                    ) : <div className="sp-empty"><h2>Nothing matches today</h2><p>No stock in this group met the rule at the last scan. It runs again after the next close.</p><button className="sp-btn" onClick={onBack}>See all screens</button></div>)
                        : narrow ? slice.map(r => (
                            <button key={r.ticker} className="sp-mrow" onClick={e => open(e, r)}>
                                <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                                    <span style={{ minWidth: 0 }}><b style={{ fontSize: 14.5, fontWeight: 600 }}>{plain(r.ticker)}</b>{fresh?.has(r.ticker) && <span className="ts-new">New</span>}
                                        <span style={{ display: "block", fontSize: 12.5, color: "var(--sub)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{titleCase(r.name)}</span></span>
                                    <b className="sp-num" style={{ fontSize: 14.5, fontWeight: 600, flex: "none" }}>{show("close", r.close)}</b>
                                </span>
                                <dl>{cols.filter(k => k !== "close").slice(0, 6).map(k => <div key={k} style={{ minWidth: 0 }}><dt>{COLS[k].label}</dt><dd><Value k={k} r={r} /></dd></div>)}</dl>
                            </button>
                        )) : (
                            <div className="sp-bx" ref={side.body} onScroll={side.sync}>
                                <table className={`sp-tbl${dense ? " dense" : ""}`} aria-label={`Stocks on ${fullTitle(s)}`} style={{ width: `max(100%, ${width}px)` }}>
                                    <Group cols={cols} />
                                    <tbody>{slice.map((r, i) => (
                                        <tr key={r.ticker} tabIndex={0} onClick={e => open(e, r)} onKeyDown={e => { if (e.key === "Enter") open(e, r); }} onAuxClick={e => { if (e.button === 1) open(e, r); }}
                                            onMouseEnter={e => canHoverPointer() && hoverIn(r, e.currentTarget.firstChild)} onMouseLeave={hoverOut}>
                                            <td className="co"><div className="sp-co"><span className="i">{start + i + 1}</span><span className="w" style={{ minWidth: 0 }}><span className="t">{plain(r.ticker)}</span>{fresh?.has(r.ticker) && <span className="ts-new">New</span>}<span className="m">{titleCase(r.name)}</span></span></div></td>
                                            {cols.map(k => <td key={k} className={`${shown[0] === k ? "on" : ""}${k === s.sort[0] ? " sc" : ""}`}><Value k={k} r={r} /></td>)}
                                        </tr>
                                    ))}</tbody>
                                </table>
                            </div>
                        )}
                {rows.length > 0 && (
                    <div className="sp-dock" data-stuck={docked}>
                        {!narrow && side.over && <div className="sp-xbar" ref={side.bar} onScroll={side.sync} tabIndex={-1} aria-hidden="true"><div style={{ width }} /></div>}
                        <Pager page={pageNow} pages={pages} setPage={goPage} perPage={perPage} setPerPage={n => { setPerPage(n); goPage(1); }} total={rows.length} narrow={narrow} />
                    </div>
                )}
            </div>
            <div ref={end} style={{ height: 1 }} />
            {peek && <ChartPreviewPopover ticker={peek.r.ticker} row={peek.r} T={T} accentColor={tk.accent} anchorRect={peek.rect} industryMap={industryMap} />}
        </>
    );
}

/* ════════════════════════════════════════════════════════════════════════════
   8. PAGE
   ════════════════════════════════════════════════════════════════════════════ */

// Where the person was. Opening a stock unmounts this page; coming back restores it.
let _view = null;

const linkedScreen = () => { const n = window.__wl_openScreen; return n ? WATCHLIST_NAME[n] || findScreen(n) : null; };
const linkedText = () => { try { const r = JSON.parse(sessionStorage.getItem("te_scr_q") || "null"); return r?.q && Date.now() - r.t < 8000 ? r.q : ""; } catch { return ""; } };

export default function TechScreens({ T, industryMap = {}, onTechnoFundaScan }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const css = useMemo(() => buildCss(tk) + pageCss(tk), [tk]);
    const rootRef = useRef(null), searchRef = useRef(null);
    const openTicker = useContext(OpenTickerContext);
    const version = useSyncExternalStore(subscribe, () => store.version);

    const [entry] = useState(() => { const text = linkedText(), id = linkedScreen() || findScreen(text); return { id, text: id ? "" : text, saved: id || text ? null : _view }; });
    const saved = entry.saved;
    const [universe, setUniverse] = useState(saved?.universe || _view?.universe || "all");
    const [openId, setOpenId] = useState(entry.id || saved?.openId || null);
    const [group, setGroup] = useState(saved?.group || null); // null, a category id, or a phase id
    const [query, setQuery] = useState(entry.text || saved?.query || "");
    const [tfs, setTfs] = useState(saved?.tfs || _view?.tfs || Object.fromEntries(SCREENS.filter(s => s.tf).map(s => [s.id, s.tf])));
    const [pins, setPins] = useState(() => { const p = readJson(PIN_KEY, []); return Array.isArray(p) ? p : []; });
    const [toast, setToast] = useState("");
    const toastTimer = useRef(0);
    const flash = useCallback(m => { setToast(m); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(""), 2200); }, []);

    useEffect(() => { loadTables(); window.__wl_openScreen = null; }, []);
    useEffect(() => { if (universe !== "all") loadSet(universe); }, [universe]);

    // remember place and scroll
    const detail = useRef(saved?.detail || null), scroll = useRef(saved?.scroll || 0), listScroll = useRef(saved?.listScroll || 0), now = useRef(null);
    now.current = { universe, openId, group, query, tfs };
    useEffect(() => () => { _view = { ...now.current, detail: detail.current, scroll: scroll.current, listScroll: listScroll.current }; }, []);
    useLayoutEffect(() => { if (saved?.scroll && rootRef.current) rootRef.current.scrollTop = saved.scroll; }, [saved]);
    const goto = useRef(null);
    useLayoutEffect(() => { if (goto.current != null && rootRef.current) { rootRef.current.scrollTop = goto.current; goto.current = null; } }, [openId]);
    const open = useCallback(id => { if (!now.current.openId) listScroll.current = scroll.current; detail.current = null; goto.current = 0; setOpenId(id); }, []);
    const back = useCallback(() => { goto.current = listScroll.current; setOpenId(null); }, []);

    useEffect(() => { // command palette and "/" shortcut
        const on = e => { if (typeof e.detail !== "string") return; const id = findScreen(e.detail); if (id) open(id); else { setQuery(e.detail); setOpenId(null); } };
        const key = e => {
            if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
            if (searchRef.current?.offsetParent) { e.preventDefault(); searchRef.current.focus(); }
        };
        window.addEventListener("te-screens-filter", on);
        window.addEventListener("keydown", key);
        return () => { window.removeEventListener("te-screens-filter", on); window.removeEventListener("keydown", key); };
    }, [open]);

    const { screens, updated } = useMemo(() => buildScreens(universe, tfs), [version, universe, tfs]); // eslint-disable-line react-hooks/exhaustive-deps
    const loadingAny = !!store.loading;
    const fresh = useMemo(() => Object.fromEntries(SCREENS.map(s => [s.id, screens[s.id].ready ? newTickers(universe, s.id, screens[s.id].rows) : null])), [screens, universe]);
    useEffect(() => { // record today's lists for the next visit
        if (loadingAny) return undefined;
        const t = setTimeout(() => {
            const sn = getSnap();
            for (const s of SCREENS) if (screens[s.id].ready) sn.cur[`${universe}:${s.id}`] = screens[s.id].rows.map(r => plain(r.ticker));
            writeJson(SNAP_KEY, sn);
        }, 800);
        return () => clearTimeout(t);
    }, [screens, universe, loadingAny]);

    const phases = useMemo(() => PHASES.map(p => {
        const all = new Set(), nu = new Set();
        let ready = false;
        for (const s of SCREENS) if (CAT[s.cat].phase === p.id && screens[s.id].ready) { ready = true; screens[s.id].rows.forEach(r => all.add(r.ticker)); fresh[s.id]?.forEach(t => nu.add(t)); }
        return { ...p, ready, count: all.size, fresh: nu.size };
    }), [screens, fresh]);
    const totals = useMemo(() => {
        const all = new Set(), nu = new Set();
        for (const s of SCREENS) { screens[s.id].rows.forEach(r => all.add(r.ticker)); fresh[s.id]?.forEach(t => nu.add(t)); }
        return { all: all.size, fresh: nu.size, ready: SCREENS.some(s => screens[s.id].ready), failed: SCREENS.filter(s => screens[s.id].error).length };
    }, [screens, fresh]);
    const togglePin = id => { const n = pins.includes(id) ? pins.filter(x => x !== id) : [...pins, id]; setPins(n); writeJson(PIN_KEY, n); };

    const sections = useMemo(() => {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const hit = s => words.every(w => `${CAT[s.cat].name} ${fullTitle(s)} ${s.sum} ${s.rule}`.toLowerCase().includes(w));
        const inGroup = c => !group || c.id === group || c.phase === group;
        const out = CATS.filter(inGroup).map(c => ({ ...c, list: SCREENS.filter(s => s.cat === c.id && hit(s)) }));
        if (!group && !words.length && pins.length) out.unshift({ id: "pinned", name: "Pinned", note: "Your saved screens.", list: pins.map(p => SCREEN[p]).filter(Boolean) });
        return out.filter(c => c.list.length);
    }, [query, group, pins]);

    const prevDate = getSnap().prevDate;
    const row = s => {
        const d = screens[s.id], n = fresh[s.id]?.size || 0;
        return (
            <div key={s.id} className={`ts-row${d.ready && !d.rows.length ? " none" : ""}${CAT[s.cat].bear ? " bear" : ""}`} onClick={() => open(s.id)}>
                <div style={{ minWidth: 0 }}>
                    <button className="sp-lname" onClick={e => { e.stopPropagation(); open(s.id); }}>{s.title}</button>
                    {(s.weekly || s.tf) && <span className="sp-tag" style={{ marginLeft: 8, verticalAlign: 1 }}>{s.tf ? tfs[s.id] + " pivot" : "Weekly"}</span>}
                    <p>{s.sum}</p>
                </div>
                <div className="sp-lead">{d.rows.slice(0, 3).map(r => <button key={r.ticker} data-tip={titleCase(r.name) || undefined} onClick={e => { e.stopPropagation(); if (openTicker) openTickerFromEvent(e, r.ticker, openTicker); }}>{plain(r.ticker)}</button>)}</div>
                <div className="r new opt">{n ? `+${n}` : ""}</div>
                <div className="r opt" style={{ color: d.avg == null ? "var(--mut)" : d.avg >= 0 ? "var(--pos)" : "var(--neg)" }}>{d.ready ? (d.avg == null ? "–" : sign(d.avg, 1) + "%") : ""}</div>
                <div className="r big">{d.ready ? d.rows.length.toLocaleString("en-IN") : d.error ? <span data-tip="Didn't load. Open it to try again." style={{ color: "var(--amber)", fontSize: 13 }}>Failed</span> : <span className="sp-skel" style={{ display: "inline-block", width: 28, height: 18 }} />}</div>
                <button className="ts-pin" aria-pressed={pins.includes(s.id)} aria-label={`${pins.includes(s.id) ? "Unpin" : "Pin"} ${fullTitle(s)}`} onClick={e => { e.stopPropagation(); togglePin(s.id); }}><Star on={pins.includes(s.id)} /></button>
            </div>
        );
    };

    const cur = openId === "most" ? MOST : SCREEN[openId];
    const segment = (
        <div className="sp-seg" role="group" aria-label="Stocks to screen">
            {[["all", "All stocks"], ["nifty500", "Nifty 500"], ["fo", "F&O"]].map(([id, l]) => <button key={id} aria-pressed={universe === id} onClick={() => setUniverse(id)}>{l}</button>)}
        </div>
    );
    const setMissing = universe !== "all" && store.sets[universe]?.size === 0;

    return (
        <div className="sp" ref={rootRef} onScroll={e => { if (e.target === rootRef.current) scroll.current = e.currentTarget.scrollTop; }}>
            <style>{css}</style>
            <div className="sp-wrap" style={cur ? undefined : { maxWidth: 1480, paddingTop: 26 }}>
                {setMissing && <div role="status" style={{ marginBottom: 14, color: "var(--amber)", fontSize: 13 }}>The {universe === "fo" ? "F&O" : "Nifty 500"} list didn't load, so all stocks are shown. <button className="sp-link" onClick={() => loadSet(universe)}>Try again</button></div>}
                {cur ? (
                    <Detail key={cur.id} s={cur} data={screens[cur.id]} fresh={fresh[cur.id]} prevDate={prevDate} tf={tfs[cur.id]} setTf={v => setTfs({ ...tfs, [cur.id]: v })}
                        siblings={cur.cat ? SCREENS.filter(s => s.cat === cur.cat).map(s => ({ ...s, count: screens[s.id].ready ? screens[s.id].rows.length : "" })) : []}
                        onOpen={open} onBack={back} tk={tk} T={T} industryMap={industryMap} onTechnoFundaScan={onTechnoFundaScan} rootRef={rootRef} saved={detail.current} keep={detail} flash={flash} />
                ) : (
                    <>
                        <div className="ts-head">
                            <div>
                                <h1>{totals.ready ? `${totals.all.toLocaleString("en-IN")} stocks have a setup` : "Finding today's setups"}</h1>
                                <p>{updated ? `Scanned ${fmtDay(istDay(updated))}.` : ""}{totals.fresh ? ` ${totals.fresh.toLocaleString("en-IN")} are new since your visit on ${fmtDay(prevDate, false)}.` : ""}
                                    {totals.failed && !loadingAny ? <> {totals.failed} {totals.failed === 1 ? "screen" : "screens"} didn't load. <button className="sp-link" onClick={() => loadTables()}>Try again</button></> : null}</p>
                            </div>
                            {segment}
                        </div>
                        <Cycle phases={phases} active={group} onPick={setGroup} tk={tk} />
                        <div className="ts-cols">
                            <div style={{ minWidth: 0 }}>
                                <div className="ts-bar">
                                    <div className="sp-tabs" role="group" aria-label="Screen type">
                                        <button className="sp-tab" aria-pressed={!group} onClick={() => setGroup(null)}>All screens</button>
                                        {CATS.map(c => <button key={c.id} className="sp-tab" aria-pressed={group === c.id || (!!group && c.phase === group)} onClick={() => setGroup(c.id)}>{c.name}</button>)}
                                    </div>
                                    <div className="sp-find"><span>{Icon.search}</span><input ref={searchRef} className="sp-input" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } }} placeholder="Find a screen" aria-label="Find a screen" style={{ paddingLeft: 31, width: 156, height: 32 }} /></div>
                                </div>
                                <div className="ts-caps" aria-hidden="true"><span>Screen</span><span>First matches</span><span>New</span><span>Avg 3M</span><span>Stocks</span><span /></div>
                                {sections.map(c => (
                                    <section key={c.id} className="ts-sec">
                                        <div><h2><i style={{ background: c.id === "pinned" ? "var(--tx)" : catHue(tk, c.id) }} />{c.name}</h2><p>{c.note}</p></div>
                                        <div>{c.list.map(row)}</div>
                                    </section>
                                ))}
                                {!sections.length && <div className="sp-empty"><h2>No screen called “{query.trim()}”</h2><p>Try a setup, such as breakout, pullback or tight base.</p><button className="sp-btn" onClick={() => { setQuery(""); setGroup(null); }}>Show all screens</button></div>}
                            </div>
                            <aside className="ts-rail">
                                <h2>On the most screens</h2>
                                <p>Stocks that several bullish screens agree on.</p>
                                <div className="ts-tops">
                                    {screens.most.rows.slice(0, 12).map(r => (
                                        <button key={r.ticker} className="ts-top" data-tip={onNames(r.on)} onClick={e => openTicker && openTickerFromEvent(e, r.ticker, openTicker)}>
                                            <b>{plain(r.ticker)}</b><span className="n">{r.screens} screens</span>
                                            <span className="m">{titleCase(r.name)}</span>
                                            <span className="ts-dots" aria-hidden="true">{r.on.slice(0, 14).map(id => <i key={id} style={{ background: catHue(tk, SCREEN[id].cat) }} />)}</span>
                                        </button>
                                    ))}
                                    {!screens.most.ready && Array.from({ length: 6 }).map((_, i) => <div key={i} className="sp-skel" style={{ height: 34, margin: "9px 0" }} />)}
                                </div>
                                {screens.most.rows.length > 12 && <button className="sp-btn sm" style={{ width: "100%", marginTop: 10 }} onClick={() => open("most")}>See all {screens.most.rows.length.toLocaleString("en-IN")}</button>}
                            </aside>
                        </div>
                    </>
                )}
            </div>
            <Tooltip rootRef={rootRef} tk={tk} />
            {toast && <div role="status" style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "var(--tx)", color: "var(--bg)", padding: "10px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 100 }}>{toast}</div>}
        </div>
    );
}
