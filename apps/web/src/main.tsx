import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/theme.css";
import "./ui/lab.css";
import "./ui/app.css";
import "./ui/glass.css";
import "./ui/bubble.css";
import { App } from "./App.tsx";
import { applyGlass } from "./lib/glass";
import { applyTheme } from "./lib/theme";

applyTheme();
applyGlass();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
