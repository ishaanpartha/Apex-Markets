import { useState, useEffect, useCallback, useRef, useMemo } from "react";

const STOCKS = [
  { symbol: "AAPL", name: "Apple Inc.", sector: "Technology" },
  { symbol: "MSFT", name: "Microsoft Corp.", sector: "Technology" },
  { symbol: "NVDA", name: "NVIDIA Corp.", sector: "Semiconductors" },
  { symbol: "GOOGL", name: "Alphabet Inc.", sector: "Technology" },
  { symbol: "AMZN", name: "Amazon.com Inc.", sector: "E-Commerce" },
  { symbol: "TSLA", name: "Tesla Inc.", sector: "Automotive" },
  { symbol: "META", name: "Meta Platforms", sector: "Social Media" },
  { symbol: "JPM", name: "JPMorgan Chase", sector: "Finance" },
];

const API_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-20250514";
const ANTHROPIC_VERSION = "2023-06-01";
const API_KEY = import.meta?.env?.VITE_ANTHROPIC_API_KEY || "";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url, options, timeoutMs = 20000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

function extractJsonArray(text) {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function getFallbackQuotes() {
  return STOCKS.map((s) => {
    const base = 80 + Math.random() * 420;
    const change = (Math.random() - 0.5) * 8;
    const changePct = (change / base) * 100;
    return {
      symbol: s.symbol,
      price: Number(base.toFixed(2)),
      change: Number(change.toFixed(2)),
      changePct: Number(changePct.toFixed(2)),
      source: "fallback",
    };
  });
}

function normalizeQuote(raw) {
  const price = Number(raw?.price);
  const change = Number(raw?.change ?? 0);
  const changePct = Number(raw?.changePct ?? 0);
  if (!raw?.symbol || Number.isNaN(price) || !Number.isFinite(price)) return null;
  return {
    symbol: String(raw.symbol).toUpperCase(),
    price,
    change: Number.isFinite(change) ? change : 0,
    changePct: Number.isFinite(changePct) ? changePct : 0,
    source: "live",
  };
}

async function anthropicRequest(messages, maxTokens = 1000) {
  if (!API_KEY) {
    throw new Error("Missing VITE_ANTHROPIC_API_KEY");
  }

  const response = await fetchWithTimeout(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": API_KEY,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const reason = data?.error?.message || data?.message || `${response.status} ${response.statusText}`;
    throw new Error(`Anthropic request failed: ${reason}`);
  }

  const text = (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  return text;
}

async function fetchStockPricesViaClaude() {
  const symbols = STOCKS.map((s) => s.symbol).join(", ");

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const text = await anthropicRequest(
        [
          {
            role: "user",
            content: `Search for the current stock prices of: ${symbols}. Return ONLY a JSON array, no markdown, no explanation. Format: [{"symbol":"AAPL","price":189.50,"change":1.23,"changePct":0.65}, ...]`,
          },
        ],
        1200,
      );

      const parsed = extractJsonArray(text);
      if (!parsed) throw new Error("Model response did not include valid JSON array");

      const normalized = parsed.map(normalizeQuote).filter(Boolean);
      if (!normalized.length) throw new Error("No valid quotes parsed");
      return normalized;
    } catch (error) {
      if (attempt === 2) throw error;
      await wait(900);
    }
  }

  throw new Error("Unable to fetch prices");
}

async function fetchAIAnalysis(stock) {
  try {
    const text = await anthropicRequest(
      [
        {
          role: "user",
          content: `Search for the latest news and analyst sentiment on ${stock.symbol} (${stock.name}). Then write a sharp 3-paragraph financial analysis covering: (1) recent price momentum and today's move of ${stock.changePct >= 0 ? "+" : ""}${stock.changePct?.toFixed(2)}%, (2) key business drivers and risks, (3) short-term outlook. Be direct and use financial terminology. Under 200 words total.`,
        },
      ],
      800,
    );

    return text || "Analysis unavailable.";
  } catch (error) {
    return `Analysis unavailable. ${error.message}`;
  }
}

function Sparkline({ data, positive }) {
  if (!data || data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const w = 80;
  const h = 28;
  const points = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - ((v - min) / range) * h;
      return `${x},${y}`;
    })
    .join(" ");
  const color = positive ? "#00e5a0" : "#ff4d6d";
  return (
    <svg width={w} height={h} style={{ display: "block" }}>
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" opacity="0.9" />
      <polygon points={`0,${h} ${points} ${w},${h}`} fill={color} opacity="0.08" />
    </svg>
  );
}

