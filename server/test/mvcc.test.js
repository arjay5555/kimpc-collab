// MVCC: snapshot transactions (atomic multi-document writes, consistent reads, write-conflict
// retry, side effects only after commit) and version-checked saves on the newly versioned models.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-".padEnd(48, "x");

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const { withTransaction, afterCommit } = require("../utils/transaction");
const { saveVersioned, VersionConflictError } = require("../utils/concurrency");
const { Notification, SupportMessage, Transaction, MachineryUsage, MachineryMaintenance } = require("../models");
const SystemSetting = require("../models/SystemSetting");

let replSet;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  // Collections must exist before use inside a transaction on older servers.
  await Promise.all([Notification, SupportMessage, SystemSetting].map((M) => M.createCollection().catch(() => {})));
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

const note = (title) => ({ memberEmail: "m@test.local", title, message: "x", type: "system" });

test("a failed transaction rolls back every write (atomicity)", async () => {
  await assert.rejects(
    withTransaction(async () => {
      await Notification.create([note("a")]);
      await SystemSetting.setSystemSetting("k", 1);
      throw new Error("boom");
    }),
    /boom/
  );
  assert.equal(await Notification.countDocuments(), 0);
  assert.equal(await SystemSetting.countDocuments({ key: "k" }), 0);
});

test("reads inside a transaction see one snapshot while others write (isolation)", async () => {
  await Notification.create(note("before"));
  const counts = await withTransaction(async () => {
    const first = await Notification.countDocuments();
    // A write from outside the transaction (different session) after the snapshot started.
    await Notification.collection.insertOne(note("concurrent"), { session: undefined });
    const second = await Notification.countDocuments();
    return [first, second];
  });
  assert.deepEqual(counts, [1, 1]);
  assert.equal(await Notification.countDocuments(), 2); // visible once outside the snapshot
});

test("concurrent transactions on the same document: write conflict is retried, no lost update", async () => {
  await SystemSetting.create({ key: "counter", value: 0 });
  const bump = () =>
    withTransaction(async () => {
      const doc = await SystemSetting.findOne({ key: "counter" });
      await new Promise((r) => setTimeout(r, 30)); // overlap the two transactions
      await SystemSetting.updateOne({ key: "counter" }, { $set: { value: doc.value + 1 } });
    });
  await Promise.all([bump(), bump()]);
  const final = await SystemSetting.findOne({ key: "counter" });
  assert.equal(final.value, 2);
});

test("afterCommit side effects run once after commit and never after a rollback", async () => {
  const sent = [];
  await withTransaction(async () => {
    await Notification.create([note("ok")]);
    afterCommit(() => sent.push("committed"));
    assert.deepEqual(sent, []); // not yet
  });
  await withTransaction(async () => {
    afterCommit(() => sent.push("rolled-back"));
    throw new Error("abort");
  }).catch(() => {});
  assert.deepEqual(sent, ["committed"]);
});

test("nested withTransaction joins the outer transaction", async () => {
  await assert.rejects(
    withTransaction(async () => {
      await withTransaction(async () => Notification.create([note("inner")]));
      throw new Error("outer fails");
    })
  );
  assert.equal(await Notification.countDocuments(), 0);
});

test("newly versioned models reject stale saves with 409 VERSION_CONFLICT", async () => {
  const msg = await SupportMessage.create({ memberEmail: "m@test.local", memberName: "M", subject: "S", message: "hello" });
  assert.equal(msg.version, 0);
  const a = await SupportMessage.findById(msg._id);
  const b = await SupportMessage.findById(msg._id);
  a.reply = "first";
  await saveVersioned(a);
  b.reply = "second";
  await assert.rejects(saveVersioned(b), VersionConflictError);
  assert.equal((await SupportMessage.findById(msg._id)).reply, "first");

  for (const Model of [Transaction, MachineryUsage, MachineryMaintenance]) {
    assert.equal(Model.schema.options.versionKey, "version");
    assert.equal(Model.schema.options.optimisticConcurrency, true);
  }
});
