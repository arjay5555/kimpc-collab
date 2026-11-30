import React, { useEffect, useRef, useState } from "react";
import PremiumIcon from "../../components/PremiumIcon";
import "./account-dialog.css";

const dateFormat = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" });
const profileFields = [
  ["fullName", "Full name"],
  ["cooperativeId", "Cooperative ID"],
  ["username", "Username"],
  ["email", "Email", "email"],
  ["phone", "Phone", "tel"],
  ["address", "Address"],
  ["address2", "Address line 2"],
  ["city", "City"],
  ["region", "Province or region"],
  ["postalCode", "Postal code"],
  ["country", "Country"],
  ["defaultFarmLocation", "Default farm location"],
];

function profileValues(account) {
  return Object.fromEntries(profileFields.map(([field]) => [
    field, (field === "defaultFarmLocation" ? account.memberSettings?.defaultFarmLocation : account[field]) ?? "",
  ]));
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : "—";
}

function DetailSection({ title, details }) {
  return (
    <section className="wz-account-detail-section">
      <h3>{title}</h3>
      <dl className="wz-account-details">
        {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}
      </dl>
    </section>
  );
}

export default function AccountDialog({
  account, mode, status, actingManager, onClose, onActivate, onDecline, onDeactivate, onManagerAccess,
  onSaveProfile, onIssueOtp,
}) {
  const dialogRef = useRef(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({});
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const changingStatus = mode === "status";
  const canRecover = status.key === "active" && !account.isArchived && account.emailVerified &&
    account.verificationStatus === "verified";
  const name = account.fullName || account.email;
  const initials = account.fullName?.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0].toUpperCase()).join("") || account.email?.[0]?.toUpperCase() || "A";
  const role = { admin: "Admin", manager: "Manager", member: "Member" }[account.role] ?? "Member";
  const address = [account.address, account.address2, account.city, account.region, account.postalCode, account.country]
    .filter(Boolean).join(", ");
  const profileDetails = [
    ["Cooperative ID", account.cooperativeId],
    ["Username", account.username],
    ["Phone", account.phone],
    ["Address", address],
    ["Default farm location", account.memberSettings?.defaultFarmLocation],
  ];
  const accountHistory = [
    ["Email verified", account.emailVerified ? "Yes" : "No"],
    ["Email confirmed on", formatDate(account.emailVerifiedAt)],
    ["Registered", formatDate(account.createdAt)],
    ["Verified", formatDate(account.verifiedAt)],
    ["Last updated", formatDate(account.updatedAt)],
    ["Terms accepted", formatDate(account.termsAcceptedAt)],
  ];
  if (account.isSuspended) {
    accountHistory.push(["Suspended on", formatDate(account.suspendedAt)], ["Suspension reason", account.suspensionReason]);
  }
  if (account.isArchived) accountHistory.push(["Archived on", formatDate(account.archivedAt)]);

  const applyAction = (action) => {
    dialogRef.current.close();
    action();
  };

  const saveProfile = async (event) => {
    event.preventDefault();
    const changes = Object.fromEntries(Object.entries(edit.values)
      .map(([field, value]) => [field, value.trim()])
      .filter(([field, value]) => value !== edit.original[field].trim()));
    if (Object.keys(changes).length === 0) {
      setEdit(null);
      return;
    }
    if (changes.email && !window.confirm("Change the account email? The account will be signed out, and future reset links will go to the new address.")) return;
    setBusy(true);
    setFeedback({});
    const error = await onSaveProfile(changes, edit.version);
    setBusy(false);
    setFeedback(error ? { error } : { message: "Profile saved." });
    if (!error) setEdit(null);
  };

  const runRecovery = async (action) => {
    setBusy(true);
    setFeedback(await action());
    setBusy(false);
  };

  return (
    <dialog ref={dialogRef} className="wz-account-dialog" data-mode={mode} aria-labelledby="account-dialog-title"
      onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <header className="wz-account-dialog-header">
        {changingStatus ? (
          <div>
            <h2 id="account-dialog-title">Change account status</h2>
            <p>{name}</p>
          </div>
        ) : (
          <div className="wz-account-identity">
            <span className="wz-account-initials" aria-hidden="true">{initials}</span>
            <div>
              <h2 id="account-dialog-title">{name}</h2>
              {account.email && <p>{account.email}</p>}
              <div className="wz-account-identity-tags">
                <span>{role}</span>
                <span className="wz-account-identity-status" data-status={status.key}>{status.label}</span>
              </div>
            </div>
          </div>
        )}
        <form method="dialog">
          <button type="submit" className="wz-account-view-button" disabled={busy}>Close</button>
        </form>
      </header>
      {changingStatus ? (
        <div>
          <p className="wz-account-current-status">Current status <strong>{status.label}</strong></p>
          <div className="wz-account-dialog-actions">
            {status.key !== "active" && <button className="wz-account-view-button" type="button" onClick={() => applyAction(onActivate)}>
              {status.key === "pending" ? "Approve and activate" : "Activate account"}
            </button>}
            {status.key !== "declined" && <button className="wz-account-view-button" type="button" onClick={() => applyAction(onDecline)}>Decline account</button>}
            {status.key !== "deactivated" && status.key !== "declined" &&
              <button className="wz-account-view-button" type="button" onClick={() => applyAction(onDeactivate)}>Deactivate account</button>}
          </div>
        </div>
      ) : (
        <div className="wz-account-profile">
          {feedback.error && <p className="wz-account-feedback" role="alert">{feedback.error}</p>}
          {feedback.message && <p className="wz-account-feedback" role="status">{feedback.message}</p>}
          <section className="wz-account-detail-section">
            <div className="wz-account-section-heading">
              <h3>Profile and contact</h3>
              {!edit && <button type="button" className="wz-account-view-button" disabled={busy} onClick={() => {
                const values = profileValues(account);
                setFeedback({});
                setEdit({ original: values, values, version: account.version });
              }}>
                <PremiumIcon name="edit" size={16} /> Edit
              </button>}
            </div>
            {edit ? (
              <form onSubmit={saveProfile}>
                <div className="wz-account-edit-grid">
                  {profileFields.map(([field, label, type]) => <label key={field}>
                    <span>{label}</span>
                    <input type={type || "text"} value={edit.values[field]}
                      required={field === "fullName" || field === "email"}
                      maxLength={{ email: 254, username: 30, cooperativeId: 40 }[field] ?? 500}
                      disabled={busy}
                      onChange={(event) => setEdit({ ...edit, values: { ...edit.values, [field]: event.target.value } })} />
                  </label>)}
                </div>
                <div className="wz-account-dialog-actions">
                  <button type="submit" className="wz-account-view-button" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
                  <button type="button" className="wz-account-view-button" disabled={busy} onClick={() => setEdit(null)}>Cancel</button>
                </div>
              </form>
            ) : (
              <dl className="wz-account-details">
                {profileDetails.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}
              </dl>
            )}
          </section>
          <DetailSection title="Account history" details={accountHistory} />
          {actingManager && (
            <DetailSection title="Temporary manager access" details={[
              ["Acting manager until", formatDate(account.managerCover.until)],
              ["Assigned by", account.managerCover.assignedBy],
            ]} />
          )}
          {!edit && account.role === "member" && status.key === "active" && (
            <div className="wz-account-dialog-actions">
              <button type="button" className="wz-account-view-button" onClick={() => applyAction(onManagerAccess)}>
                {actingManager ? "Edit manager access" : "Assign acting manager"}
              </button>
            </div>
          )}
          {!edit && <section className="wz-account-detail-section">
            <h3>Password recovery</h3>
            <p className="wz-account-recovery-note">{canRecover
              ? "Issue a one-time password only when the account holder requests one."
              : "Password recovery is available for active, verified accounts."}</p>
            <div className="wz-account-dialog-actions">
              <button type="button" className="wz-account-view-button" disabled={busy || !canRecover || !account.adminPasswordRequested}
                onClick={() => runRecovery(onIssueOtp)}>Issue one-time password</button>
            </div>
            {canRecover && !account.adminPasswordRequested && !feedback.temporaryPassword &&
              <p className="wz-account-recovery-note">The account holder must select the admin one-time password option on the Forgot password form.</p>}
            {feedback.temporaryPassword && <div className="wz-account-recovery-secret" role="status">
              <code>{feedback.temporaryPassword}</code>
              <p>Share this password privately with the account holder. It expires in 15 minutes and works for one sign-in.</p>
            </div>}
          </section>}
        </div>
      )}
    </dialog>
  );
}
