import React from "react";

export default class PageErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <main className="wz-page-error" role="alert">
        <h1>This page couldn’t open</h1>
        <p>Reload the page or return to the portal.</p>
        <button type="button" onClick={() => window.location.reload()}>Reload page</button>
        {" "}
        <a href="/">Return to portal</a>
      </main>
    );
  }
}
