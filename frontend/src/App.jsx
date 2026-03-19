/**
 * CryptoTruth — Full React Frontend v2
 * ======================================
 * New in v2:
 *   - URL submission mode
 *   - Image upload mode (OCR)
 *   - Real-time score updates via WebSocket
 *   - Moderator dashboard
 *   - Leaderboard page
 *   - Live feed indicator
 */

import { useState, useEffect, useRef, createContext, useContext, useCallback } from "react";

const API = import.meta.env.VITE_API_URL || "http://localhost:3000/api";
const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:3000/ws";

// ── Auth Context ──────────────────────────────────────────────────────────────
const AuthCtx = createContext(null);
function AuthProvider({ children }) {
  const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem("user")); } catch { return null; } });
  const token = localStorage.getItem("token");
  const login = (u, t) => { localStorage.setItem("user", JSON.stringify(u)); localStorage.setItem("token", t); setUser(u); };
  const logout = () => { localStorage.removeItem("user"); localStorage.removeItem("token"); setUser(null); };
  return <AuthCtx.Provider value={{ user, token, login, logout }}>{children}</AuthCtx.Provider>;
}
const useAuth = () => useContext(AuthCtx);

// ── API helper ────────────────────────────────────────────────────────────────
async function apiFetch(path, opts = {}, token = null) {
  const headers = { ...(!opts.body || opts.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...opts.headers };
  const res = await fetch(`${API}${path}`, { ...opts, headers });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Request failed");
  return json;
}

// ── WebSocket hook ────────────────────────────────────────────────────────────
function useWebSocket(newsId, onUpdate) {
  const wsRef = useRef(null);
  useEffect(() => {
    if (!newsId) return;
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: "subscribe", newsId }));
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "score_update" && msg.newsId === newsId) onUpdate(msg);
      } catch {}
    };
    ws.onerror = () => {};
    return () => ws.close();
  }, [newsId]);
}

