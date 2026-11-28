process.env.JWT_SECRET = "password-recovery-test-secret".padEnd(48, "x");
process.env.RECAPTCHA_ENABLED = "false";
process.env.APP_BASE_URL = "http://localhost:3000";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const deliveries = [];
const activationEmails = [];
const mail = require("../services/mailer");
mail.dispatchEmail = async (message) => {
  activationEmails.push(message);
  return { sent: true };
};
mail.sendPasswordResetEmail = async (message) => {
  deliveries.push(message);
  return { sent: true };
};
mail.sendPasswordChangedNotificationEmail = async () => ({ sent: true });
const app = require("../app");
const Account = require("../models/Account");
const { generateUserToken } = require("../routes/routeHelpers");
let mongo;
let adminToken;
let passwordHash;

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  await Account.init();
  passwordHash = await bcrypt.hash("Original-Password", 10);
  const admin = await Account.create({ fullName: "Test Admin", email: "admin@recovery.test", passwordHash, role: "admin" });
  adminToken = generateUserToken(admin);
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const auth = (token) => ({ Authorization: "Bearer " + token });
const accountPath = (email) => "/api/accounts/" + encodeURIComponent(email);
const forgotPath = "/api/auth/forgot-password";
test("system settings require an admin and publish only validated portal content", async () => {
  const endpoint = "/api/admin/system-settings/content";
  const values = { name: "Test Cooperative", address: "Main Street", phone: "09171234567", email: "office@example.com", description: "", hours: "Weekdays" };
  const member = await Account.create({ fullName: "Settings Member", email: "settings-member@recovery.test", passwordHash });
  await request(app).get(endpoint).expect(401);
  await request(app).put(endpoint + "/organization").set(auth(generateUserToken(member))).send(values).expect(403);
  await request(app).put(endpoint + "/organization").set(auth(adminToken)).send({ ...values, privateKey: "unexpected" }).expect(400);
  await request(app).put(endpoint + "/organization").set(auth(adminToken)).send({ ...values, email: "invalid" }).expect(400);
  await request(app).put(endpoint + "/organization").set(auth(adminToken)).send(values).expect(200);
  const adminRead = await request(app).get(endpoint).set(auth(adminToken)).expect(200);
  assert.deepEqual(adminRead.body.values.organization, values);
  const publicRead = await request(app).get("/api/public/portal-content").expect(200);
  assert.deepEqual(publicRead.body.organization, values);
  assert.deepEqual(Object.keys(publicRead.body).sort(), ["branding", "organization", "website"]);
  const AuditLog = require("../models/AuditLog");
  assert.ok(await AuditLog.exists({ action: "SETTINGS_UPDATED", details: "Updated public portal settings for organization." }));

  const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUugAAAAASUVORK5CYII=";
  const combined = {
    organization: { ...values, cdaRegistration: "CDA-123" },
    branding: { systemName: "", loginLogo: logo, favicon: "" },
    website: {
      heroTitle: "", announcement: "", footer: "Cooperative rental services",
      bylaws: "Public bylaws", policy: "Public policies",
      steps: [{ title: "Apply", text: "Send a rental request." }],
      benefits: [{ title: "Member rates", text: "See cooperative rates.", icon: logo }],
    },
  };
  await request(app).put(endpoint).set(auth(adminToken)).send(combined).expect(200);
  const stored = await request(app).get(endpoint).set(auth(adminToken)).expect(200);
  assert.deepEqual(stored.body.values, combined);
  const published = await request(app).get("/api/public/portal-content").expect(200);
  assert.deepEqual(published.body.website, combined.website);
  assert.equal(published.body.organization.cdaRegistration, "CDA-123");
  const image = await request(app).get("/api/public/system-logo").expect("Content-Type", /image\/png/).expect(200);
  assert.deepEqual(image.body, Buffer.from(logo.split(",")[1], "base64"));
  await request(app).put(endpoint).set(auth(adminToken)).send({
    ...combined, branding: { ...combined.branding, loginLogo: "data:image/png;base64,QUJD" },
  }).expect(400);
});
const makeMember = (email) => Account.create({
  fullName: "Test Member", email, passwordHash, emailVerified: true, verificationStatus: "verified",
});

test("admin profile updates persist and leave account ownership fields intact", async () => {
  const admin = await Account.create({
    fullName: "Profile Admin", email: "profile-admin@recovery.test", passwordHash, role: "admin",
  });
  const headers = auth(generateUserToken(admin));
  const avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUugAAAAASUVORK5CYII=";
  await request(app).patch("/api/auth/profile").set(headers).send({
    fullName: "Updated Admin", username: "Workspace.Admin", address: "Main Street",
    region: "Bukidnon", avatar, email: "different@recovery.test", role: "member",
  }).expect(200);
  const saved = await request(app).get("/api/auth/me").set(headers).expect(200);
  assert.equal(saved.body.fullName, "Updated Admin");
  assert.equal(saved.body.username, "workspace.admin");
  assert.equal(saved.body.address, "Main Street");
  assert.equal(saved.body.region, "Bukidnon");
  assert.equal(saved.body.avatar, avatar);
  assert.equal(saved.body.email, admin.email);
  assert.equal(saved.body.role, "admin");
  await request(app).patch("/api/auth/profile").set(headers).send({ avatar: "data:text/html;base64,WA==" }).expect(400);
  const removed = await request(app).patch("/api/auth/profile").set(headers).send({ avatar: "" }).expect(200);
  assert.equal(removed.body.user.avatar, "");
});

