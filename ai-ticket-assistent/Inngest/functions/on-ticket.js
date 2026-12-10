import { NonRetriableError } from "inngest";
import { inngest } from "../client.js";
import Ticket from "../../models/ticket.js";
import User from "../../models/user.js";
import { sendMail } from "../../utils/mailer.js";
import analyzeTicket from "../../utils/ai.js";

const SLA_HOURS = { high: 4, medium: 24, low: 72 };
const FINISHED_STATUSES = ["RESOLVED", "CLOSED"];

const hoursFromNow = (hours) => new Date(Date.now() + hours * 60 * 60 * 1000);

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");

const pickLeastBusy = async (candidates) => {
  if (!candidates.length) return null;

  const rows = await Ticket.aggregate([
    {
      $match: {
        assignedTo: { $in: candidates.map((c) => c._id) },
        status: { $nin: FINISHED_STATUSES },
      },
    },
    { $group: { _id: "$assignedTo", count: { $sum: 1 } } },
  ]);

  const load = new Map(rows.map((row) => [String(row._id), row.count]));
  const loadOf = (user) => load.get(String(user._id)) || 0;

  return candidates.reduce((best, current) => (loadOf(current) < loadOf(best) ? current : best));
};

const findAssignee = async (skills = []) => {
  const patterns = skills
    .map((skill) => String(skill).trim())
    .filter(Boolean)
    .map(escapeRegex);

  if (patterns.length) {
    const matched = await User.find({
      role: "moderator",
      skills: { $elemMatch: { $regex: patterns.join("|"), $options: "i" } },
    })
      .select("email")
      .lean();

    const best = await pickLeastBusy(matched);
    if (best) return best;
  }

  const moderators = await User.find({ role: "moderator" }).select("email").lean();
  const fallback = await pickLeastBusy(moderators);
  if (fallback) return fallback;

  return User.findOne({ role: "admin" }).select("email").lean();
};

export const onTicketCreated = inngest.createFunction(
  {
    id: "on-ticket-created",
    retries: 3,
    triggers: [{ event: "ticket/created" }],
  },
  async ({ event, step }) => {
    const { ticketId, aiModel } = event.data;

    const ticket = await step.run("fetch-ticket", async () => {
      const doc = await Ticket.findById(ticketId).select("title description aiStatus").lean();
      if (!doc) {
        throw new NonRetriableError("Ticket not found");
      }
      return {
        title: doc.title,
        description: doc.description,
        processed: doc.aiStatus === "COMPLETED",
      };
    });

    if (ticket.processed) {
      return { success: true, skipped: true };
    }

    const analysis = await step.run("analyze-ticket-with-ai", async () => {
      try {
        const result = await analyzeTicket(ticket, aiModel);
        return { ok: true, ...result };
      } catch (error) {
        console.error("Gemini triage failed:", error.message);
        return {
          ok: false,
          summary: "Failed to analyze ticket due to an AI engine error.",
          priority: "medium",
          helpfulNotes:
            "The AI engine could not process this ticket. Check your API key and network connection. Review the ticket manually until the issue is resolved.",
          relatedSkills: [],
        };
      }
    });

    const saved = await step.run("save-analysis", async () => {
      const deadline = hoursFromNow(SLA_HOURS[analysis.priority] || SLA_HOURS.medium);

      await Ticket.findByIdAndUpdate(ticketId, {
        priority: analysis.priority,
        summary: analysis.summary,
        helpfulNotes: analysis.helpfulNotes,
        relatedSkills: analysis.relatedSkills,
        deadline,
        aiStatus: analysis.ok ? "COMPLETED" : "FAILED",
      });

      await Ticket.updateOne({ _id: ticketId, status: "TODO" }, { status: "IN_PROGRESS" });

      return { deadline: deadline.toISOString() };
    });

    const assignee = await step.run("assign-moderator", async () => {
      const user = await findAssignee(analysis.relatedSkills);

      if (!user) {
        console.warn(`No assignee available for ticket ${ticketId}`);
        return null;
      }

      await Ticket.findByIdAndUpdate(ticketId, { assignedTo: user._id });
      return { email: user.email };
    });

    if (assignee) {
      await step.run("send-email-notification", async () => {
        const subject = `[${analysis.priority.toUpperCase()}] New ticket assigned: ${ticket.title}`;
        const message =
          "You have been assigned a new ticket based on your skills and current workload.\n\n" +
          `Title: ${ticket.title}\n` +
          `Priority: ${analysis.priority}\n` +
          `Summary: ${analysis.summary}\n` +
          `SLA deadline: ${new Date(saved.deadline).toUTCString()}\n\n` +
          "Log into your moderator dashboard, review the AI mitigation notes, and resolve this ticket before the deadline.";

        await sendMail(assignee.email, subject, message);
      });
    }

    return { success: true };
  }
);