function StockRow({ stock, onSelect, selected }) {
  const isPos = (stock.change ?? 0) >= 0;
  return (
    <tr
      onClick={() => onSelect(stock.symbol)}
      style={{
        cursor: "pointer",
        background: selected ? "rgba(0,229,160,0.06)" : "transparent",
        borderLeft: selected ? "2px solid #00e5a0" : "2px solid transparent",
        transition: "all 0.15s",
      }}
    >
      <td style={{ padding: "12px 16px", fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, color: "#e8eaf0", fontSize: 13 }}>
        {stock.symbol}
        <div style={{ fontSize: 10, color: "#555e7a", fontWeight: 400, marginTop: 1 }}>{stock.sector}</div>
      </td>
      <td style={{ padding: "12px 8px", color: "#9aa3bf", fontSize: 12 }}>{stock.name}</td>
      <td style={{ padding: "12px 8px", fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, color: "#e8eaf0", fontSize: 14, textAlign: "right" }}>
        {stock.price != null ? `$${Number(stock.price).toFixed(2)}` : <span style={{ color: "#2a2f45", fontSize: 12 }}>fetching...</span>}
      </td>
      <td style={{ padding: "12px 8px", textAlign: "right" }}>
        {stock.price != null ? (
          <>
            <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, fontWeight: 600, color: isPos ? "#00e5a0" : "#ff4d6d" }}>
              {isPos ? "+" : ""}
              {Number(stock.change ?? 0).toFixed(2)}
            </span>
            <br />
            <span style={{ fontSize: 11, color: isPos ? "#00e5a0" : "#ff4d6d", opacity: 0.8 }}>
              {isPos ? "▲" : "▼"} {Math.abs(Number(stock.changePct ?? 0)).toFixed(2)}%
            </span>
          </>
        ) : (
          <span style={{ color: "#2a2f45", fontSize: 12 }}>—</span>
        )}
      </td>
      <td style={{ padding: "12px 16px" }}>
        <Sparkline data={stock.history} positive={isPos} />
      </td>
    </tr>
  );
}

