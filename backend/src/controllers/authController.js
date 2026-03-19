/**
 * Auth Controller
 * ===============
 * POST /api/auth/register   — create account
 * POST /api/auth/login      — get JWT
 * GET  /api/auth/me         — current user (protected)
 */

import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User } from "../models/index.js";

const JWT_SECRET  = process.env.JWT_SECRET  || "change-me-in-production";
const JWT_EXPIRES = process.env.JWT_EXPIRES || "7d";

function signToken(userId) {
  return jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}


export async function register(req, res) {
  try {
    const { username, email, password } = req.body;

    const existing = await User.findOne({ $or: [{ email }, { username }] });
    if (existing) {
      return res.status(409).json({ success: false, error: "Username or email already taken" });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ username, email, passwordHash });

    const token = signToken(user._id);
    return res.status(201).json({
      success: true,
      token,
      data: { id: user._id, username: user.username, reputation: user.reputation },
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}


export async function login(req, res) {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email }).select("+passwordHash");
    if (!user) return res.status(401).json({ success: false, error: "Invalid credentials" });

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).json({ success: false, error: "Invalid credentials" });

    const token = signToken(user._id);
    return res.json({
      success: true,
      token,
      data: { id: user._id, username: user.username, reputation: user.reputation },
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}


export async function getMe(req, res) {
  return res.json({ success: true, data: req.user });
}