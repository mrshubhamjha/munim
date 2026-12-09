import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { applyAppearance } from "./appearance";
import { DialogHost } from "./dialog";

applyAppearance();

createRoot(document.getElementById("root")!).render(<><App /><DialogHost /></>);
