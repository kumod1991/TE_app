/*
 ForumThreadRedesign.jsx — paste-in for ForumModule.jsx
 Fixes the thread page you screenshotted. Three root causes:

 1. renderMarkdown turned every "\n" into <br/> AFTER wrapping lists, so
    <br/> landed between <li> items (the huge bullet gaps) and after headings.
    -> Replaced with a real block parser. Output is clean HTML, styled by CSS.
 2. GLOBAL_CSS was defined but never injected, so none of the shared styles ran.
    -> Inject it (plus ARTICLE_CSS below) in the Root component.
 3. Reading order was backwards: bull/bear cards sat above the summary and the
    key numbers sat at the very bottom.
    -> Title > byline > key numbers > article > bull/bear/risks > discussion,
       with a sticky "Contents" rail on desktop.

 STEP 1: DELETE the old `function renderMarkdown` and paste everything below
         down to (and including) ThesisRail in its place / above ThreadView.
*/

// ─── Markdown (block parser) ──────────────────────────────────────────────────
const mdEsc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mdSlug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function mdInline(raw) {
  return mdEsc(raw)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function extractHeadings(md) {
  return String(md || "").split("\n")
    .map(l => l.match(/^##\s+(.+)$/)).filter(Boolean)
    .map(m => ({ id: `h-${mdSlug(m[1])}`, text: m[1].replace(/\*+/g, "") }));
}

function renderMarkdown(md, { article = false } = {}) {
  if (!md) return "";
  const lines = String(md).replace(/\r/g, "").split("\n");
  const out = []; let para = []; let i = 0;
  const flush = () => { if (para.length) { out.push(`<p>${para.map(mdInline).join("<br/>")}</p>`); para = []; } };
  const LI = /^\s*([-*]|\d+\.)\s+(.+)$/;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush(); const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre><code>${mdEsc(buf.join("\n"))}</code></pre>`); continue;
    }
    const h = line.match(/^(#{1,3})\s+(.+)$/);
    if (h) { flush(); out.push(`<h${h[1].length} id="h-${mdSlug(h[2])}">${mdInline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^---+\s*$/.test(line)) { flush(); out.push("<hr/>"); i++; continue; }
    if (/^>\s?/.test(line)) {
      flush(); const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${buf.map(mdInline).join("<br/>")}</blockquote>`); continue;
    }
    const li = line.match(LI);
    if (li) {
      flush(); const ordered = /\d/.test(li[1]); const items = [];
      while (i < lines.length) { const m = lines[i].match(LI); if (!m) break; items.push(m[2]); i++; }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map(t => `<li>${mdInline(t)}</li>`).join("")}</${tag}>`); continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    para.push(line); i++;
  }
  flush();
  return `<div class="te-md ${article ? "te-md--article" : "te-md--compact"}">${out.join("")}</div>`;
}

// ─── Article typography (inject next to GLOBAL_CSS) ───────────────────────────
// Colours come from CSS variables set on the wrapper (see ThesisArticle).
const ARTICLE_CSS = `
  .te-md { color: var(--md-text); overflow-wrap: anywhere; }
  .te-md > :first-child { margin-top: 0 !important; }
  .te-md > :last-child { margin-bottom: 0 !important; }
  .te-md p { margin: 0 0 1em; }
  .te-md h1, .te-md h2, .te-md h3 { font-family: 'IBM Plex Sans', sans-serif; line-height: 1.3; letter-spacing: -0.012em; color: var(--md-text); }
  .te-md ul, .te-md ol { margin: 0 0 1.1em; padding-left: 1.3em; }
  .te-md li { margin: 0.4em 0; padding-left: 0.2em; }
  .te-md li::marker { color: var(--md-muted); }
  .te-md strong { font-weight: 700; }
  .te-md a { color: var(--md-accent); text-underline-offset: 3px; }
  .te-md hr { border: 0; border-top: 1px solid var(--md-border); margin: 1.6em 0; }
  .te-md blockquote { margin: 1.2em 0; padding: 0.1em 0 0.1em 1.1em; border-left: 3px solid var(--md-accent); color: var(--md-sub); font-style: italic; }
  .te-md code { font-family: 'IBM Plex Mono', monospace; font-size: 0.86em; background: var(--md-fill); padding: 0.15em 0.4em; border-radius: 5px; }
  .te-md pre { background: var(--md-fill); padding: 14px 16px; border-radius: 10px; overflow-x: auto; margin: 1.2em 0; }
  .te-md pre code { background: none; padding: 0; }

  .te-md--article { font-family: Georgia, 'Iowan Old Style', 'Palatino Linotype', serif; font-size: 17px; line-height: 1.78; }
  .te-md--article h2 { font-size: 1.28em; font-weight: 700; margin: 2em 0 0.6em; padding-top: 1.1em; border-top: 1px solid var(--md-border); scroll-margin-top: 24px; }
  .te-md--article > h2:first-child { border-top: 0; padding-top: 0; }
  .te-md--article h3 { font-size: 1.05em; font-weight: 700; margin: 1.5em 0 0.4em; }

  .te-md--compact { font-family: inherit; font-size: 14px; line-height: 1.65; }
  .te-md--compact h1, .te-md--compact h2, .te-md--compact h3 { font-size: 1.05em; font-weight: 700; margin: 1.1em 0 0.3em; }
  .te-md--compact p { margin: 0 0 0.7em; }
  .te-md--compact ul, .te-md--compact ol { margin-bottom: 0.7em; }
  .te-md--compact li { margin: 0.25em 0; }
`;

// ─── Case card (bull / bear / risks) ──────────────────────────────────────────
function CaseCard({ id, title, icon, color, text, T, span }) {
  return (
    <div id={id} style={{ gridColumn: span ? "1 / -1" : "auto", background: T.bg, border: `1px solid ${T.border}`, borderLeft: `3px solid ${color}`, borderRadius: R.md, padding: "18px 20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, fontSize: 14, fontWeight: 700, color }}>
        <Icon name={icon} size={13} color={color} strokeWidth={2.3} />{title}
      </div>
      <div dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
    </div>
  );
}

// ─── Thesis article (replaces the whole "OP Card" block) ──────────────────────
function ThesisArticle({ thread, T, isMobile, onTickerClick, myVote, onVote, onToggleBookmark, onLoginRequired, session }) {
  const railColor = (TAG_META[thread.thesis_type] || {}).color || T.accent;
  const words = [thread.body, thread.bull_case, thread.bear_case, thread.risks].join(" ").split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.round(words / 210));
  const pad = isMobile ? "0 20px" : "0 48px";
  const metrics = [
    thread.target_price ? { label: "Target price", value: `₹${Number(thread.target_price).toLocaleString("en-IN")}` } : null,
    thread.time_horizon ? { label: "Time horizon", value: thread.time_horizon } : null,
    thread.expected_cagr ? { label: "Expected CAGR", value: `~${thread.expected_cagr}%`, color: T.green } : null,
  ].filter(Boolean);
  const hasCases = thread.bull_case || thread.bear_case || thread.risks;

  return (
    <article
      style={{
        "--md-text": T.text, "--md-sub": T.subtext, "--md-muted": T.muted, "--md-border": T.border,
        "--md-accent": T.accent, "--md-fill": T.mutedFill,
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.xl, boxShadow: elevate(T, 2),
        overflow: "hidden", marginBottom: 20, fontFamily: "'IBM Plex Sans', sans-serif",
      }}
    >
      <div style={{ height: 2, background: withAlpha(railColor, 0.6) }} />

      {/* Header */}
      <header style={{ padding: isMobile ? "24px 20px 0" : "40px 48px 0" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {thread.ticker && <TickerBadge ticker={thread.ticker} T={T} onTickerClick={onTickerClick} size="lg" />}
          {thread.thesis_type && <ThesisTypeBadge type={thread.thesis_type} T={T} />}
          {(thread.tags || []).map(tag => (
            <span key={tag} style={{ fontSize: 12, fontWeight: 600, color: T.muted }}>#{tag.toLowerCase()}</span>
          ))}
        </div>
        <h1 style={{ margin: "20px 0 22px", fontSize: isMobile ? 26 : 36, lineHeight: 1.2, fontWeight: 700, letterSpacing: "-0.022em", color: T.text, fontFamily: "Georgia, 'Iowan Old Style', 'Palatino Linotype', serif" }}>
          {thread.title}
        </h1>
        <div style={{ display: "flex", alignItems: "center", gap: 12, paddingBottom: 24 }}>
          <Avatar name={thread.author_display_name} size={38} T={T} />
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: T.text }}>{thread.author_display_name || "Anonymous"}</div>
            <div style={{ fontSize: 12.5, color: T.muted, marginTop: 1 }}>{timeAgo(thread.created_at)} · {mins} min read</div>
          </div>
        </div>
      </header>

      {/* Key numbers */}
      {metrics.length > 0 && (
        <div style={{ padding: pad, marginBottom: 8 }}>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${isMobile ? 1 : metrics.length}, 1fr)`, border: `1px solid ${T.border}`, borderRadius: R.md, overflow: "hidden", background: T.bg }}>
            {metrics.map((m, i) => (
              <div key={m.label} style={{ padding: "14px 20px", borderLeft: !isMobile && i > 0 ? `1px solid ${T.border}` : "none", borderTop: isMobile && i > 0 ? `1px solid ${T.border}` : "none" }}>
                <div style={{ fontSize: 12.5, color: T.muted, marginBottom: 4 }}>{m.label}</div>
                <div style={{ fontSize: 23, fontWeight: 600, color: m.color || T.text, fontFamily: "'IBM Plex Mono', monospace", letterSpacing: "-0.02em" }}>{m.value}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Body */}
      <div style={{ padding: isMobile ? "24px 20px 8px" : "32px 48px 8px" }}>
        <div dangerouslySetInnerHTML={{ __html: renderMarkdown(thread.body, { article: true }) }} />
        <MediaPreview items={thread.media_urls || []} T={T} />
      </div>

      {/* Bull / bear / risks */}
      {hasCases && (
        <section id="h-cases" style={{ padding: isMobile ? "24px 20px 8px" : "28px 48px 8px", scrollMarginTop: 24 }}>
          <h2 style={{ margin: "0 0 14px", fontSize: 20, fontWeight: 700, letterSpacing: "-0.012em", color: T.text }}>Bull, bear and risks</h2>
          <div style={{ display: "grid", gridTemplateColumns: isMobile || !(thread.bull_case && thread.bear_case) ? "1fr" : "1fr 1fr", gap: 14 }}>
            {thread.bull_case && <CaseCard title="Bull case" icon="trendUp" color={T.green} text={thread.bull_case} T={T} />}
            {thread.bear_case && <CaseCard title="Bear case" icon="trendDown" color={T.red} text={thread.bear_case} T={T} />}
            {thread.risks && <CaseCard title="Key risks" icon="alert" color={T.amber} text={thread.risks} T={T} span />}
          </div>
        </section>
      )}

      {/* Footer actions */}
      <footer style={{ margin: isMobile ? "24px 20px 0" : "32px 48px 0", padding: "18px 0 24px", borderTop: `1px solid ${T.border}`, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <VoteButton upvotes={thread.upvotes} downvotes={thread.downvotes} userVote={myVote} onVote={session ? onVote : null} onLoginRequired={onLoginRequired} T={T} />
        <BookmarkButton isSaved={!!thread.is_saved} onToggle={session ? onToggleBookmark : null} onLoginRequired={onLoginRequired} T={T} />
        <StatPill icon="message" value={thread.reply_count || 0} T={T} />
        {thread.view_count > 0 && <StatPill icon="eye" value={thread.view_count} T={T} />}
      </footer>
    </article>
  );
}

// ─── Sticky rail: contents + join-the-discussion nudge (desktop only) ─────────
function ThesisRail({ thread, replyCount, T, onJoin }) {
  const heads = useMemo(() => extractHeadings(thread.body), [thread.body]);
  const items = [
    ...heads,
    ...((thread.bull_case || thread.bear_case || thread.risks) ? [{ id: "h-cases", text: "Bull, bear and risks" }] : []),
    { id: "discussion", text: `Discussion (${replyCount})` },
  ];
  const [active, setActive] = useState(items[0]?.id);

  useEffect(() => {
    const els = items.map(i => document.getElementById(i.id)).filter(Boolean);
    if (!els.length) return;
    const io = new IntersectionObserver(entries => {
      const hit = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (hit) setActive(hit.target.id);
    }, { rootMargin: "-8% 0px -70% 0px" });
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  }, [thread.id, items.length]); // eslint-disable-line

  const go = id => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <aside style={{ position: "sticky", top: 24, display: "flex", flexDirection: "column", gap: 16, fontFamily: "'IBM Plex Sans', sans-serif" }}>
      <nav style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: "16px 8px 10px", boxShadow: elevate(T, 1) }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: T.text, padding: "0 12px 10px" }}>In this thesis</div>
        {items.map(it => (
          <button key={it.id} onClick={() => go(it.id)} style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 12px", border: "none", background: "transparent", cursor: "pointer", fontSize: 13, lineHeight: 1.4, color: active === it.id ? T.text : T.muted, fontWeight: active === it.id ? 700 : 500, borderLeft: `2px solid ${active === it.id ? T.accent : "transparent"}`, transition: `color ${MOTION.fast}` }}>
            {it.text}
          </button>
        ))}
      </nav>

      <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: "18px 18px 16px", boxShadow: elevate(T, 1) }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: T.text, marginBottom: 6 }}>Agree or disagree?</div>
        <div style={{ fontSize: 12.5, color: T.muted, lineHeight: 1.55, marginBottom: 14 }}>
          Share your view, or challenge the assumptions. The best replies add a number or a source.
        </div>
        <button onClick={onJoin} style={{ width: "100%", padding: "10px 14px", background: T.text, color: T.bg, border: "none", borderRadius: R.sm, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
          Add your take
        </button>
      </div>
    </aside>
  );
}

/* ═══════════════════ INTEGRATION ═══════════════════

 STEP 2 — Root component (ForumModule): inject the styles that were never running.
   Replace the existing <style>{`@keyframes slideInBottom ...`}</style> with:
     <style>{GLOBAL_CSS + ARTICLE_CSS + `@keyframes slideInBottom { from { opacity:0; transform:translateY(16px);} to { opacity:1; transform:translateY(0);} }`}</style>
   and add className="te-forum" to the outer <div> right below it.

 STEP 3 — ThreadView: change
     const { isMobile } = useViewport();
   to
     const { isMobile, isTablet } = useViewport();
     const wide = !isMobile && !isTablet;

 STEP 4 — ThreadView return: widen the container (maxWidth 1100 -> 1120) and wrap
   everything after the Back/Actions row (OP card, reply composer, replies,
   login prompt) in a two-column grid:

     <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0,1fr) 272px" : "minmax(0,1fr)", gap: 40, alignItems: "start" }}>
       <div>
         <ThesisArticle
           thread={thread} T={T} isMobile={isMobile} session={session}
           onTickerClick={onTickerClick} onLoginRequired={onLoginRequired}
           myVote={myThreadVote} onVote={(v) => handleVote(thread.id, "thread", v)}
           onToggleBookmark={handleToggleBookmark}
         />
         ...existing "Reply Composer" block, but add id="discussion" to its outer <div>
            (if !session, put id="discussion" on the login prompt instead)...
         ...existing replies section...
         ...existing !session login prompt...
       </div>
       {wide && (
         <ThesisRail
           thread={thread} replyCount={replies.length} T={T}
           onJoin={() => document.getElementById("discussion")?.scrollIntoView({ behavior: "smooth", block: "start" })}
         />
       )}
     </div>

   Then DELETE the old "OP Card" block (from `{/* OP Card */}` to its closing </div>).

 STEP 5 — ReplyCard & ReplyComposer preview already call renderMarkdown(...) with
   one argument, so they automatically get the compact style. No change needed.
*/
