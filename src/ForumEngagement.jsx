/*
 ForumEngagement.jsx — paste-in block for ForumModule.jsx
 Place these components ABOVE `function ForumFeed`. They reuse the module's
 existing helpers (Icon, Avatar, TickerBadge, withAlpha, elevate, MOTION, R,
 sbFetch, useToken). No new imports needed.

 What this adds (the reasons forums stay empty -> the fixes):
 1. QuickComposer   : post a take in ~10 seconds, inline, no modal (was: 2-step modal needing title + analysis)
 2. DailyPrompt     : a fresh question each day, one click to answer
 3. ActivityStrip   : "alive" signal (posts / replies / people in last 24h)
 4. FeedEmptyState  : turns an empty feed into a first-post invitation
 5. NeedsTake       : "Be the first to reply" nudge on unanswered cards
*/

const DAILY_PROMPTS = [
  "Which Nifty sector will lead the next quarter, and why?",
  "One stock you'd buy today and hold for 3 years?",
  "What's the most overrated stock in India right now?",
  "Which earnings result surprised you most this season?",
  "Where do you see Nifty 12 months from now?",
  "Your biggest investing mistake this year, and the lesson?",
  "A small-cap everyone is ignoring that deserves a look?",
];
const todaysPrompts = () => {
  const d = Math.floor(Date.now() / 86400000);
  return [0, 1, 2].map(i => DAILY_PROMPTS[(d + i) % DAILY_PROMPTS.length]);
};

// ─── 1. Quick composer ────────────────────────────────────────────────────────
function QuickComposer({ session, T, prefill, onPosted, onLoginRequired, onExpand }) {
  const getToken = useToken();
  const [text, setText] = useState("");
  const [ticker, setTicker] = useState("");
  const [type, setType] = useState("Bullish");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (prefill) setText(prefill); }, [prefill]);

  const submit = async () => {
    const t = text.trim();
    if (t.length < 10) { setErr("Add a bit more detail (10+ characters)."); return; }
    setBusy(true); setErr("");
    try {
      const res = await sbFetch("forum_threads", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          author_id: session.user.id,
          author_display_name: session.user.user_metadata?.full_name || session.user.email?.split("@")[0] || "Anonymous",
          ticker: ticker.trim().toUpperCase() || null,
          title: t.split("\n")[0].slice(0, 140),
          body: t, tags: [], media_urls: [], thesis_type: type,
        }),
      }, await getToken());
      setText(""); setTicker("");
      onPosted?.(Array.isArray(res) ? res[0] : res);
    } catch (e) { setErr(e.message || "Could not post. Try again."); }
    finally { setBusy(false); }
  };

  const types = ["Bullish", "Bearish", "Neutral"];
  const tColor = ty => ty === "Bullish" ? T.green : ty === "Bearish" ? T.red : T.subtext;

  if (!session) {
    return (
      <div onClick={onLoginRequired} style={{ cursor: "pointer", padding: "16px 20px", marginBottom: 16, background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, color: T.muted, fontSize: 14 }}>
        Log in to share your view on a stock…
      </div>
    );
  }
  return (
    <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: "14px 16px", marginBottom: 16, boxShadow: elevate(T, 1) }}>
      <div style={{ display: "flex", gap: 12 }}>
        <Avatar name={session.user.user_metadata?.full_name || session.user.email} size={34} T={T} />
        <textarea
          value={text} onChange={e => setText(e.target.value)} rows={text.length > 80 ? 3 : 2}
          placeholder="What's your view on a stock or the market today?"
          style={{ flex: 1, border: "none", outline: "none", resize: "none", background: "transparent", color: T.text, fontSize: 15, lineHeight: 1.55, fontFamily: "inherit" }}
        />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10, paddingTop: 10, borderTop: `1px solid ${T.borderSubtle}` }}>
        <input
          value={ticker} onChange={e => setTicker(e.target.value.toUpperCase())} placeholder="Ticker"
          style={{ width: 96, padding: "6px 10px", borderRadius: R.sm, border: `1px solid ${T.border}`, background: T.mutedFill, color: T.text, fontSize: 12, fontWeight: 700, fontFamily: "'IBM Plex Mono', monospace", outline: "none" }}
        />
        <div style={{ display: "flex", gap: 4 }}>
          {types.map(ty => (
            <button key={ty} type="button" onClick={() => setType(ty)} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "6px 11px", borderRadius: R.sm, cursor: "pointer", fontSize: 12, fontWeight: 700, border: `1px solid ${type === ty ? tColor(ty) : T.border}`, background: type === ty ? withAlpha(tColor(ty), 0.1) : "transparent", color: type === ty ? tColor(ty) : T.subtext }}>
              {THESIS_ICON[ty] && <Icon name={THESIS_ICON[ty]} size={11} color="currentColor" strokeWidth={2.2} />}{ty}
            </button>
          ))}
        </div>
        <button type="button" onClick={onExpand} style={{ marginLeft: "auto", background: "none", border: "none", color: T.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
          Write a full thesis
        </button>
        <button type="button" onClick={submit} disabled={busy || text.trim().length < 10} style={{ padding: "8px 20px", background: T.text, color: T.bg, border: "none", borderRadius: R.sm, fontSize: 13, fontWeight: 700, cursor: "pointer", opacity: busy || text.trim().length < 10 ? 0.45 : 1 }}>
          {busy ? "Posting…" : "Post"}
        </button>
      </div>
      {err && <div style={{ marginTop: 8, fontSize: 12, color: T.red }}>{err}</div>}
    </div>
  );
}

