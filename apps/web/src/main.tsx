import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "bubli/styles.css";
import "./ui/theme.css";
import "./ui/lab.css";
import "./ui/app.css";
import "./ui/bubbles.css";
import { App } from "./App.tsx";
import { applyGlass } from "./lib/glass";
import { applyTheme } from "./lib/theme";
import { ChittiBubbles } from "./ui/bubbles";

applyTheme();
applyGlass();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ChittiBubbles>
      <App />
    </ChittiBubbles>
  </StrictMode>,
);
