import { z } from "zod";
import argon2 from "argon2";
import { eq, and, gt, count, sql } from "drizzle-orm";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { db } from "../db/db.js";
import { users, refreshTokens } from "../db/schema.js";
import {
  signAccessToken,
  generateRefreshToken,
  hashToken,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_OPTIONS,
} from "../auth/token.js";

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(128),
});

function matchesSecret(provided, configured) {
  if (typeof provided !== "string" || typeof configured !== "string" || !configured) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(configured);
  return a.length === b.length && timingSafeEqual(a, b);
}

function setRefreshCookie(res, token) {
  res.cookie(REFRESH_COOKIE_NAME, token, REFRESH_COOKIE_OPTIONS);
}

function clearRefreshCookie(res) {
  const { maxAge: _maxAge, ...options } = REFRESH_COOKIE_OPTIONS;
  res.clearCookie(REFRESH_COOKIE_NAME, options);
}

async function issueTokenPairWithExecutor(executor, userId, role, meta = {}) {
  const accessToken = signAccessToken({ sub: userId, role });
  const { raw, hash, expiresAt } = generateRefreshToken();
  const familyId = randomUUID();

  await executor.insert(refreshTokens).values({
    userId,
    tokenHash: hash,
    familyId,
    expiresAt,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return { accessToken, refreshToken: raw };
}

async function issueTokenPair(userId, role, meta = {}) {
  return issueTokenPairWithExecutor(db, userId, role, meta);
}

export async function register(req, res, next) {
  try {
    const { email, password } = credentialsSchema.parse(req.body);

    if (!matchesSecret(req.get("x-ceo-bootstrap-key"), process.env.CEO_BOOTSTRAP_KEY)) {
      return res.status(403).json({ error: "CEO bootstrap credential is missing or invalid" });
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const result = await db.transaction(async (tx) => {
      // Serialize first-account bootstrap attempts across concurrent requests.
      await tx.execute(sql`select pg_advisory_xact_lock(714203119)`);
      const [userCount] = await tx.select({ value: count() }).from(users);

      if (Number(userCount.value) > 0) {
        const error = new Error("CEO bootstrap has already been completed");
        error.status = 409;
        throw error;
      }

      const [user] = await tx.insert(users)
        .values({ email, passwordHash, role: "ceo" })
        .returning({ id: users.id, email: users.email, role: users.role });

      const tokens = await issueTokenPairWithExecutor(tx, user.id, user.role, {
        ip: req.ip,
        userAgent: req.get("user-agent"),
      });

      return { user, ...tokens };
    });

    setRefreshCookie(res, result.refreshToken);
    return res.status(201).json({
      accessToken: result.accessToken,
      user: result.user,
    });
  } catch (error) {
    return next(error);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = credentialsSchema.parse(req.body);
    const user = await db.query.users.findFirst({
      where: eq(users.email, email),
      columns: { id: true, email: true, passwordHash: true, role: true },
    });

    // Verify against a fixed dummy hash for unknown accounts to reduce timing differences.
    const dummyHash = "$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$dGVzdA";
    const valid = await argon2.verify(user?.passwordHash ?? dummyHash, password).catch(() => false);

    if (!user || !valid) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const tokens = await issueTokenPair(user.id, user.role, {
      ip: req.ip,
      userAgent: req.get("user-agent"),
    });

    setRefreshCookie(res, tokens.refreshToken);
    return res.json({
      accessToken: tokens.accessToken,
      user: { id: user.id, email: user.email, role: user.role },
    });
  } catch (error) {
    return next(error);
  }
}

export async function refresh(req, res, next) {
  try {
    const raw = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!raw) return res.status(401).json({ error: "No refresh token" });

    const existing = await db.query.refreshTokens.findFirst({
      where: eq(refreshTokens.tokenHash, hashToken(raw)),
    });

    if (!existing || existing.expiresAt <= new Date() || existing.revoked) {
      clearRefreshCookie(res);
      return res.status(401).json({ error: "Invalid, expired, or already-used refresh token" });
    }

    const result = await db.transaction(async (tx) => {
      const [claimed] = await tx.update(refreshTokens)
        .set({ revoked: true })
        .where(and(
          eq(refreshTokens.id, existing.id),
          eq(refreshTokens.revoked, false),
          gt(refreshTokens.expiresAt, new Date()),
        ))
        .returning({ id: refreshTokens.id });

      if (!claimed) {
        const error = new Error("Refresh token has already been used");
        error.status = 401;
        throw error;
      }

      const user = await tx.query.users.findFirst({
        where: eq(users.id, existing.userId),
        columns: { id: true, email: true, role: true },
      });

      if (!user) {
        const error = new Error("User no longer exists");
        error.status = 401;
        throw error;
      }

      const accessToken = signAccessToken({ sub: user.id, role: user.role });
      const replacement = generateRefreshToken();
      const [newToken] = await tx.insert(refreshTokens).values({
        userId: user.id,
        tokenHash: replacement.hash,
        familyId: existing.familyId,
        expiresAt: replacement.expiresAt,
        ip: req.ip,
        userAgent: req.get("user-agent"),
      }).returning({ id: refreshTokens.id });

      await tx.update(refreshTokens)
        .set({ replacedBy: newToken.id })
        .where(eq(refreshTokens.id, existing.id));

      return { accessToken, refreshToken: replacement.raw };
    });

    setRefreshCookie(res, result.refreshToken);
    return res.json({ accessToken: result.accessToken });
  } catch (error) {
    if (error.status === 401) clearRefreshCookie(res);
    return next(error);
  }
}

export async function logout(req, res, next) {
  try {
    const raw = req.cookies?.[REFRESH_COOKIE_NAME];
    if (raw) {
      await db.update(refreshTokens)
        .set({ revoked: true })
        .where(and(
          eq(refreshTokens.tokenHash, hashToken(raw)),
          eq(refreshTokens.revoked, false),
        ));
    }

    clearRefreshCookie(res);
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
}

export async function getMe(req, res, next) {
  try {
    const userId = req.user?.sub;
    if (!userId) return res.status(401).json({ error: "Authentication required" });

    const user = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { id: true, email: true, role: true, createdAt: true },
    });

    if (!user) return res.status(404).json({ error: "User not found" });
    return res.json(user);
  } catch (error) {
    return next(error);
  }
}
