import "./lib/apiBase";
import { StrictMode } from "react";
import { initI18n } from "./lib/i18n";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/app.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

initI18n();
