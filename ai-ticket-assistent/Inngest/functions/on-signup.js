import { NonRetriableError } from "inngest";
import { inngest } from "../client.js";
import User from "../../models/user.js";
import { sendMail } from "../../utils/mailer.js";

export const onUserSignup = inngest.createFunction(
  {
    id: "on-user-signup",
    retries: 3,
    triggers: [{ event: "user/signup" }],
  },
  async ({ event, step }) => {
    const { email } = event.data;

    const verifiedEmail = await step.run("get-user-email", async () => {
      const user = await User.findOne({ email }).select("email").lean();
      if (!user) {
        throw new NonRetriableError("User no longer exists in our database");
      }
      return user.email;
    });

    await step.run("send-welcome-email", async () => {
      const subject = "Welcome to SmartTicket TMS!";
      const message =
        "Welcome aboard! Your account is active.\n\n" +
        "If you encounter any bugs, system crashes, or telemetry errors on your platform, simply submit a ticket in your main dashboard queue. " +
        "Our AI co-pilot will triage it instantly and assign a dedicated engineering moderator to fix it.";
      await sendMail(verifiedEmail, subject, message);
    });

    return { success: true };
  }
);