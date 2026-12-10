import "dotenv/config";
import nodemailer from "nodemailer";

const transporter = nodemailer.createTransport({
  host: process.env.MAILTRAP_SMTP_HOST,
  port: Number(process.env.MAILTRAP_SMTP_PORT || 2525),
  secure: false,
  pool: true,
  maxConnections: 3,
  auth: {
    user: process.env.MAILTRAP_SMTP_USER,
    pass: process.env.MAILTRAP_SMTP_PASS,
  },
});

export const sendMail = async (to, subject, text) => {
  try {
    const info = await transporter.sendMail({
      from: '"SmartTicket TMS" <noreply@tms.com>',
      to,
      subject,
      text,
    });

    console.log("Message sent successfully:", info.messageId);
    return info;
  } catch (error) {
    console.error("Mail utility error:", error.message);
    throw error;
  }
};