test("forgot password does not send email for an unregistered account", async () => {
  const before = deliveries.length;
  const unknown = await request(app).post(forgotPath)
    .send({ identifier: "unregistered@recovery.test", requestAdminPassword: true }).expect(404);
  assert.match(unknown.body.error, /not registered/i);
  assert.equal(deliveries.length, before);
  const account = await makeMember("registered@recovery.test");
  const known = await request(app).post(forgotPath).send({ identifier: account.email }).expect(200);
  assert.equal(deliveries.length, before + 1);
  assert.equal(deliveries.at(-1).toEmail, account.email);
  assert.equal(known.body.message, "A password reset link will be sent to your registered email.");
});
const confirmEmail = (email) => {
  const message = activationEmails.findLast(({ to }) => to === email);
  assert.ok(message, "Activation email goes to the account address");
  const link = new URL(message.text.split("\n\n").at(-1));
  assert.equal(link.pathname, "/activate-account");
  return new URLSearchParams(link.hash.slice(1)).get("token");
};

test("an admin-created account activates from its email link before sign-in", async () => {
  const email = "admin-created@activation.test";
  const password = "Activation-Password1";
  const created = await request(app).post("/api/accounts").set(auth(adminToken)).send({
    email, fullName: "Admin Created", password, role: "manager", verificationStatus: "verified",
  }).expect(201);
  assert.equal(created.body.emailVerified, false);
  assert.equal(created.body.verificationStatus, "pending");
  assert.equal(created.body.activationEmailSent, true);
  assert.equal(created.body.emailActivationToken, undefined);
  await request(app).post("/api/login").send({ identifier: email, password }).expect(403);
  const token = confirmEmail(email);
  const confirmed = await request(app).post("/api/auth/activate-account").send({ token }).expect(200);
  assert.equal(confirmed.body.active, true);
  await request(app).post("/api/auth/activate-account").send({ token }).expect(400);
  await request(app).post("/api/login").send({ identifier: email, password }).expect(200);
});

test("self-service signup requires email confirmation before admins can approve or change status", async () => {
  const email = "self-service@activation.test";
  const password = "Activation-Password2";
  const register = await request(app).post("/api/register").send({
    firstName: "New", lastName: "Member", email, username: "activation.member", password,
    phone: "09171234567", address: "Kalilangan, Bukidnon", acceptTerms: true,
  }).expect(201);
  assert.equal(register.body.activationEmailSent, true);
  const accountUrl = "/api/admin" + accountPath(email).slice(4);
  const token = confirmEmail(email);
  await request(app).post("/api/login").send({ identifier: email, password }).expect(403);
  for (const action of ["activate", "verify", "deactivate", "decline", "toggle-active"]) {
    await request(app).patch(accountUrl + "/" + action).set(auth(adminToken)).send({}).expect(409);
  }
  await request(app).patch(accountPath(email)).set(auth(adminToken)).send({ emailVerified: true }).expect(409);
  await request(app).post("/api/auth/resend-activation").send({ email }).expect(200);
  const newToken = confirmEmail(email);
  assert.notEqual(token, newToken);
  await request(app).post("/api/auth/activate-account").send({ token }).expect(400);
  const confirmed = await request(app).post("/api/auth/activate-account").send({ token: newToken }).expect(200);
  assert.equal(confirmed.body.active, false);
  assert.equal((await Account.findOne({ email })).verificationStatus, "pending");
  await request(app).post("/api/login").send({ identifier: email, password }).expect(403);
  await request(app).patch(accountUrl + "/activate").set(auth(adminToken)).send({}).expect(200);
  await request(app).post("/api/login").send({ identifier: email, password }).expect(200);
});

