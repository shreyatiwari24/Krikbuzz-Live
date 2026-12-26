import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth, signToken } from "../middleware/auth.js";
import { AppError } from "../middleware/error.js";
import { createRateLimiter } from "../middleware/rateLimit.js";

const COMMON_WEAK_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "qwertyui",
  "admin123",
  "letmein1",
  "welcome1",
  "cricket1"
]);

const signupSchema = z.object({
  email: z.string().trim().email("Valid email is required").max(255).toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be 128 characters or fewer")
    .refine(
      (pw) => /[A-Za-z]/.test(pw) && /\d/.test(pw) && !COMMON_WEAK_PASSWORDS.has(pw.toLowerCase()),
      "Password must include letters and numbers and not be a common weak password"
    ),
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be 80 characters or fewer")
});

const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required").max(255).toLowerCase(),
  password: z.string().min(1, "Password is required").max(128)
});

const signupRateLimiter = createRateLimiter({
  namespace: "auth-signup",
  maxRequests: 10,
  windowMs: 60_000,
  message: "Too many signup attempts. Please wait a minute and try again."
});

const loginRateLimiter = createRateLimiter({
  namespace: "auth-login",
  maxRequests: 10,
  windowMs: 60_000,
  keyGenerator: (req) => {
    const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    return `${ip}:${email}`;
  },
  message: "Too many login attempts. Please wait a minute and try again."
});

export const authRouter = Router();

authRouter.post("/signup", signupRateLimiter, async (req, res, next) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid signup details", "VALIDATION_ERROR", parsed.error.flatten().fieldErrors);
    }

    const { email, password, name } = parsed.data;
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      throw new AppError(409, "An account with this email already exists", "EMAIL_TAKEN");
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Explicitly enforce FAN role server-side; ignore any role sent by the client.
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        name,
        role: "FAN"
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true
      }
    });

    const token = signToken(user);
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/login", loginRateLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid login details", "VALIDATION_ERROR", parsed.error.flatten().fieldErrors);
    }

    const { email, password } = parsed.data;
    const account = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, role: true, passwordHash: true }
    });

    if (!account) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }

    const valid = await bcrypt.compare(password, account.passwordHash);
    if (!valid) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }

    const user = {
      id: account.id,
      email: account.email,
      name: account.name,
      role: account.role
    };
    const token = signToken(user);
    res.json({ token, user });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});
