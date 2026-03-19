/**
 * Vote Controller + Reputation System (with WebSocket broadcast)
 */
import { News, Vote, User } from "../models/index.js";
import { broadcastScoreUpdate } from "../services/websocket.js";

export async function castVote(req, res) {
  const { id: newsId } = req.params;
  const { vote } = req.body;
  const userId = req.user._id;

  if (!["fake", "real"].includes(vote))
    return res.status(400).json({ success: false, error: 'vote must be "fake" or "real"' });

  try {
    const [news, user] = await Promise.all([News.findById(newsId), User.findById(userId)]);
    if (!news) return res.status(404).json({ success: false, error: "News not found" });
    if (!user) return res.status(404).json({ success: false, error: "User not found" });

    const existingVote = await Vote.findOne({ userId, newsId });

    if (existingVote) {
      undoVoteContribution(news, existingVote);
      existingVote.vote = vote;
      existingVote.reputationAtVote = user.reputation;
      await existingVote.save();
    } else {
      await Vote.create({ userId, newsId, vote, reputationAtVote: user.reputation });
    }

    addVoteContribution(news, vote, user.reputation);
    const updatedNews = await news.save();

    const scoreData = {
      verdict:    updatedNews.verdict,
      finalScore: updatedNews.finalScore,
      humanScore: updatedNews.humanScore,
    };

    // Broadcast real-time update to all WebSocket subscribers
    broadcastScoreUpdate(newsId, scoreData);

    return res.json({ success: true, data: scoreData });
  } catch (err) {
    if (err.code === 11000)
      return res.status(409).json({ success: false, error: "Race condition — retry" });
    console.error("[castVote]", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}

export async function getVoteSummary(req, res) {
  try {
    const news = await News.findById(req.params.id).select("humanScore finalScore verdict");
    if (!news) return res.status(404).json({ success: false, error: "News not found" });
    let userVote = null;
    if (req.user) {
      const v = await Vote.findOne({ userId: req.user._id, newsId: req.params.id });
      userVote = v?.vote || null;
    }
    return res.json({ success: true, data: { humanScore: news.humanScore, finalScore: news.finalScore, verdict: news.verdict, userVote } });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}

export async function applyReputationUpdate(newsId) {
  const news = await News.findById(newsId);
  if (!news || !news.groundTruth) return;
  const votes = await Vote.find({ newsId, wasCorrect: null });
  const bulkUser = [], bulkVote = [];
  for (const vote of votes) {
    const correct = vote.vote === news.groundTruth;
    const delta   = correct ? +5 : -3;
    bulkUser.push({ updateOne: { filter: { _id: vote.userId }, update: { $inc: { reputation: delta, totalVotes: 1, ...(correct && { correctVotes: 1 }) } } } });
    bulkVote.push({ updateOne: { filter: { _id: vote._id },   update: { $set: { wasCorrect: correct } } } });
  }
  if (bulkUser.length) {
    await User.bulkWrite(bulkUser);
    await Vote.bulkWrite(bulkVote);
    console.log(`[reputation] Updated ${bulkUser.length} voters for news ${newsId}`);
  }
}

function addVoteContribution(news, vote, reputation) {
  const weight = reputation / 50;
  if (vote === "fake") news.humanScore.weightedFakeTotal += weight;
  else                 news.humanScore.weightedRealTotal += weight;
  news.humanScore.totalVotes += 1;
  recalc(news);
}

function undoVoteContribution(news, existingVote) {
  const weight = existingVote.reputationAtVote / 50;
  if (existingVote.vote === "fake") news.humanScore.weightedFakeTotal = Math.max(0, news.humanScore.weightedFakeTotal - weight);
  else                              news.humanScore.weightedRealTotal = Math.max(0, news.humanScore.weightedRealTotal - weight);
  news.humanScore.totalVotes = Math.max(0, news.humanScore.totalVotes - 1);
  recalc(news);
}

function recalc(news) {
  const total = news.humanScore.weightedFakeTotal + news.humanScore.weightedRealTotal;
  news.humanScore.fakeProbability = total === 0 ? 0.5 : news.humanScore.weightedFakeTotal / total;
}