/**
 * MVCC transactions for multi-document writes.
 *
 * MongoDB (WiredTiger) is an MVCC engine: a transaction started with readConcern "snapshot" reads
 * one consistent point-in-time view of the data while other requests keep writing, and its own
 * writes become visible to others only at commit, all together. If two transactions write the same
 * document, one gets a WriteConflict and is retried automatically.
 *
 * Usage:
 *   const { withTransaction, afterCommit } = require("../utils/transaction");
 *   const result = await withTransaction(async () => {
 *     const app = await Application.findById(id);      // reads from the snapshot
 *     await MachineryUnit.updateOne(...);              // joins the transaction automatically
 *     afterCommit(() => sendEmail(...));               // runs once, only if the commit succeeds
 *     return app;
 *   });
 *
 * Mongoose's transactionAsyncLocalStorage makes every query/save inside the callback use the
 * transaction session without passing { session } by hand. The callback may run more than once
 * (transient errors / write conflicts are retried), so external side effects (email, push, HTTP,
 * files) must go through afterCommit().
 */
const { AsyncLocalStorage } = require("async_hooks");
const mongoose = require("mongoose");

mongoose.set("transactionAsyncLocalStorage", true);

const TRANSACTION_OPTIONS = {
  readConcern: { level: "snapshot" },
  writeConcern: { w: "majority" },
  readPreference: "primary",
};

const commitHooks = new AsyncLocalStorage();

/**
 * Runs fn inside a snapshot transaction (nested calls join the outer transaction).
 * Resolves with fn's return value after the commit; runs afterCommit callbacks once, in order.
 */
async function withTransaction(fn) {
  const outer = commitHooks.getStore();
  if (outer) return fn(outer.session); // already inside a transaction: share it

  const hooks = [];
  const result = await commitHooks.run(hooks, () =>
    mongoose.connection.transaction(async (session) => {
      hooks.length = 0; // a retried attempt starts with a clean list
      hooks.session = session;
      return fn(session); // session is optional: queries join it automatically
    }, TRANSACTION_OPTIONS)
  );

  for (const hook of hooks) {
    try {
      await hook();
    } catch (err) {
      console.error("[transaction] after-commit task failed:", err.message);
    }
  }
  return result;
}

/** Defers a side effect until the surrounding transaction commits (runs now if there is none). */
function afterCommit(task) {
  const hooks = commitHooks.getStore();
  if (hooks) hooks.push(task);
  else Promise.resolve().then(task).catch((err) => console.error("[transaction] task failed:", err.message));
}

function inTransaction() {
  return Boolean(commitHooks.getStore());
}

module.exports = { withTransaction, afterCommit, inTransaction, TRANSACTION_OPTIONS };
