import { z } from "zod";
import Ticket from "../models/ticket.js";
import User from "../models/user.js";
import { inngest } from "../Inngest/client.js";
import { sendMail } from "../utils/mailer.js";

const AI_MODELS = ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"];
const DEFAULT_AI_MODEL = "gemini-2.5-flash";
const STATUSES = ["TODO", "IN_PROGRESS", "RESOLVED", "CLOSED"];
const PRIORITIES = ["low", "medium", "high"];
const FINISHED = ["RESOLVED", "CLOSED"];

const USER_FIELDS =
  "title description status priority summary helpfulNotes relatedSkills assignedTo deadline aiStatus resolution resolvedBy resolvedAt createdAt updatedAt";
const PERSON_FIELDS = "email name";

const fail = (res, status, message, details) =>
  res.status(status).json({ error: message, message, ...(details ? { details } : {}) });

const parse = (schema, data, res) => {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;

  const details = result.error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  const first = details[0];
  fail(res, 400, first.path ? `${first.path}: ${first.message}` : first.message, details);
  return null;
};

const createTicketSchema = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().min(10).max(5000),
  aiModel: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.enum(AI_MODELS).optional()),
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
});

const statusSchema = z.object({ status: z.enum(STATUSES) });

const resolveSchema = z.object({ resolution: z.string().trim().min(10).max(5000) });

const reassignSchema = z.object({
  assignedTo: z.string().regex(/^[a-f\d]{24}$/i, "Invalid user id"),
});

const idSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid id") });

const scopeFor = (user) => {
  if (user.role === "admin") return {};
  if (user.role === "moderator") return { assignedTo: user._id };
  return { createdBy: user._id };
};

const projectionFor = (user) => (user.role === "user" ? USER_FIELDS : "");

const listPopulate = (user) => {
  const paths = [{ path: "assignedTo", select: PERSON_FIELDS }];
  if (user.role !== "user") paths.push({ path: "createdBy", select: PERSON_FIELDS });
  return paths;
};

const detailPopulate = (user) => [...listPopulate(user), { path: "resolvedBy", select: PERSON_FIELDS }];

const publishEvent = async (name, data) => {
  try {
    await inngest.send({ name, data });
    return true;
  } catch (error) {
    console.error(`Failed to publish event ${name}:`, error.message);
    return false;
  }
};