test("only explicit opt-in enables one temporary sign-in followed by a required password change", async () => {
  const account = await makeMember("otp@recovery.test");
  const path = accountPath(account.email);
  await Account.collection.updateOne({ _id: account._id }, { $set: { forgotPasswordRequested: true } });
  await request(app).patch(path).set(auth(adminToken)).send({ issueRecoveryPassword: true }).expect(400);

  await request(app).post(forgotPath).send({ identifier: account.email }).expect(200);
  assert.equal((await Account.findById(account._id)).adminPasswordRequested, false);
  await request(app).patch(path).set(auth(adminToken)).send({ issueRecoveryPassword: true }).expect(400);
  await request(app).post(forgotPath).send({ identifier: account.email, requestAdminPassword: "true" }).expect(200);
  assert.equal((await Account.findById(account._id)).adminPasswordRequested, false);

  await request(app).post(forgotPath).send({ identifier: account.email, requestAdminPassword: true }).expect(200);
  assert.equal((await Account.findById(account._id)).adminPasswordRequested, true);
  const delivery = deliveries.findLast(({ toEmail }) => toEmail === account.email);
  assert.ok(delivery);
  const originalReset = new URL(delivery.resetLink).searchParams.get("token");

  const issued = await request(app).patch(path).set(auth(adminToken)).send({ issueRecoveryPassword: true }).expect(200);
  const temporaryPassword = issued.body.temporaryPassword;
  assert.equal(typeof temporaryPassword, "string");
  assert.equal(issued.body.account.adminPasswordRequested, false);
  assert.equal(issued.body.account.passwordHash, undefined);
  await request(app).get("/api/auth/verify-reset-token").query({ token: originalReset }).expect(200);
  await request(app).get("/api/auth/me").set(auth(generateUserToken(account))).expect(401);

  const login = { identifier: account.email, password: temporaryPassword };
  const firstSignIn = await request(app).post("/api/login").send(login).expect(200);
  assert.equal(firstSignIn.body.mustChangePassword, true);
  const changeAuth = auth(firstSignIn.body.token);
  await request(app).post("/api/login").send(login).expect(400);
  await request(app).get("/api/auth/me").set(changeAuth).expect(403);
  await request(app).post("/api/auth/change-password").set(changeAuth).send({
    currentPassword: temporaryPassword, newPassword: "New-Member-Password1", confirmPassword: "New-Member-Password1",
  }).expect(200);
  await request(app).get("/api/auth/verify-reset-token").query({ token: originalReset }).expect(400);
  await request(app).get("/api/auth/me").set(changeAuth).expect(401);
  const completed = await request(app).post("/api/login").send({
    identifier: account.email, password: "New-Member-Password1",
  }).expect(200);
  assert.equal(completed.body.mustChangePassword, false);
  await request(app).get("/api/auth/me").set(auth(completed.body.token)).expect(200);
});

test("forgot password finds usernames and cooperative IDs and emails only the registered address", async () => {
  const member = await makeMember("before@recovery.test");
  member.username = "recovery.user";
  member.cooperativeId = "M269999";
  await member.save();
  await request(app)
    .post("/api/admin/accounts/" + encodeURIComponent(member.email) + "/send-password-reset")
    .set(auth(adminToken)).expect(404);
  await request(app).post(forgotPath).send({ identifier: member.username, requestAdminPassword: true }).expect(200);
  const delivery = deliveries.find(({ toEmail }) => toEmail === member.email);
  assert.ok(delivery);
  const token = new URL(delivery.resetLink).searchParams.get("token");
  assert.equal((await Account.findById(member._id)).adminPasswordRequested, true);
  await request(app).patch(accountPath(member.email)).set(auth(adminToken)).send({ email: "invalid" }).expect(400);
  const edited = await request(app).patch(accountPath(member.email)).set(auth(adminToken)).send({
    email: "after@recovery.test", username: "new.member", phone: "09171234567", city: "Kalilangan",
    fullName: "Updated Member", address: "Updated address", defaultFarmLocation: "Updated farm",
  }).expect(200);
  assert.equal(edited.body.email, "after@recovery.test");
  assert.equal(edited.body.username, "new.member");
  assert.equal(edited.body.city, "Kalilangan");
  const reopened = await request(app).get(accountPath(edited.body.email)).set(auth(adminToken)).expect(200);
  assert.equal(reopened.body.username, "new.member");
  assert.equal(reopened.body.fullName, "Updated Member");
  assert.equal(reopened.body.address, "Updated address");
  assert.equal(reopened.body.memberSettings.defaultFarmLocation, "Updated farm");
  const directory = await request(app).get("/api/accounts").set(auth(adminToken)).expect(200);
  assert.equal(directory.body.find((account) => account.email === edited.body.email)?.city, "Kalilangan");
  assert.equal(edited.body.adminPasswordRequested, false);
  await request(app).get("/api/auth/verify-reset-token").query({ token }).expect(400);
  await request(app).post(forgotPath).send({ identifier: member.cooperativeId, requestAdminPassword: true }).expect(200);
  const next = deliveries.find(({ toEmail }) => toEmail === edited.body.email);
  const nextToken = new URL(next.resetLink).searchParams.get("token");
  const reset = { token: nextToken, newPassword: "Replacement-Password1", confirmPassword: "Replacement-Password1" };
  await request(app).post("/api/auth/reset-password").send(reset).expect(200);
  await request(app).post("/api/auth/reset-password").send(reset).expect(400);
  assert.equal((await Account.findById(member._id)).adminPasswordRequested, false);
});
