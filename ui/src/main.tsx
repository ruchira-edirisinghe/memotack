import "@fontsource-variable/figtree";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Widget } from "./Widget";
import "./app.css";

// The browser's own right-click menu does not belong in an app. It stays where text can be pasted.
if (!import.meta.env.DEV) addEventListener("contextmenu", (e) => { if (!(e.target as HTMLElement).closest("input,textarea")) e.preventDefault(); });
const widget = new URLSearchParams(location.search).has("widget");
document.documentElement.classList.toggle("widget", widget);
createRoot(document.getElementById("root")!).render(widget ? <Widget /> : <App />);
