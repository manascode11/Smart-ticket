import "dotenv/config";
import { Inngest } from "inngest";

export const inngest = new Inngest({
  id: "smart-ticket-assistant",
  isDev: process.env.INNGEST_DEV === "1",
});