export const createTicket = async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return fail(res, 403, "Only users can create tickets. Moderators and admins resolve them.");
    }

    const body = parse(createTicketSchema, req.body, res);
    if (!body) return;

    const ticket = await Ticket.create({
      title: body.title,
      description: body.description,
      aiModel: body.aiModel || DEFAULT_AI_MODEL,
      createdBy: req.user._id,
    });

    const queued = await publishEvent("ticket/created", {
      ticketId: ticket._id.toString(),
      aiModel: ticket.aiModel,
    });

    if (!queued) {
      ticket.aiStatus = "FAILED";
      await ticket.save();
    }

    return res.status(201).json({
      message: queued
        ? "Ticket created and processing started"
        : "Ticket created but AI processing could not be queued",
      ticket,
    });
  } catch (error) {
    console.error("Error creating ticket:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};

export const getTickets = async (req, res) => {
  try {
    const query = parse(listQuerySchema, req.query, res);
    if (!query) return;

    const { page, limit, status, priority } = query;

    const filter = { ...scopeFor(req.user) };
    if (status) filter.status = status;
    if (priority) filter.priority = priority;

    const [tickets, total] = await Promise.all([
      Ticket.find(filter)
        .select(projectionFor(req.user))
        .populate(listPopulate(req.user))
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Ticket.countDocuments(filter),
    ]);

    res.set({
      "X-Total-Count": String(total),
      "X-Page": String(page),
      "X-Limit": String(limit),
      "X-Total-Pages": String(Math.ceil(total / limit) || 1),
    });

    return res.status(200).json(tickets);
  } catch (error) {
    console.error("Error fetching tickets:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};

export const getTicket = async (req, res) => {
  try {
    const params = parse(idSchema, req.params, res);
    if (!params) return;

    const ticket = await Ticket.findOne({ _id: params.id, ...scopeFor(req.user) })
      .select(projectionFor(req.user))
      .populate(detailPopulate(req.user))
      .lean();

    if (!ticket) return fail(res, 404, "Ticket not found");

    return res.status(200).json({ ticket });
  } catch (error) {
    console.error("Error fetching ticket:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};

export const updateTicketStatus = async (req, res) => {
  try {
    const params = parse(idSchema, req.params, res);
    if (!params) return;

    const body = parse(statusSchema, req.body, res);
    if (!body) return;

    if (body.status === "RESOLVED") {
      return fail(res, 400, "Use the resolve action to mark a ticket as solved");
    }

    if (req.user.role === "user" && body.status !== "CLOSED") {
      return fail(res, 403, "You can only close your own tickets");
    }

    const ticket = await Ticket.findOne({ _id: params.id, ...scopeFor(req.user) });
    if (!ticket) return fail(res, 404, "Ticket not found");

    ticket.status = body.status;
    await ticket.save();

    return res.status(200).json({ message: "Ticket status updated", ticket });
  } catch (error) {
    console.error("Error updating ticket status:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};

export const resolveTicket = async (req, res) => {
  try {
    const params = parse(idSchema, req.params, res);
    if (!params) return;

    const body = parse(resolveSchema, req.body, res);
    if (!body) return;

    const scope = scopeFor(req.user);

    const ticket = await Ticket.findOneAndUpdate(
      { _id: params.id, ...scope, status: { $nin: FINISHED } },
      {
        status: "RESOLVED",
        resolution: body.resolution,
        resolvedBy: req.user._id,
        resolvedAt: new Date(),
      },
      { new: true }
    ).populate("createdBy", PERSON_FIELDS);

    if (!ticket) {
      const exists = await Ticket.exists({ _id: params.id, ...scope });
      return exists
        ? fail(res, 409, "This ticket is already solved or closed")
        : fail(res, 404, "Ticket not found");
    }

    if (ticket.createdBy?.email) {
      const message =
        `Good news, your ticket has been solved.\n\n` +
        `Title: ${ticket.title}\n` +
        `Solved by: ${req.user.email}\n\n` +
        `Resolution:\n${ticket.resolution}\n\n` +
        `Log into your dashboard to view the full details.`;

      sendMail(ticket.createdBy.email, `Ticket solved: ${ticket.title}`, message).catch((error) => {
        console.error("Failed to send resolution email:", error.message);
      });
    }

    return res.status(200).json({
      message: "Ticket marked as completed and solved",
      ticket: {
        _id: ticket._id,
        status: ticket.status,
        resolution: ticket.resolution,
        resolvedAt: ticket.resolvedAt,
        resolvedBy: { _id: req.user._id, email: req.user.email },
      },
    });
  } catch (error) {
    console.error("Error resolving ticket:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};

export const reassignTicket = async (req, res) => {
  try {
    const params = parse(idSchema, req.params, res);
    if (!params) return;

    const body = parse(reassignSchema, req.body, res);
    if (!body) return;

    const assignee = await User.findOne({
      _id: body.assignedTo,
      role: { $in: ["moderator", "admin"] },
    })
      .select("email name role")
      .lean();

    if (!assignee) {
      return fail(res, 404, "Assignee not found or is not a moderator or admin");
    }

    const scope = scopeFor(req.user);

    if (scope.assignedTo && String(scope.assignedTo) === String(assignee._id)) {
      return fail(res, 409, "Ticket is already assigned to this person");
    }

    const filter = { _id: params.id, status: { $nin: FINISHED }, ...scope };
    if (!scope.assignedTo) filter.assignedTo = { $ne: assignee._id };

    const ticket = await Ticket.findOneAndUpdate(filter, { assignedTo: assignee._id }, { new: true });

    if (!ticket) {
      const current = await Ticket.findOne({ _id: params.id, ...scope }).select("status").lean();
      if (!current) return fail(res, 404, "Ticket not found");
      if (FINISHED.includes(current.status)) {
        return fail(res, 409, "Solved or closed tickets cannot be reassigned");
      }
      return fail(res, 409, "Ticket is already assigned to this person");
    }

    if (String(assignee._id) !== String(req.user._id)) {
      const message =
        `A ticket has been reassigned to you by ${req.user.email}.\n\n` +
        `Title: ${ticket.title}\n` +
        `Priority: ${ticket.priority || "not set"}\n` +
        `SLA deadline: ${ticket.deadline ? new Date(ticket.deadline).toUTCString() : "not set"}\n\n` +
        `Log into your dashboard, review the ticket, and resolve it before the deadline.`;

      sendMail(assignee.email, `Ticket reassigned to you: ${ticket.title}`, message).catch((error) => {
        console.error("Failed to send reassignment email:", error.message);
      });
    }

    return res.status(200).json({
      message: "Ticket reassigned",
      ticket: {
        _id: ticket._id,
        assignedTo: { _id: assignee._id, email: assignee.email, name: assignee.name },
      },
    });
  } catch (error) {
    console.error("Error reassigning ticket:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};

export const reanalyzeTicket = async (req, res) => {
  try {
    const params = parse(idSchema, req.params, res);
    if (!params) return;

    const ticket = await Ticket.findById(params.id);
    if (!ticket) return fail(res, 404, "Ticket not found");

    if (FINISHED.includes(ticket.status)) {
      return fail(res, 409, "Solved or closed tickets cannot be re-analyzed");
    }

    ticket.aiStatus = "PENDING";
    await ticket.save();

    const queued = await publishEvent("ticket/created", {
      ticketId: ticket._id.toString(),
      aiModel: ticket.aiModel || DEFAULT_AI_MODEL,
    });

    if (!queued) return fail(res, 503, "Unable to queue AI analysis right now");

    return res.status(202).json({ message: "AI analysis re-queued" });
  } catch (error) {
    console.error("Error re-queuing ticket:", error.message);
    return fail(res, 500, "Internal Server Error");
  }
};