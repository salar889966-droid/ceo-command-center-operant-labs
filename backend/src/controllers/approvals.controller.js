import { db } from "../db/db.js";
import { approvals } from "../db/schema.js";
import { eq, desc, gte, and } from "drizzle-orm";
import { z } from "zod";

const approvalSchema = z.object({
  from: z.string().trim().min(1).max(320),
  subject: z.string().trim().min(1).max(500),
  body: z.string().trim().min(1).max(20000),
  threadId: z.string().max(500).optional().nullable(),
  messageId: z.string().max(500).optional().nullable(),
});

export const addApproval = async (req, res) => {
  const parsed = approvalSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid approval payload", details: parsed.error.issues });
  }

  try {
    const [newApproval] = await db.insert(approvals).values({
      ...parsed.data,
      status: "pending",
    }).returning();

    return res.status(201).json(newApproval);
  } catch (error) {
    console.error("Error adding approval:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const getTodayApprovals = async (req, res) => {
  try {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    const todaysApprovals = await db
      .select()
      .from(approvals)
      .where(gte(approvals.createdAt, today))
      .orderBy(desc(approvals.createdAt))
      .limit(100);

    return res.status(200).json(todaysApprovals);
  } catch (error) {
    console.error("Error fetching approvals:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const getAllApprovals = async (req, res) => {
  try {
    const allApprovals = await db
      .select()
      .from(approvals)
      .orderBy(desc(approvals.createdAt))
      .limit(200);

    return res.status(200).json(allApprovals);
  } catch (error) {
    console.error("Error fetching all approvals:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
};

const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL;

export const updateApprovalStatus = async (req, res) => {
  const statusSchema = z.object({
    status: z.enum(["approved", "rejected"]),
  });
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Status must be approved or rejected" });
  }

  try {
    const { id } = req.params;
    const [updatedApproval] = await db
      .update(approvals)
      .set({ status: parsed.data.status })
      .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
      .returning();

    if (!updatedApproval) {
      const [existing] = await db.select({ id: approvals.id })
        .from(approvals)
        .where(eq(approvals.id, id))
        .limit(1);
      return res.status(existing ? 409 : 404).json({
        error: existing ? "Approval has already been resolved" : "Approval not found",
      });
    }

    if (N8N_WEBHOOK_URL) {
      try {
        const webhookResponse = await fetch(N8N_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            approvalId: updatedApproval.id,
            status: updatedApproval.status,
            threadId: updatedApproval.threadId,
            messageId: updatedApproval.messageId,
            actorId: req.user?.sub,
            decidedAt: new Date().toISOString(),
          }),
          signal: AbortSignal.timeout(8000),
        });

        if (!webhookResponse.ok) {
          console.error(`n8n approval callback returned HTTP ${webhookResponse.status}`);
        }
      } catch (webhookError) {
        console.error("Failed to reach n8n approval callback:", webhookError.name === "TimeoutError" ? "request timed out" : webhookError.message);
      }
    }

    return res.status(200).json(updatedApproval);
  } catch (error) {
    console.error("Error updating approval status:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
};