function AIPanel({ stock, onClose }) {
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const prevSymbol = useRef(null);

  const loadAnalysis = useCallback(async (s) => {
    setLoading(true);
    setSummary("");
    setError(null);
    try {
      const text = await fetchAIAnalysis(s);
      setSummary(text);
    } catch {
      setError("Failed to load analysis.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (stock && stock.symbol !== prevSymbol.current) {
      prevSymbol.current = stock.symbol;
      loadAnalysis(stock);
    }
  }, [stock, loadAnalysis]);

  if (!stock) return null;
  const isPos = (stock.change ?? 0) >= 0;

  return (
    <div
      style={{
        position: "fixed",
        right: 0,
        top: 0,
        bottom: 0,
        width: 360,
        background: "#0d0f1a",
        borderLeft: "1px solid #1e2338",
        display: "flex",
        flexDirection: "column",
        zIndex: 100,
        animation: "slideIn 0.25s ease",
      }}
    >
      <style>{`@keyframes slideIn{from{transform:translateX(100%)}to{transform:translateX(0)}} @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}} @keyframes fadeIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}`}</style>
      <div style={{ padding: "20px 20px 16px", borderBottom: "1px solid #1e2338" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 800, fontSize: 22, color: "#e8eaf0", letterSpacing: 1 }}>{stock.symbol}</div>
            <div style={{ color: "#555e7a", fontSize: 12, marginTop: 2 }}>{stock.name}</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "#555e7a", fontSize: 20, cursor: "pointer", padding: 4 }}>
            ✕
          </button>
        </div>
      </div>

      <div style={{ flex: 1, padding: "16px 20px", overflow: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#00e5a0", boxShadow: "0 0 6px #00e5a0", animation: loading ? "pulse 1s infinite" : "none" }} />
          <span style={{ fontSize: 11, color: "#555e7a", fontFamily: "'JetBrains Mono', monospace", letterSpacing: 1 }}>AI ANALYSIS · WEB SEARCH</span>
        </div>
        {loading && <div style={{ color: "#555e7a", fontSize: 13 }}>Analyzing…</div>}
        {error && <div style={{ color: "#ff4d6d", fontSize: 13 }}>{error}</div>}
        {summary && !loading && (
          <div style={{ color: "#9aa3bf", fontSize: 13, lineHeight: 1.8 }}>
            {summary
              .split("\n\n")
              .filter((p) => p.trim())
              .map((para, i) => (
                <p key={i} style={{ marginBottom: 14 }}>
                  {para}
                </p>
              ))}
          </div>
        )}
      </div>

      <div style={{ padding: "12px 20px", borderTop: "1px solid #1e2338" }}>
        <button
          onClick={() => {
            prevSymbol.current = null;
            loadAnalysis(stock);
          }}
          disabled={loading}
          style={{
            width: "100%",
            padding: "10px",
            background: loading ? "#1e2338" : "rgba(0,229,160,0.1)",
            border: `1px solid ${loading ? "#1e2338" : "rgba(0,229,160,0.3)"}`,
            borderRadius: 6,
            color: loading ? "#555e7a" : "#00e5a0",
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: 12,
            cursor: loading ? "not-allowed" : "pointer",
            letterSpacing: 1,
            fontWeight: 600,
          }}
        >
          {loading ? "ANALYZING..." : "↻ REFRESH ANALYSIS"}
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [stocks, setStocks] = useState(() => STOCKS.map((s) => ({ ...s, price: null, change: 0, changePct: 0, history: [], source: null })));
  const [selectedSymbol, setSelectedSymbol] = useState(null);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [status, setStatus] = useState("idle");
  const [statusMsg, setStatusMsg] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const fetchPrices = useCallback(async () => {
    setStatus("loading");
    setStatusMsg("Searching live prices...");
    try {
      const quotes = await fetchStockPricesViaClaude();
      setStocks((prev) =>
        prev.map((s) => {
          const q = quotes.find((quote) => quote.symbol === s.symbol);
          if (!q) return s;
          const history = s.history.length >= 40 ? [...s.history.slice(1), q.price] : [...s.history, q.price];
          return { ...s, ...q, history };
        }),
      );
      setLastUpdate(new Date());
      setStatus("ok");
      setStatusMsg("Live quotes loaded");
    } catch (e) {
      const fallback = getFallbackQuotes();
      setStocks((prev) =>
        prev.map((s) => {
          const q = fallback.find((x) => x.symbol === s.symbol);
          if (!q) return s;
          const history = s.history.length >= 40 ? [...s.history.slice(1), q.price] : [...s.history, q.price];
          return { ...s, ...q, history };
        }),
      );
      setLastUpdate(new Date());
      setStatus("error");
      setStatusMsg(`Live fetch failed; showing simulated quotes (${e.message})`);
    }
  }, []);

  useEffect(() => {
    fetchPrices();
    const interval = setInterval(fetchPrices, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchPrices]);

  const selected = useMemo(() => stocks.find((s) => s.symbol === selectedSymbol) || null, [stocks, selectedSymbol]);
  const filtered = useMemo(
    () =>
      stocks.filter(
        (s) => s.symbol.includes(searchQuery.toUpperCase()) || s.name.toLowerCase().includes(searchQuery.toLowerCase()),
      ),
    [stocks, searchQuery],
  );

  const loaded = stocks.filter((s) => s.price != null);

  return (
    <div style={{ minHeight: "100vh", background: "#080a12", color: "#e8eaf0", paddingRight: selected ? 360 : 0 }}>
      <div style={{ padding: 16, borderBottom: "1px solid #1e2338", display: "flex", justifyContent: "space-between", gap: 10 }}>
        <strong>APEX MARKETS</strong>
        <div>
          {lastUpdate ? <span style={{ marginRight: 12, fontSize: 12 }}>Updated {lastUpdate.toLocaleTimeString()}</span> : null}
          <button onClick={fetchPrices} disabled={status === "loading"}>↻ Refresh</button>
        </div>
      </div>

      <div style={{ padding: 16 }}>
        <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search symbol or name" />
        <div style={{ marginTop: 8, fontSize: 12, color: status === "error" ? "#ffb0c0" : "#8da1bf" }}>
          {status === "loading" && "Loading prices..."}
          {status !== "loading" && statusMsg}
        </div>

        <table style={{ width: "100%", marginTop: 12 }}>
          <thead>
            <tr>
              <th align="left">Symbol</th>
              <th align="left">Name</th>
              <th align="right">Price</th>
              <th align="right">Change</th>
              <th align="left">Trend</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((stock) => (
              <StockRow key={stock.symbol} stock={stock} onSelect={setSelectedSymbol} selected={selected?.symbol === stock.symbol} />
            ))}
          </tbody>
        </table>

        <div style={{ marginTop: 8, fontSize: 11, color: "#666" }}>
          Loaded: {loaded.length}/{stocks.length}. Quotes source can fallback when API key is missing or remote requests fail.
        </div>
      </div>

      {selected && <AIPanel stock={selected} onClose={() => setSelectedSymbol(null)} />}
    </div>
  );
}