// ─── 2. Daily prompt ──────────────────────────────────────────────────────────
function DailyPrompt({ T, onPick }) {
  const prompts = useMemo(todaysPrompts, []);
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.muted, marginBottom: 8 }}>Today's questions. Tap one to answer it.</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {prompts.map(p => (
          <button key={p} type="button" onClick={() => onPick(p)}
            style={{ textAlign: "left", padding: "9px 14px", background: T.mutedFill, border: `1px solid ${T.border}`, borderRadius: R.pill, color: T.text, fontSize: 12.5, fontWeight: 600, cursor: "pointer", transition: `border-color ${MOTION.fast}` }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = T.borderStrong)}
            onMouseLeave={e => (e.currentTarget.style.borderColor = T.border)}>
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── 3. Activity strip ────────────────────────────────────────────────────────
function ActivityStrip({ threads, T }) {
  const s = useMemo(() => {
    const cutoff = Date.now() - 86400000;
    const recent = threads.filter(t => new Date(t.created_at).getTime() > cutoff);
    return {
      posts: recent.length,
      people: new Set(recent.map(t => t.author_id)).size,
      replies: threads.reduce((n, t) => n + (t.reply_count || 0), 0),
    };
  }, [threads]);
  const Item = ({ v, l }) => (
    <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
      <span style={{ fontSize: 18, fontWeight: 700, color: T.text, fontFamily: "'IBM Plex Mono', monospace" }}>{v}</span>
      <span style={{ fontSize: 12, color: T.muted }}>{l}</span>
    </div>
  );
  return (
    <div style={{ display: "flex", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
      <Item v={s.posts} l="new theses today" />
      <Item v={s.people} l="people posting" />
      <Item v={s.replies} l="replies in total" />
    </div>
  );
}

// ─── 4. Empty state ───────────────────────────────────────────────────────────
function FeedEmptyState({ T, session, onStart, onLoginRequired, filter }) {
  const copy = filter === "saved" ? ["Nothing saved yet", "Tap the bookmark on any thesis to keep it here."]
    : filter === "mine" ? ["You haven't posted yet", "Share a quick take. It takes ten seconds."]
    : ["Be the first to start the discussion", "Pick a stock you follow and say why you like or dislike it."];
  return (
    <div style={{ textAlign: "center", padding: "64px 24px", background: T.surface, border: `1px dashed ${T.borderStrong}`, borderRadius: R.lg }}>
      <div style={{ display: "inline-flex", width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: "50%", border: `1px solid ${T.border}`, marginBottom: 14 }}>
        <Icon name="pulse" size={18} color={T.muted} strokeWidth={1.7} />
      </div>
      <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>{copy[0]}</div>
      <div style={{ fontSize: 13.5, color: T.muted, marginBottom: 18 }}>{copy[1]}</div>
      <button onClick={session ? onStart : onLoginRequired} style={{ padding: "10px 24px", background: T.text, color: T.bg, border: "none", borderRadius: R.sm, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
        Post your first take
      </button>
    </div>
  );
}

// ─── 5. Needs-a-take nudge (use inside ThreadCard footer) ─────────────────────
function NeedsTake({ thread, T }) {
  if ((thread.reply_count || 0) > 0) return null;
  return (
    <span style={{ fontSize: 11, fontWeight: 700, color: T.accent, padding: "3px 9px", borderRadius: R.pill, background: withAlpha(T.accent, 0.1) }}>
      Be the first to reply
    </span>
  );
}

/* ═══════════════════ INTEGRATION (4 small edits) ═══════════════════

 A) ForumFeed state — add next to `const [search...]`:
    const [prefill, setPrefill] = useState("");

 B) Replace the "Page header" block's <p> line with <ActivityStrip threads={threads} T={T} />
    (and shorten the h1 to "What investors are saying").

 C) Directly above the sticky filter bar, insert:
    <QuickComposer
      session={session} T={T} prefill={prefill}
      onLoginRequired={onLoginRequired} onExpand={onNewThread}
      onPosted={(t) => { setThreads(ts => [t, ...ts]); addToast("Posted"); }}
    />
    <DailyPrompt T={T} onPick={setPrefill} />

 D) Replace the `displayed.length === 0 && (...)` block with:
    {displayed.length === 0 && (
      <FeedEmptyState T={T} session={session} filter={filter} onStart={onNewThread} onLoginRequired={onLoginRequired} />
    )}

 E) In ThreadCard footer, before <StatPill icon="message" .../> add:
    <NeedsTake thread={thread} T={T} />

 F) Unrelated but important: the "Hot" tab filters upvotes>0, so a young forum
    shows nothing there. Change it to order by recent activity:
    if (filter === "trending") qs += `&created_at=gte.${new Date(Date.now()-7*864e5).toISOString()}`;

 G) Cold start: before announcing, post 8–10 real theses yourself under
    different tickers (RELIANCE, TCS, HDFCBANK, ...). Empty rooms stay empty.
*/
