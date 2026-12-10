import bcrypt from "bcrypt";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import User from "../models/user.js";
import Ticket from "../models/ticket.js";
import { inngest } from "../Inngest/client.js";

const BCRYPT_ROUNDS = 12;
const TOKEN_EXPIRES_IN = "1d";
const ROLES = ["user", "moderator", "admin"];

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

const emptyToUndefined = (value) => (value === "" || value === null ? undefined : value);

const email = z.string().trim().toLowerCase().email().max(254);
const skills = z.array(z.string().trim().min(1).max(40)).max(20);
const role = z.preprocess(emptyToUndefined, z.string().trim().toLowerCase().pipe(z.enum(ROLES)).optional());

const signupSchema = z.object({
  name: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  email,
  password: z.string().min(8).max(72),
  skills: z.preprocess(emptyToUndefined, skills.default([])),
  role,
  staffToken: z.preprocess(emptyToUndefined, z.string().optional()),
});

const loginSchema = z.object({
  email,
  password: z.string().min(1).max(72),
});

const updateUserSchema = z.object({
  email,
  skills: skills.optional(),
  role,
});

const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
};

const signToken = (user) =>
  jwt.sign(
    { _id: String(user._id), role: user.role, tv: user.tokenVersion ?? 0 },
    process.env.JWT_SECRET,
    { expiresIn: TOKEN_EXPIRES_IN, algorithm: "HS256" }
  );

const publishEvent = async (name, data) => {
  try {
    await inngest.send({ name, data });
  } catch (error) {
    console.error(`Failed to publish event ${name}:`, error.message);
  }
};

export const signup = async (req, res) => {
  try {
    const body = parse(signupSchema, req.body, res);
    if (!body) return;

    const { name, email, password, skills, role, staffToken } = body;

    if (await User.exists({ email })) {
      return fail(res, 409, "Email already registered");
    }

    let finalRole = "user";

    if (role === "moderator" || role === "admin") {
      if (!safeEqual(staffToken, process.env.STAFF_SIGNUP_TOKEN)) {
        return fail(res, 403, "Unauthorized: Invalid staff registration token.");
      }
      finalRole = role;
    }

    const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = await User.create({
      name,
      email,
      password: hashed,
      role: finalRole,
      skills: finalRole === "moderator" ? skills : [],
    });

    await publishEvent("user/signup", { email: user.email, role: user.role });

    return res.status(201).json({ user, token: signToken(user) });
  } catch (error) {
    console.error("Signup error:", error);
    return fail(res, 500, "Signup failed");
  }
};

export const login = async (req, res) => {
  try {
    const body = parse(loginSchema, req.body, res);
    if (!body) return;

    const { email, password } = body;

    const user = await User.findOne({ email }).select("+password +tokenVersion");
    const isMatch = user ? await bcrypt.compare(password, user.password) : false;

    if (!user || !isMatch) {
      return fail(res, 401, "Invalid email or password");
    }

    return res.json({ user, token: signToken(user) });
  } catch (error) {
    console.error("Login error:", error);
    return fail(res, 500, "Login failed");
  }
};

export const logout = async (req, res) => {
  try {
    await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
    return res.json({ message: "Logout successfully" });
  } catch (error) {
    console.error("Logout error:", error);
    return fail(res, 500, "Logout failed");
  }
};

export const me = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return fail(res, 404, "User not found");
    return res.json({ user });
  } catch (error) {
    console.error("Profile error:", error);
    return fail(res, 500, "Failed to fetch profile");
  }
};

export const updateUser = async (req, res) => {
  try {
    const body = parse(updateUserSchema, req.body, res);
    if (!body) return;

    const { email, skills, role } = body;

    if (skills === undefined && role === undefined) {
      return fail(res, 400, "Provide skills or role to update");
    }

    const target = await User.findOne({ email });
    if (!target) return fail(res, 404, "User not found");

    const roleChanged = role !== undefined && role !== target.role;

    if (roleChanged && String(target._id) === String(req.user._id)) {
      return fail(res, 400, "You cannot change your own role");
    }

    const update = { $set: {} };
    if (skills?.length) update.$set.skills = skills;
    if (roleChanged) {
      update.$set.role = role;
      update.$inc = { tokenVersion: 1 };
    }

    if (!Object.keys(update.$set).length) {
      return res.json({ message: "No changes to apply", user: target });
    }

    const user = await User.findByIdAndUpdate(target._id, update, { new: true, runValidators: true });

    return res.json({ message: "User updated successfully", user });
  } catch (error) {
    console.error("Update user error:", error);
    return fail(res, 500, "Update failed");
  }
};

export const getUsers = async (req, res) => {
  try {
    const users = await User.find().sort({ email: 1 }).limit(500);
    return res.json(users);
  } catch (error) {
    console.error("Fetch users error:", error);
    return fail(res, 500, "Failed to fetch users");
  }
};

export const getStaff = async (req, res) => {
  try {
    const staff = await User.find({ role: { $in: ["moderator", "admin"] } })
      .select("email name role skills")
      .sort({ role: 1, email: 1 })
      .lean();

    const counts = await Ticket.aggregate([
      {
        $match: {
          assignedTo: { $in: staff.map((member) => member._id) },
          status: { $nin: ["RESOLVED", "CLOSED"] },
        },
      },
      { $group: { _id: "$assignedTo", count: { $sum: 1 } } },
    ]);

    const load = new Map(counts.map((row) => [String(row._id), row.count]));

    return res.json(staff.map((member) => ({ ...member, openTickets: load.get(String(member._id)) || 0 })));
  } catch (error) {
    console.error("Fetch staff error:", error);
    return fail(res, 500, "Failed to fetch staff");
  }
};