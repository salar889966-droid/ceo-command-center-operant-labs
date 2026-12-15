import express from "express";
import { getNotifications, markAsRead, markAllAsRead } from "../controllers/notifications.controller.js";
import { protect, requireCEO } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Notifications currently form a single-CEO inbox; keep them inaccessible to non-CEO accounts.
router.use(protect, requireCEO);

router.get("/", getNotifications);
router.patch("/read-all", markAllAsRead);
router.patch("/:id/read", markAsRead);

export default router;
