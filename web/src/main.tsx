import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { applyAppearance } from "./appearance";

applyAppearance();

createRoot(document.getElementById("root")!).render(<App />);
