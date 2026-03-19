/**
 * Step 8: Real-Time News Ingestion — CryptoPanic Integration
 * ===========================================================
 * Fetches live crypto news from CryptoPanic API, auto-analyses
 * each article with the ML model, and stores results in MongoDB.
 *
 * Schedule: runs every N minutes via node-cron.
 *
 * CryptoPanic API docs: https://cryptopanic.com/developers/api/
 * Free tier: 100 requests/day, no auth required for public feed.
 * Pro tier: auth token required for full access.
 *
 * Usage:
 *   import { startNewsFetcher } from './services/newsFetcher.js'
 *   startNewsFetcher()   // call once in server.js
 */

import axios from "axios";
import cron from "node-cron";
import { News } from "../models/index.js";

const CRYPTOPANIC_BASE  = "https://cryptopanic.com/api/v1/posts/";
const CRYPTOPANIC_TOKEN = process.env.CRYPTOPANIC_TOKEN || "public"; // "public" for free tier
const ML_API_URL        = process.env.ML_API_URL || "http://localhost:8000";
const FETCH_INTERVAL    = process.env.NEWS_FETCH_INTERVAL_MINUTES || "15";

// Currencies to monitor
const CURRENCIES = ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "ADA", "AVAX"];


// ── Fetch from CryptoPanic ────────────────────────────────────────────────────

async function fetchCryptoPanicNews({ page = 1, filter = "hot" } = {}) {
  /**
   * filter: "rising" | "hot" | "bullish" | "bearish" | "important" | "saved" | "lol"
   * kind:   "news" | "media"
   */
  const params = {
    auth_token: CRYPTOPANIC_TOKEN,
    public:     true,
    kind:       "news",
    filter,
    page,
  };

  const { data } = await axios.get(CRYPTOPANIC_BASE, { params, timeout: 10_000 });
  return data.results || [];
}


// ── Build article text from CryptoPanic post ──────────────────────────────────

function buildArticleText(post) {
  /**
   * CryptoPanic posts have a title but no full body text in the free tier.
   * We combine: title + source domain + currencies + votes context.
   * For a production system, use the ML /predict/url endpoint to scrape the full article.
   */
  const currencies = (post.currencies || []).map(c => c.code).join(", ");
  const votes = post.votes || {};
  const sentiment = votes.positive > votes.negative ? "positive sentiment" : "negative sentiment";

  return [
    post.title,
    `Source: ${post.source?.domain || "unknown"}`,
    currencies ? `Currencies: ${currencies}` : "",
    `Community: ${sentiment} (${votes.positive || 0} up, ${votes.negative || 0} down)`,
  ].filter(Boolean).join(". ");
}


// ── Get AI score for a single article ────────────────────────────────────────

async function getAIScore(text) {
  const { data } = await axios.post(
    `${ML_API_URL}/predict`,
    { text },
    { timeout: 15_000 }
  );
  return {
    fakeProbability: data.fake_probability,
    realProbability: data.real_probability,
    prediction:      data.prediction,
    confidence:      data.confidence,
    modelVersion:    "bert-base-v1",
  };
}


// ── Process and store a batch of posts ───────────────────────────────────────

async function processPosts(posts) {
  let saved = 0, skipped = 0, errors = 0;

  for (const post of posts) {
    try {
      const url = post.url;

      // Skip if already in DB (idempotent)
      const exists = await News.exists({ sourceUrl: url });
      if (exists) { skipped++; continue; }

      const text = buildArticleText(post);
      if (!text || text.length < 20) { skipped++; continue; }

      const aiScore = await getAIScore(text);

      await News.create({
        content:    post.title,          // short title as display content
        sourceUrl:  url,
        submittedBy: null,               // system-submitted
        tags: (post.currencies || []).map(c => c.code.toLowerCase()),
        aiScore,
      });

      saved++;
    } catch (err) {
      errors++;
      console.error(`[newsFetcher] Error processing post ${post.id}:`, err.message);
    }
  }

  return { saved, skipped, errors };
}


// ── Main Fetch Job ────────────────────────────────────────────────────────────

async function runFetchJob() {
  console.log(`[newsFetcher] 🔄 Fetching crypto news at ${new Date().toISOString()}`);

  try {
    // Fetch "hot" and "rising" feeds (deduplication handles overlaps)
    const [hotPosts, risingPosts] = await Promise.all([
      fetchCryptoPanicNews({ filter: "hot" }),
      fetchCryptoPanicNews({ filter: "rising" }),
    ]);

    // Deduplicate by URL
    const seen = new Set();
    const allPosts = [...hotPosts, ...risingPosts].filter(p => {
      if (!p.url || seen.has(p.url)) return false;
      seen.add(p.url);
      return true;
    });

    console.log(`[newsFetcher] 📰 ${allPosts.length} unique posts fetched`);
    const stats = await processPosts(allPosts);
    console.log(`[newsFetcher] ✅ Saved: ${stats.saved} | Skipped: ${stats.skipped} | Errors: ${stats.errors}`);

  } catch (err) {
    console.error("[newsFetcher] ❌ Fetch job failed:", err.message);
  }
}


// ── Scheduler ─────────────────────────────────────────────────────────────────

export function startNewsFetcher() {
  const interval = parseInt(FETCH_INTERVAL);
  console.log(`[newsFetcher] 📡 Starting CryptoPanic feed — every ${interval} minutes`);

  // Run immediately on startup
  runFetchJob();

  // Then on schedule
  cron.schedule(`*/${interval} * * * *`, runFetchJob);
}


// ── Manual trigger endpoint (for testing) ────────────────────────────────────
export { runFetchJob };
