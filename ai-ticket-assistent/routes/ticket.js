import express from "express";
import rateLimit from "express-rate-limit";
import {
  createTicket,
  getTicket,
  getTickets,
  reanalyzeTicket,
  reassignTicket,
  resolveTicket,
  updateTicketStatus,
} from "../controllers/ticket.js";
import { authenticate, authorize } from "../middleware/auth.js";

const router = express.Router();

const ticketCreateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user._id),
  message: {
    error: "Ticket creation limit reached. Please try again later.",
    message: "Ticket creation limit reached. Please try again later.",
  },
});

router.use(authenticate);

router.get("/", getTickets);
router.post("/", ticketCreateLimiter, createTicket);
router.get("/:id", getTicket);
router.patch("/:id/status", updateTicketStatus);
router.post("/:id/resolve", authorize("moderator", "admin"), resolveTicket);
router.post("/:id/reassign", authorize("moderator", "admin"), reassignTicket);
router.post("/:id/reanalyze", authorize("admin"), reanalyzeTicket);

export default router;