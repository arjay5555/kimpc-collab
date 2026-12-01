import { db } from "../lib/http.mjs";

export default async function globalTeardown() {
  const counts = await db.cleanup();
  console.log("[qa cleanup]", JSON.stringify(counts));
  await db.close();
}
