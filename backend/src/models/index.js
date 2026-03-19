/**
 * Step 4: MongoDB Schemas
 * =======================
 * Three collections:
 *   - users    : auth + reputation tracking
 *   - news     : submitted articles with AI & human scores
 *   - votes    : individual user votes (weighted by reputation)
 */

import mongoose from "mongoose";
const { Schema, model } = mongoose;

// ── User ──────────────────────────────────────────────────────────────────────

const UserSchema = new Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 3,
      maxlength: 30,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, required: true, select: false },

    // Reputation drives voting weight (starts at 50, range 0-200)
    reputation: { type: Number, default: 50, min: 0, max: 200 },

    // Track overall voting accuracy for leaderboard
    totalVotes:   { type: Number, default: 0 },
    correctVotes: { type: Number, default: 0 },
    role: { type: String, enum: ["user", "moderator", "admin"], default: "user" },
    correctVotes: { type: Number, default: 0 },
  },
  { timestamps: true }
);

UserSchema.virtual("voteAccuracy").get(function () {
  return this.totalVotes === 0 ? 0 : this.correctVotes / this.totalVotes;
});

UserSchema.virtual("voteWeight").get(function () {
  // Weight is normalised to [0, 2] — average user (rep=50) gets weight 1
  return this.reputation / 50;
});

export const User = model("User", UserSchema);


// ── News ──────────────────────────────────────────────────────────────────────

const NewsSchema = new Schema(
  {
    // Submitted content (text or URL, image path optional)
    content:      { type: String, required: true },
    sourceUrl:    { type: String, default: null },
    imageUrl:     { type: String, default: null },

    // Submitter
    submittedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,  // null for anonymous
    },

    // ML model output (0=real → 1=fake)
    aiScore: {
      fakeProbability: { type: Number, required: true, min: 0, max: 1 },
      realProbability: { type: Number, required: true, min: 0, max: 1 },
      prediction:      { type: String, enum: ["fake", "real"], required: true },
      confidence:      { type: Number, required: true },
      modelVersion:    { type: String, default: "bert-base-v1" },
      computedAt:      { type: Date, default: Date.now },
    },

    // Aggregated human votes
    humanScore: {
      weightedFakeTotal: { type: Number, default: 0 },  // Σ(weight * is_fake)
      weightedRealTotal: { type: Number, default: 0 },  // Σ(weight * is_real)
      totalVotes:   { type: Number, default: 0 },
    correctVotes: { type: Number, default: 0 },
    role: { type: String, enum: ["user", "moderator", "admin"], default: "user" },
      fakeProbability:   { type: Number, default: 0.5 },// updated on each vote
    },

    /**
     * Final Score = (AI Score * 0.6) + (Human Score * 0.4)
     * where AI Score = aiScore.fakeProbability
     * and   Human Score = humanScore.fakeProbability
     */
    finalScore: { type: Number, default: null },

    // "fake" | "real" | "uncertain"  (derived from finalScore)
    verdict: {
      type: String,
      enum: ["fake", "real", "uncertain"],
      default: "uncertain",
    },

    // For ground-truth labelling (manual moderation or future ML)
    groundTruth: { type: String, enum: ["fake", "real", null], default: null },

    tags: [String],   // e.g. ["bitcoin", "regulation", "scam"]
  },
  { timestamps: true }
);

// Recompute finalScore + verdict before saving
NewsSchema.pre("save", function (next) {
  const ai    = this.aiScore.fakeProbability;
  const human = this.humanScore.fakeProbability;

  this.finalScore = parseFloat((ai * 0.6 + human * 0.4).toFixed(4));
  this.verdict = this.finalScore >= 0.6 ? "fake" : this.finalScore <= 0.4 ? "real" : "uncertain";
  next();
});

NewsSchema.index({ createdAt: -1 });
NewsSchema.index({ verdict: 1 });

export const News = model("News", NewsSchema);


// ── Vote ──────────────────────────────────────────────────────────────────────

const VoteSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    newsId: { type: Schema.Types.ObjectId, ref: "News", required: true },
    vote:   { type: String, enum: ["fake", "real"], required: true },

    // Snapshot of user's reputation at vote time (for audit / reweighting)
    reputationAtVote: { type: Number, required: true },

    // Filled in later if groundTruth becomes available
    wasCorrect: { type: Boolean, default: null },
  },
  { timestamps: true }
);

// One vote per user per news item
VoteSchema.index({ userId: 1, newsId: 1 }, { unique: true });

export const Vote = model("Vote", VoteSchema);

// ── Patch: add role to UserSchema (append after initial definition) ────────────
// NOTE: role is already added below in the extended schema export.
// The UserSchema above is the base — in production, consolidate into one file.