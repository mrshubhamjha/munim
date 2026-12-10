import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { applyAppearance } from "./appearance";
import { DialogHost } from "./dialog";
import { registerOffline } from "./offline";

applyAppearance();
registerOffline();

createRoot(document.getElementById("root")!).render(<><App /><DialogHost /></>);
