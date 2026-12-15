import { db } from "../db/db.js";
import { meetings, notifications } from "../db/schema.js";
import { gte, lt, and } from "drizzle-orm";
import { z } from "zod";

const meetingSchema = z.object({
    meetingDateAndTime: z.string().datetime({ offset: true }),
    meetingDescription: z.string().trim().min(1).max(2000),
});

export const addMeeting = async (req, res) => {
    const parsed = meetingSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ status: "error", message: "Invalid meeting payload", errors: parsed.error.issues });
    }

    try {
        const date = new Date(parsed.data.meetingDateAndTime);
        const newMeeting = await db.transaction(async (tx) => {
            const [created] = await tx.insert(meetings).values({
                meetingDateAndTime: date,
                meetingDescription: parsed.data.meetingDescription,
            }).returning();

            const formattedDate = date.toLocaleString("en-GB", {
                weekday: "short",
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "UTC",
            });

            await tx.insert(notifications).values({
                message: `New meeting scheduled: ${parsed.data.meetingDescription} on ${formattedDate} UTC`,
            });

            return created;
        });

        return res.status(201).json({ status: "success", data: newMeeting });
    } catch (error) {
        console.error("Error adding meeting:", error);
        return res.status(500).json({ status: "error", message: "Failed to add meeting" });
    }
};

export const getTodaysMeetings = async (req, res) => {
    try {
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);

        const tomorrow = new Date(today);
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

        const todaysMeetings = await db.select().from(meetings).where(
            and(
                gte(meetings.meetingDateAndTime, today),
                lt(meetings.meetingDateAndTime, tomorrow)
            )
        ).orderBy(meetings.meetingDateAndTime).limit(100);

        return res.status(200).json(todaysMeetings);
    } catch (error) {
        console.error("Error fetching meetings:", error);
        return res.status(500).json({ status: "error", message: "Failed to fetch meetings" });
    }
};
