/**
 * Moderator Controller
 * ====================
 * Protected endpoints for human moderators to:
 *   - Set groundTruth on articles
 *   - Trigger reputation recalculation
 *   - View flagged / uncertain articles
 *   - Override AI verdict
 *
 * All routes require role: "moderator" or "admin".
 */

import { News, User, Vote } from "../models/index.js";
import { applyReputationUpdate } from "./voteController.js";


// ── Set Ground Truth ──────────────────────────────────────────────────────────

export async function setGroundTruth(req, res) {
  /**
   * PATCH /api/mod/news/:id/truth
   * Body: { groundTruth: "fake" | "real" }
   *
   * After setting groundTruth, automatically runs reputation updates
   * for all users who voted on this article.
   */
  try {
    const { groundTruth } = req.body;
    if (!["fake", "real"].includes(groundTruth)) {
      return res.status(400).json({ success: false, error: 'groundTruth must be "fake" or "real"' });
    }

    const news = await News.findByIdAndUpdate(
      req.params.id,
      { groundTruth },
      { new: true }
    );
    if (!news) return res.status(404).json({ success: false, error: "Article not found" });

    // Trigger reputation updates for all voters
    await applyReputationUpdate(news._id);

    return res.json({
      success: true,
      message: `Ground truth set to "${groundTruth}". Voter reputations updated.`,
      data: { newsId: news._id, groundTruth: news.groundTruth, verdict: news.verdict },
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}


// ── List Uncertain Articles ────────────────────────────────────────────────────

export async function listUncertain(req, res) {
  /**
   * GET /api/mod/news/uncertain
   * Returns articles where verdict="uncertain" or finalScore in [0.35, 0.65]
   * — the hardest cases that need human review.
   */
  try {
    const { page = 1, limit = 20 } = req.query;

    const articles = await News.find({
      $or: [
        { verdict: "uncertain" },
        { finalScore: { $gte: 0.35, $lte: 0.65 } },
      ],
      groundTruth: null,  // not yet labelled
    })
      .sort({ "humanScore.totalVotes": -1 }) // most-voted first
      .skip((page - 1) * limit)
      .limit(Number(limit))
      .select("content sourceUrl verdict finalScore aiScore humanScore createdAt");

    return res.json({ success: true, data: articles });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}


// ── Moderator Dashboard Stats ─────────────────────────────────────────────────

export async function getDashboardStats(req, res) {
  try {
    const [totalNews, fakeNews, realNews, uncertainNews, totalUsers, totalVotes] =
      await Promise.all([
        News.countDocuments(),
        News.countDocuments({ verdict: "fake" }),
        News.countDocuments({ verdict: "real" }),
        News.countDocuments({ verdict: "uncertain" }),
        User.countDocuments(),
        Vote.countDocuments(),
      ]);

    // Top reputation users
    const topUsers = await User.find()
      .sort({ reputation: -1 })
      .limit(10)
      .select("username reputation totalVotes correctVotes");

    // Most voted articles
    const mostVoted = await News.find()
      .sort({ "humanScore.totalVotes": -1 })
      .limit(5)
      .select("content verdict finalScore humanScore.totalVotes");

    return res.json({
      success: true,
      data: {
        news:     { total: totalNews, fake: fakeNews, real: realNews, uncertain: uncertainNews },
        users:    { total: totalUsers },
        votes:    { total: totalVotes },
        topUsers,
        mostVoted,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}


// ── Trigger Manual News Fetch ─────────────────────────────────────────────────

export async function triggerNewsFetch(req, res) {
  try {
    const { runFetchJob } = await import("../services/newsFetcher.js");
    // Run async, don't wait (could take minutes for large batches)
    runFetchJob().catch(console.error);
    return res.json({ success: true, message: "News fetch job triggered. Running in background." });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}