// ── Score Badge ───────────────────────────────────────────────────────────────
function ScoreBadge({ score, verdict, size = "sm" }) {
  const cfg = { fake: "bg-red-100 text-red-700 border-red-200", real: "bg-green-100 text-green-700 border-green-200", uncertain: "bg-amber-100 text-amber-700 border-amber-200" };
  const pct = Math.round((score ?? 0.5) * 100);
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold ${size === "lg" ? "text-sm" : "text-xs"} ${cfg[verdict] || cfg.uncertain}`}>
      {verdict === "fake" ? "🚨" : verdict === "real" ? "✅" : "⚠️"} {verdict?.toUpperCase()} · {pct}%
    </span>
  );
}

// ── Gauge Bar ─────────────────────────────────────────────────────────────────
function GaugeBar({ score }) {
  const pct = Math.round((score ?? 0.5) * 100);
  const color = pct >= 60 ? "bg-red-500" : pct <= 40 ? "bg-green-500" : "bg-amber-400";
  return (
    <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
      <div className={`h-2 rounded-full transition-all duration-700 ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// ── News Card ─────────────────────────────────────────────────────────────────
function NewsCard({ article, onNavigate }) {
  const preview = article.content.length > 160 ? article.content.slice(0, 160) + "…" : article.content;
  return (
    <div onClick={() => onNavigate(`/news/${article._id}`)}
         className="bg-white border border-gray-200 rounded-2xl p-5 hover:shadow-md transition-all cursor-pointer group">
      <div className="flex items-start justify-between gap-3 mb-3">
        <p className="text-sm text-gray-800 flex-1 leading-relaxed group-hover:text-gray-900">{preview}</p>
        <ScoreBadge score={article.finalScore} verdict={article.verdict} />
      </div>
      <GaugeBar score={article.finalScore} />
      <div className="mt-3 flex items-center gap-4 text-xs text-gray-400 flex-wrap">
        <span>🤖 {Math.round(article.aiScore.fakeProbability * 100)}% AI</span>
        <span>👥 {article.humanScore.totalVotes} votes</span>
        {article.sourceUrl && <span className="text-indigo-400">🔗 {new URL(article.sourceUrl).hostname.replace("www.","")}</span>}
        {article.tags?.length > 0 && <span>{article.tags.slice(0,3).map(t => `#${t}`).join(" ")}</span>}
        <span className="ml-auto">{new Date(article.createdAt).toLocaleDateString()}</span>
      </div>
    </div>
  );
}

// ── Feed Page ─────────────────────────────────────────────────────────────────
function FeedPage({ onNavigate }) {
  const [articles, setArticles] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [filter, setFilter]     = useState("all");
  const [sort, setSort]         = useState("newest");

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ sort, ...(filter !== "all" && { verdict: filter }), limit: 30 });
    apiFetch(`/news?${q}`).then(r => setArticles(r.data)).catch(console.error).finally(() => setLoading(false));
  }, [filter, sort]);

  const FILTERS = ["all","fake","real","uncertain"];
  const SORTS   = [["newest","Newest"],["most_votes","Most Voted"],["highest_fake","Most Suspicious"]];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex gap-2">
          {FILTERS.map(f => (
            <button key={f} onClick={() => setFilter(f)}
                    className={`px-3 py-1 rounded-full text-sm font-medium transition-colors
                      ${filter===f ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
              {f.charAt(0).toUpperCase()+f.slice(1)}
            </button>
          ))}
        </div>
        <select value={sort} onChange={e => setSort(e.target.value)}
                className="text-sm border border-gray-200 rounded-lg px-3 py-1.5 text-gray-600 focus:outline-none">
          {SORTS.map(([v,l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="text-center py-16 text-gray-300 text-4xl animate-pulse">⟳</div>
      ) : articles.length === 0 ? (
        <p className="text-center py-16 text-gray-400">No articles. <button onClick={() => onNavigate("/submit")} className="text-indigo-500 underline">Submit the first one!</button></p>
      ) : (
        <div className="space-y-4">{articles.map(a => <NewsCard key={a._id} article={a} onNavigate={onNavigate} />)}</div>
      )}
    </div>
  );
}

// ── Submit Page ───────────────────────────────────────────────────────────────
function SubmitPage({ onNavigate }) {
  const { token } = useAuth();
  const [mode, setMode]     = useState("text"); // text | url | image
  const [content, setContent] = useState("");
  const [url, setUrl]       = useState("");
  const [file, setFile]     = useState(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError]   = useState("");

  const handleSubmit = async () => {
    setLoading(true); setError(""); setResult(null);
    try {
      let r;
      if (mode === "text") {
        if (content.trim().length < 20) throw new Error("Text must be at least 20 characters");
        r = await apiFetch("/news", { method: "POST", body: JSON.stringify({ content: content.trim() }) }, token);
      } else if (mode === "url") {
        if (!url.startsWith("http")) throw new Error("Enter a valid URL starting with http");
        r = await apiFetch("/news", { method: "POST", body: JSON.stringify({ content: url, sourceUrl: url }) }, token);
      } else {
        if (!file) throw new Error("Please select an image file");
        const fd = new FormData();
        fd.append("file", file);
        // Hit ML API directly for image, then store via backend
        const mlRes = await fetch(`${API.replace("/api", "")}:8000/predict/image`, { method: "POST", body: fd });
        const mlJson = await mlRes.json();
        if (!mlRes.ok) throw new Error(mlJson.detail || "OCR failed");
        // Now submit the extracted text to backend
        const text = mlJson.extracted_text || "Image submitted";
        r = await apiFetch("/news", { method: "POST", body: JSON.stringify({ content: text }) }, token);
      }
      setResult(r.data);
      setContent(""); setUrl(""); setFile(null);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const MODES = [["text","📝 Text"],["url","🔗 URL"],["image","🖼️ Image"]];

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold mb-6 text-gray-900">Submit News for Analysis</h1>

      {/* Mode tabs */}
      <div className="flex gap-2 mb-4">
        {MODES.map(([m,l]) => (
          <button key={m} onClick={() => { setMode(m); setError(""); setResult(null); }}
                  className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors
                    ${mode===m ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>{l}</button>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-6 space-y-4">
        {mode === "text" && (
          <textarea rows={6} value={content} onChange={e => setContent(e.target.value)}
                    placeholder="Paste news content here (headline + body)..."
                    className="w-full border border-gray-200 rounded-xl p-3 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        )}
        {mode === "url" && (
          <input type="url" value={url} onChange={e => setUrl(e.target.value)}
                 placeholder="https://cointelegraph.com/news/..."
                 className="w-full border border-gray-200 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        )}
        {mode === "image" && (
          <div className="border-2 border-dashed border-gray-200 rounded-xl p-8 text-center">
            <input type="file" accept="image/*" onChange={e => setFile(e.target.files[0])}
                   className="hidden" id="imgUpload" />
            <label htmlFor="imgUpload" className="cursor-pointer">
              {file ? (
                <p className="text-sm text-indigo-600 font-medium">📎 {file.name}</p>
              ) : (
                <>
                  <p className="text-3xl mb-2">🖼️</p>
                  <p className="text-sm text-gray-500">Click to upload screenshot (JPG/PNG)</p>
                </>
              )}
            </label>
          </div>
        )}

        {error && <p className="text-red-500 text-sm bg-red-50 rounded-lg px-3 py-2">{error}</p>}

        <button onClick={handleSubmit} disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-colors">
          {loading ? (
            <span className="inline-flex items-center gap-2"><span className="animate-spin">⟳</span> Analysing...</span>
          ) : "Analyse & Submit"}
        </button>
      </div>

      {result && (
        <div className="mt-5 bg-white border border-gray-200 rounded-2xl p-6">
          <div className="flex items-center gap-3 mb-4">
            <ScoreBadge score={result.finalScore} verdict={result.verdict} size="lg" />
            <span className="text-sm text-gray-500">Analysis complete</span>
          </div>
          <GaugeBar score={result.finalScore} />
          <div className="grid grid-cols-3 gap-3 mt-4 text-center text-sm">
            <div className="bg-red-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Fake Prob</p>
              <p className="text-2xl font-bold text-red-500">{Math.round(result.aiScore.fakeProbability*100)}%</p>
            </div>
            <div className="bg-green-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Real Prob</p>
              <p className="text-2xl font-bold text-green-500">{Math.round(result.aiScore.realProbability*100)}%</p>
            </div>
            <div className="bg-indigo-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Confidence</p>
              <p className="text-2xl font-bold text-indigo-500">{Math.round(result.aiScore.confidence*100)}%</p>
            </div>
          </div>
          <button onClick={() => onNavigate(`/news/${result._id}`)} className="mt-4 text-sm text-indigo-600 hover:underline">View & vote on this article →</button>
        </div>
      )}
    </div>
  );
}

// ── Article Detail Page (with live WebSocket) ────────────────────────────────
function ArticlePage({ id, onNavigate }) {
  const { token, user } = useAuth();
  const [article, setArticle] = useState(null);
  const [userVote, setUserVote] = useState(null);
  const [voting, setVoting]   = useState(false);
  const [liveUpdate, setLiveUpdate] = useState(false);

  useEffect(() => {
    apiFetch(`/news/${id}`, {}, token).then(r => setArticle(r.data)).catch(console.error);
    if (token) apiFetch(`/news/${id}/votes`, {}, token).then(r => setUserVote(r.data.userVote)).catch(() => {});
  }, [id, token]);

  // Real-time score update via WebSocket
  useWebSocket(id, (msg) => {
    setArticle(prev => prev ? { ...prev, verdict: msg.verdict, finalScore: msg.finalScore, humanScore: msg.humanScore } : prev);
    setLiveUpdate(true);
    setTimeout(() => setLiveUpdate(false), 2000);
  });

  const handleVote = async (vote) => {
    if (!user) { onNavigate("/login"); return; }
    setVoting(true);
    try {
      const r = await apiFetch(`/news/${id}/vote`, { method: "POST", body: JSON.stringify({ vote }) }, token);
      setUserVote(vote);
      setArticle(prev => ({ ...prev, ...r.data }));
    } catch (e) { alert(e.message); }
    finally { setVoting(false); }
  };

  if (!article) return <div className="text-center py-16 text-gray-300 text-4xl animate-pulse">⟳</div>;

  return (
    <div className="max-w-2xl mx-auto">
      <button onClick={() => onNavigate("/")} className="text-sm text-indigo-500 hover:underline mb-5 block">← Back to feed</button>

      <div className="bg-white border border-gray-200 rounded-2xl p-6">
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          <ScoreBadge score={article.finalScore} verdict={article.verdict} size="lg" />
          {liveUpdate && <span className="text-xs text-emerald-500 animate-pulse font-medium">🔴 Live update</span>}
          {article.sourceUrl && (
            <a href={article.sourceUrl} target="_blank" rel="noopener noreferrer"
               className="text-xs text-indigo-400 hover:underline ml-auto">
              🔗 {new URL(article.sourceUrl).hostname.replace("www.","")} ↗
            </a>
          )}
        </div>

        <p className="text-gray-800 text-sm leading-relaxed mb-5">{article.content}</p>
        <GaugeBar score={article.finalScore} />

        {/* Score breakdown */}
        <div className="grid grid-cols-3 gap-3 mt-5">
          {[
            { label: "AI Score",    val: article.aiScore.fakeProbability,    color: "bg-purple-50 text-purple-600", note: `${article.aiScore.prediction} · ${Math.round(article.aiScore.confidence*100)}% conf` },
            { label: "Human Score", val: article.humanScore.fakeProbability, color: "bg-blue-50 text-blue-600",   note: `${article.humanScore.totalVotes} weighted votes` },
            { label: "Final Score", val: article.finalScore ?? 0.5,          color: "bg-indigo-50 text-indigo-600", note: "AI×0.6 + Human×0.4" },
          ].map(({ label, val, color, note }) => (
            <div key={label} className={`rounded-xl p-3 text-center ${color}`}>
              <p className="text-xs opacity-60 mb-1">{label}</p>
              <p className="text-2xl font-bold">{Math.round(val*100)}%</p>
              <p className="text-xs opacity-50 mt-1">{note}</p>
            </div>
          ))}
        </div>

        {/* Tags */}
        {article.tags?.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-4">
            {article.tags.map(t => <span key={t} className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">#{t}</span>)}
          </div>
        )}

        {/* Vote */}
        <div className="mt-6">
          <p className="text-sm font-medium text-gray-700 mb-3">Cast your verdict:</p>
          <div className="flex gap-3">
            {[["fake","🚨 Fake","red"],["real","✅ Real","green"]].map(([v,l,c]) => (
              <button key={v} onClick={() => handleVote(v)} disabled={voting}
                      className={`flex-1 py-2.5 rounded-xl font-semibold text-sm transition-all
                        ${userVote===v ? `bg-${c}-500 text-white shadow-md` : `bg-${c}-50 text-${c}-600 hover:bg-${c}-100`}`}>
                {l}
              </button>
            ))}
          </div>
          {!user && <p className="text-xs text-gray-400 text-center mt-2"><button onClick={() => onNavigate("/login")} className="text-indigo-500 underline">Login</button> to vote</p>}
          {userVote && <p className="text-xs text-center mt-2 text-gray-400">You voted: <strong>{userVote}</strong>. Change your mind anytime.</p>}
        </div>
      </div>
    </div>
  );
}

// ── Leaderboard Page ──────────────────────────────────────────────────────────
function LeaderboardPage() {
  const { token } = useAuth();
  const [stats, setStats] = useState(null);

  useEffect(() => {
    apiFetch("/mod/stats", {}, token).then(r => setStats(r.data)).catch(() => setStats(null));
  }, [token]);

  if (!stats) return <p className="text-center py-12 text-gray-400">Loading leaderboard...</p>;

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      {/* Platform stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          ["Total Articles", stats.news.total, "📰"],
          ["Flagged Fake",   stats.news.fake,  "🚨"],
          ["Confirmed Real", stats.news.real,  "✅"],
          ["Total Votes",    stats.votes.total,"👥"],
        ].map(([l,v,e]) => (
          <div key={l} className="bg-white border border-gray-200 rounded-2xl p-4 text-center">
            <p className="text-2xl">{e}</p>
            <p className="text-xl font-bold text-gray-800 mt-1">{v}</p>
            <p className="text-xs text-gray-400">{l}</p>
          </div>
        ))}
      </div>

      {/* Top users */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5">
        <h2 className="font-bold text-gray-900 mb-4">🏆 Top Contributors</h2>
        <div className="space-y-2">
          {(stats.topUsers || []).map((u, i) => (
            <div key={u._id} className="flex items-center gap-3 py-2 border-b border-gray-50 last:border-0">
              <span className="text-lg w-6 text-center">{["🥇","🥈","🥉"][i] || `${i+1}.`}</span>
              <span className="flex-1 font-medium text-gray-800">@{u.username}</span>
              <span className="text-xs text-gray-400">{u.totalVotes} votes</span>
              <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${u.reputation >= 80 ? "bg-green-100 text-green-700" : u.reputation < 40 ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-600"}`}>
                ⭐ {u.reputation}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Mod Dashboard ─────────────────────────────────────────────────────────────
function ModDashboard({ onNavigate }) {
  const { token, user } = useAuth();
  const [uncertain, setUncertain] = useState([]);
  const [fetching, setFetching]   = useState(false);
  const [verdict, setVerdict]     = useState({});

  useEffect(() => {
    if (user?.role !== "moderator" && user?.role !== "admin") return;
    apiFetch("/mod/news/uncertain", {}, token).then(r => setUncertain(r.data)).catch(console.error);
  }, [user, token]);

  const setTruth = async (id, truth) => {
    await apiFetch(`/mod/news/${id}/truth`, { method: "PATCH", body: JSON.stringify({ groundTruth: truth }) }, token);
    setVerdict(v => ({ ...v, [id]: truth }));
    setUncertain(u => u.filter(a => a._id !== id));
  };

  const triggerFetch = async () => {
    setFetching(true);
    try { await apiFetch("/mod/fetch", { method: "POST" }, token); alert("✅ News fetch triggered!"); }
    catch(e) { alert(e.message); }
    finally { setFetching(false); }
  };

  if (!user || (user.role !== "moderator" && user.role !== "admin"))
    return <p className="text-center py-12 text-gray-400">🔒 Moderator access required</p>;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">🛡️ Moderator Dashboard</h1>
        <button onClick={triggerFetch} disabled={fetching}
                className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-xl hover:bg-indigo-700 disabled:opacity-50">
          {fetching ? "⟳ Fetching..." : "📡 Fetch Live News"}
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-5">
        <h2 className="font-semibold text-gray-800 mb-4">⚠️ Uncertain Articles ({uncertain.length})</h2>
        {uncertain.length === 0 ? (
          <p className="text-gray-400 text-sm">No uncertain articles pending review.</p>
        ) : (
          <div className="space-y-4">
            {uncertain.map(a => (
              <div key={a._id} className="border border-gray-100 rounded-xl p-4">
                <p className="text-sm text-gray-800 mb-2">{a.content.slice(0,200)}…</p>
                <div className="flex items-center gap-3">
                  <ScoreBadge score={a.finalScore} verdict={a.verdict} />
                  <span className="text-xs text-gray-400">{a.humanScore?.totalVotes} votes</span>
                  <div className="ml-auto flex gap-2">
                    <button onClick={() => setTruth(a._id, "real")}
                            className="px-3 py-1 text-xs bg-green-100 text-green-700 rounded-lg hover:bg-green-200 font-medium">
                      ✅ Mark Real
                    </button>
                    <button onClick={() => setTruth(a._id, "fake")}
                            className="px-3 py-1 text-xs bg-red-100 text-red-700 rounded-lg hover:bg-red-200 font-medium">
                      🚨 Mark Fake
                    </button>
                    <button onClick={() => onNavigate(`/news/${a._id}`)}
                            className="px-3 py-1 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200">
                      View
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Auth Pages ────────────────────────────────────────────────────────────────
function AuthPage({ mode, onNavigate }) {
  const { login } = useAuth();
  const [form, setForm]     = useState({ username: "", email: "", password: "" });
  const [error, setError]   = useState("");
  const [loading, setLoading] = useState(false);

  const handle = async () => {
    setLoading(true); setError("");
    try {
      const r = await apiFetch(mode === "login" ? "/auth/login" : "/auth/register", { method: "POST", body: JSON.stringify(form) });
      login(r.data, r.token);
      onNavigate("/");
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  return (
    <div className="max-w-sm mx-auto mt-12">
      <div className="text-center mb-8">
        <div className="text-5xl mb-3">🔍</div>
        <h1 className="text-2xl font-bold text-gray-900">{mode === "login" ? "Welcome back" : "Join CryptoTruth"}</h1>
        <p className="text-sm text-gray-400 mt-1">{mode === "login" ? "Sign in to vote and shape the truth" : "Create your account"}</p>
      </div>
      <div className="bg-white border border-gray-200 rounded-2xl p-6 space-y-3">
        {mode === "register" && (
          <input placeholder="Username" value={form.username} onChange={e => setForm(f => ({...f, username: e.target.value}))}
                 className="w-full border border-gray-200 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        )}
        <input type="email" placeholder="Email" value={form.email} onChange={e => setForm(f => ({...f, email: e.target.value}))}
               className="w-full border border-gray-200 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        <input type="password" placeholder="Password" value={form.password} onChange={e => setForm(f => ({...f, password: e.target.value}))}
               className="w-full border border-gray-200 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        {error && <p className="text-red-500 text-sm bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        <button onClick={handle} disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold py-3 rounded-xl">
          {loading ? "⟳" : mode === "login" ? "Sign In" : "Create Account"}
        </button>
        <p className="text-center text-sm text-gray-400">
          {mode === "login"
            ? <span>No account? <button onClick={() => onNavigate("/register")} className="text-indigo-500 underline">Register</button></span>
            : <span>Have an account? <button onClick={() => onNavigate("/login")} className="text-indigo-500 underline">Sign in</button></span>}
        </p>
      </div>
    </div>
  );
}

// ── Nav ───────────────────────────────────────────────────────────────────────
function Nav({ path, onNavigate }) {
  const { user, logout } = useAuth();
  const isMod = user?.role === "moderator" || user?.role === "admin";
  const links = [["/ ","Feed"],["submit","Submit"],["leaderboard","🏆"],["mod","🛡️"]];

  return (
    <nav className="bg-white border-b border-gray-100 sticky top-0 z-50 backdrop-blur-sm bg-white/95">
      <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between">
        <button onClick={() => onNavigate("/")} className="font-bold text-gray-900 flex items-center gap-2">
          <span className="text-xl">🔍</span> CryptoTruth
        </button>
        <div className="flex items-center gap-1 text-sm">
          <button onClick={() => onNavigate("/")} className={`px-3 py-1.5 rounded-lg transition-colors ${path==="/" ? "bg-indigo-50 text-indigo-600 font-medium" : "text-gray-500 hover:text-gray-800"}`}>Feed</button>
          <button onClick={() => onNavigate("/submit")} className={`px-3 py-1.5 rounded-lg transition-colors ${path==="/submit" ? "bg-indigo-50 text-indigo-600 font-medium" : "text-gray-500 hover:text-gray-800"}`}>Submit</button>
          <button onClick={() => onNavigate("/leaderboard")} className="px-3 py-1.5 text-gray-500 hover:text-gray-800 rounded-lg">🏆</button>
          {isMod && <button onClick={() => onNavigate("/mod")} className="px-3 py-1.5 text-gray-500 hover:text-gray-800 rounded-lg">🛡️</button>}
          <div className="ml-2 pl-2 border-l border-gray-100 flex items-center gap-2">
            {user ? (
              <>
                <span className="text-xs text-gray-400">⭐{user.reputation}</span>
                <span className="text-xs text-gray-600 font-medium">@{user.username}</span>
                <button onClick={logout} className="text-xs text-red-400 hover:text-red-600">Logout</button>
              </>
            ) : (
              <>
                <button onClick={() => onNavigate("/login")} className="text-indigo-600 px-3 py-1.5 rounded-lg hover:bg-indigo-50">Login</button>
                <button onClick={() => onNavigate("/register")} className="bg-indigo-600 text-white px-3 py-1.5 rounded-lg hover:bg-indigo-700 text-xs font-medium">Register</button>
              </>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}

// ── App ───────────────────────────────────────────────────────────────────────
export default function App() {
  const [path, setPath] = useState(window.location.pathname);
  const navigate = (p) => { window.history.pushState({}, "", p); setPath(p); };
  useEffect(() => {
    const h = () => setPath(window.location.pathname);
    window.addEventListener("popstate", h);
    return () => window.removeEventListener("popstate", h);
  }, []);

  const renderPage = () => {
    if (path === "/")             return <FeedPage onNavigate={navigate} />;
    if (path === "/submit")       return <SubmitPage onNavigate={navigate} />;
    if (path === "/leaderboard")  return <LeaderboardPage />;
    if (path === "/mod")          return <ModDashboard onNavigate={navigate} />;
    if (path === "/login")        return <AuthPage mode="login" onNavigate={navigate} />;
    if (path === "/register")     return <AuthPage mode="register" onNavigate={navigate} />;
    if (path.startsWith("/news/")) return <ArticlePage id={path.split("/news/")[1]} onNavigate={navigate} />;
    return <FeedPage onNavigate={navigate} />;
  };

  return (
    <AuthProvider>
      <div className="min-h-screen bg-gray-50">
        <Nav path={path} onNavigate={navigate} />
        <main className="max-w-3xl mx-auto px-4 py-8">{renderPage()}</main>
      </div>
    </AuthProvider>
  );
}
