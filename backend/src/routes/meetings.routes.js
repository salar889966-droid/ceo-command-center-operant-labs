import express from "express";
import { addMeeting, getTodaysMeetings } from "../controllers/meetingController.js";
import { protect, protectService, requireCEO } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.post("/", protectService, addMeeting);
router.get("/today", protect, requireCEO, getTodaysMeetings);

export default router;
