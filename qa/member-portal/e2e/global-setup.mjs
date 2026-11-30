import fs from "node:fs";
import { createQaMember } from "../lib/http.mjs";

// Creates the QA member used by the browser tests and stores its credentials.
export default async function globalSetup() {
  const member = await createQaMember("e2e");
  fs.mkdirSync(".auth", { recursive: true });
  fs.writeFileSync(".auth/member.json", JSON.stringify({ email: member.email, phone: member.phone }));
  const { db } = await import("../lib/http.mjs");
  await db.close();
}
