import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { CloseDialog } from "./closing/CloseDialog";
import { guardWindowClose } from "./closing/closeGuard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { WindowControls } from "./components/WindowBar";
import { applyMotion } from "./lib/motion";
import { applyTheme } from "./lib/theme";
import "./styles.css";

applyTheme();
applyMotion();
guardWindowClose();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary part="Texo" as="window">
      <App />
    </ErrorBoundary>
    {/* Outside the app, so closing still asks after a crash in it. */}
    <CloseDialog />
    <WindowControls />
  </StrictMode>,
);
