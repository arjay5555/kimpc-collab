import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
// Generated dark-theme rules load before any page stylesheet so page-level and hand-written
// dark overrides win ties on specificity.
import "./styles/dark-auto.css";
import "./styles/dark-fixes.css";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import "./services/theme";

// Import existing CSS styles
import "./styles/styles.css";
import "./styles/login-coop.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
