// The app opens the page with ?dark=1 or ?dark=0, so the preloader already has the chosen look.
const dark = new URLSearchParams(location.search).get("dark");
if (dark) document.documentElement.dataset.theme = dark === "1" ? "dark" : "light";
