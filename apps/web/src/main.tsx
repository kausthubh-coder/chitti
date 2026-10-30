import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/theme.css";
import "./ui/lab.css";
import "./ui/app.css";
import "./ui/glass.css";
import { App } from "./App.tsx";
import { applyGlassUi } from "./lib/glassUi";
import { applyTheme } from "./lib/theme";

applyTheme();
applyGlassUi();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
