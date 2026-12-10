import jwt from "jsonwebtoken";
import User from "../models/user.js";

const deny = (res, status, message) => res.status(status).json({ error: message, message });

export const authenticate = async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return deny(res, 401, "Access denied. No token found.");
    }

    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET, { algorithms: ["HS256"] });

    const user = await User.findById(decoded._id).select("email role +tokenVersion").lean();
    if (!user || (decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      return deny(res, 401, "Session expired. Please log in again.");
    }

    req.user = { _id: user._id, email: user.email, role: user.role };
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return deny(res, 401, "Invalid or expired token");
    }
    next(error);
  }
};

export const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return deny(res, 403, "Forbidden");
  }
  next();
};