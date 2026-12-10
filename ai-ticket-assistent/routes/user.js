import express from "express";
import rateLimit from "express-rate-limit";
import { getStaff, getUsers, login, logout, me, signup, updateUser } from "../controllers/user.js";
import { authenticate, authorize } from "../middleware/auth.js";

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many authentication attempts. Please try again later.",
    message: "Too many authentication attempts. Please try again later.",
  },
});

router.post("/signup", authLimiter, signup);
router.post("/login", authLimiter, login);
router.post("/logout", authenticate, logout);
router.get("/me", authenticate, me);

router.post("/update-user", authenticate, authorize("admin"), updateUser);
router.get("/users", authenticate, authorize("admin"), getUsers);
router.get("/staff", authenticate, authorize("moderator", "admin"), getStaff);

export default router;