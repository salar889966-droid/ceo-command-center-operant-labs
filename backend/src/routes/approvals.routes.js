import express from "express";
import { addApproval, getTodayApprovals, getAllApprovals, updateApprovalStatus } from "../controllers/approvals.controller.js";
import { protect, protectService, requireCEO } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Approval records are part of the CEO's executive inbox.
router.get("/", protect, requireCEO, getTodayApprovals);
router.get("/all", protect, requireCEO, getAllApprovals);
router.patch("/:id", protect, requireCEO, updateApprovalStatus);
// n8n may create approval requests, but its service identity cannot read or decide approvals.
router.post("/", protectService, addApproval);

export default router;
