/**
 * Step 3 & 4: News Controller
 * ============================
 * Handles:
 *   POST /api/news          — submit news, call ML API, store result
 *   GET  /api/news          — list news feed with pagination
 *   GET  /api/news/:id      — get single article
 */

import axios from "axios";
import { News } from "../models/index.js";

const ML_API_URL = process.env.ML_API_URL || "http://localhost:8000";


// ── Helper: Call ML API ───────────────────────────────────────────────────────

async function getAIScore(text) {
  try {
    const { data } = await axios.post(
      `${ML_API_URL}/predict`,
      { text },
      { timeout: 15_000 }   // 15s timeout
    );
    return {
      fakeProbability: data.fake_probability,
      realProbability: data.real_probability,
      prediction:      data.prediction,
      confidence:      data.confidence,
    };
  } catch (err) {
    const msg = err.response?.data?.detail || err.message;
    throw new Error(`ML API unreachable: ${msg}`);
  }
}


// ── Submit News ───────────────────────────────────────────────────────────────

export async function submitNews(req, res) {
  try {
    const { content, sourceUrl, imageUrl, tags } = req.body;
    const submittedBy = req.user?._id ?? null;  // from auth middleware (optional)

    // Get AI prediction
    const aiResult = await getAIScore(content);

    const newsDoc = await News.create({
      content,
      sourceUrl: sourceUrl || null,
      imageUrl:  imageUrl  || null,
      submittedBy,
      tags:      tags || [],
      aiScore:   aiResult,
      // humanScore & finalScore computed by pre-save hook
    });

    return res.status(201).json({
      success: true,
      data: newsDoc,
    });
  } catch (err) {
    console.error("[submitNews]", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}


// ── List News Feed ────────────────────────────────────────────────────────────

export async function listNews(req, res) {
  try {
    const {
      page    = 1,
      limit   = 20,
      verdict,          // filter by "fake" | "real" | "uncertain"
      sort    = "newest",
    } = req.query;

    const filter = {};
    if (verdict) filter.verdict = verdict;

    const sortMap = {
      newest:       { createdAt: -1 },
      oldest:       { createdAt:  1 },
      most_votes:   { "humanScore.totalVotes": -1 },
      highest_fake: { finalScore: -1 },
    };

    const items = await News.find(filter)
      .sort(sortMap[sort] || sortMap.newest)
      .skip((page - 1) * limit)
      .limit(Number(limit))
      .select("-__v")
      .populate("submittedBy", "username reputation");

    const total = await News.countDocuments(filter);

    return res.json({
      success: true,
      data: items,
      meta: { page: Number(page), limit: Number(limit), total },
    });
  } catch (err) {
    console.error("[listNews]", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}


// ── Get Single Article ────────────────────────────────────────────────────────

export async function getNews(req, res) {
  try {
    const news = await News.findById(req.params.id)
      .populate("submittedBy", "username reputation");

    if (!news) return res.status(404).json({ success: false, error: "Not found" });

    return res.json({ success: true, data: news });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}