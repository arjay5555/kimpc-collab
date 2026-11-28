import React, { useEffect, useRef, useState } from "react";
import { PHONE_MAX_LENGTH, sanitizePhoneInput } from "../../utils/phone";
import "./account-dialog.css";

export default function CreateAccountDialog({ form, onChange, onSubmit, onClose, onGeneratePassword }) {
  const dialogRef = useRef(null);
  const [showPassword, setShowPassword] = useState(false);
  const { role, isSubmitting, feedback } = form;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const changeField = (event) => {
    const { name, value, type, checked } = event.target;
    let nextValue = type === "checkbox" ? checked : value;
    if (name === "phone") nextValue = sanitizePhoneInput(value);
    if (name === "adminPin") nextValue = value.replace(/\D/g, "");
    onChange(name, nextValue);
  };

  return (
    <dialog ref={dialogRef} className="wz-account-dialog wz-create-account-dialog" aria-labelledby="create-account-heading"
      onClose={onClose} onCancel={(event) => { if (isSubmitting) event.preventDefault(); }}>
      <header className="wz-account-dialog-header">
        <div>
          <h2 id="create-account-heading">Add account</h2>
          <p>The account holder must confirm their email before signing in.</p>
        </div>
        <button type="button" className="wz-account-view-button" disabled={isSubmitting}
          onClick={() => dialogRef.current.close()}>Close</button>
      </header>

      <form onSubmit={onSubmit}>
        <fieldset className="wz-create-account-fields" disabled={isSubmitting}>
          <div className="wz-account-edit-grid">
            <label className="wz-create-account-wide">
              <span>Full name</span>
              <input name="fullName" type="text" autoComplete="section-new-account name" required
                value={form.fullName} onChange={changeField} />
            </label>
            <label>
              <span>Email</span>
              <input name="email" type="email" autoComplete="section-new-account email" required
                value={form.email} onChange={changeField} />
            </label>
            <label>
              <span>Phone <small>(optional)</small></span>
              <input name="phone" type="tel" autoComplete="section-new-account tel" maxLength={PHONE_MAX_LENGTH}
                value={form.phone} onChange={changeField} />
            </label>
            <label>
              <span>Role</span>
              <select name="role" value={role} onChange={changeField}>
                <option value="member">Member</option>
                <option value="manager">Manager</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <label>
              <span>Cooperative ID <small>(optional)</small></span>
              <input name="cooperativeId" type="text" value={form.cooperativeId} onChange={changeField}
                placeholder={role === "admin" ? "Leave blank if not assigned" : "Assigned automatically if blank"} />
            </label>
            {role === "admin" && (
              <label className="wz-create-account-wide">
                <span>Administrator setup PIN <small>(optional)</small></span>
                <input name="adminPin" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
                  value={form.adminPin} onChange={changeField} placeholder="Generated automatically if blank" />
              </label>
            )}
            <div className="wz-create-account-wide wz-create-account-password">
              <label htmlFor="add-account-password">Initial password</label>
              <div>
                <input id="add-account-password" name="password" type={showPassword ? "text" : "password"}
                  autoComplete="new-password" required minLength={6} value={form.password} onChange={changeField} />
                <button type="button" className="wz-account-view-button" onClick={() => setShowPassword((visible) => !visible)}>
                  {showPassword ? "Hide" : "Show"}
                </button>
                <button type="button" className="wz-account-view-button" onClick={onGeneratePassword}>Generate</button>
              </div>
            </div>
          </div>

          <label className="wz-create-account-password-option">
            <input type="checkbox" name="mustChangePassword" checked={form.mustChangePassword} onChange={changeField} />
            Require a new password on first sign-in
          </label>
        </fieldset>
        {feedback.message && <p className="wz-account-feedback" role={feedback.isError ? "alert" : "status"}>{feedback.message}</p>}
        <footer className="wz-create-account-footer">
          <button type="button" className="wz-account-view-button" disabled={isSubmitting}
            onClick={() => dialogRef.current.close()}>Cancel</button>
          <button type="submit" className="wz-account-view-button wz-create-account-primary" disabled={isSubmitting}>
            {isSubmitting ? "Creating…" : "Create account"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
