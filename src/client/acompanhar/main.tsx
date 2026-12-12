import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "../pedido/ficha.css";
import "./acompanhar.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
