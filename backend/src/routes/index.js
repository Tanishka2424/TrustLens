import express from "express";
import { body, param } from "express-validator";
import { protect, optionalAuth, requireRole } from "../middleware/auth.js";
import { register, login, getMe } from "../controllers/authController.js";
import { submitNews, listNews, getNews } from "../controllers/newsController.js";
import { castVote, getVoteSummary } from "../controllers/voteController.js";
import { setGroundTruth, listUncertain, getDashboardStats, triggerNewsFetch } from "../controllers/modController.js";
import { getWsStats } from "../services/websocket.js";

const router = express.Router();

// Auth
router.post("/auth/register", [body("username").trim().isLength({min:3,max:30}), body("email").isEmail().normalizeEmail(), body("password").isLength({min:8})], register);
router.post("/auth/login", [body("email").isEmail(), body("password").notEmpty()], login);
router.get("/auth/me", protect, getMe);

// News
router.post("/news", optionalAuth, [body("content").trim().isLength({min:20,max:5000})], submitNews);
router.get("/news", optionalAuth, listNews);
router.get("/news/:id", optionalAuth, getNews);

// Votes
router.post("/news/:id/vote", protect, [param("id").isMongoId(), body("vote").isIn(["fake","real"])], castVote);
router.get("/news/:id/votes", optionalAuth, getVoteSummary);

// Moderator
router.get("/mod/stats", protect, requireRole("moderator"), getDashboardStats);
router.get("/mod/news/uncertain", protect, requireRole("moderator"), listUncertain);
router.patch("/mod/news/:id/truth", protect, requireRole("moderator"), [param("id").isMongoId(), body("groundTruth").isIn(["fake","real"])], setGroundTruth);
router.post("/mod/fetch", protect, requireRole("moderator"), triggerNewsFetch);
router.get("/ws/stats", protect, requireRole("moderator"), (_req, res) => res.json({success:true, data: getWsStats()}));

export default router;