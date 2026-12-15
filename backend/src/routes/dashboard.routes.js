import express from "express";
import { getDashboardStats, getLatestBriefing, addBriefing } from "../controllers/dashboard.controller.js";
import { protect, protectService, requireCEO } from "../middlewares/auth.middleware.js";

const router = express.Router();

// The dashboard is a CEO control plane. Non-CEO users must not see global executive data.
router.get("/stats", protect, requireCEO, getDashboardStats);
router.get("/briefing", protect, requireCEO, getLatestBriefing);
// Executive briefing ingestion is a machine-to-machine integration callback.
router.post("/briefing", protectService, addBriefing);

export default router;
