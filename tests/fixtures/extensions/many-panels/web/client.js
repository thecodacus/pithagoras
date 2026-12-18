/**
 * A stand-in for a portal with many extensions installed, for the chat's panel
 * drawer (core/web/src/components/PanelDrawer.tsx): a dozen panels, each with
 * an icon of its own, of which
 *
 *   "Timer"    is at work: its button says so (`live`)
 *   "Secrets"  is hidden: its button says so (`hidden`), and it is not listed
 *
 * Plain JavaScript with the portal's React, as the Notes example is: nothing
 * to build.
 */
const PANELS = [
  ["logs", "Logs", "M4 6h16M4 12h10M4 18h13"],
  ["metrics", "Metrics", "M4 20V10M10 20V4M16 20v-7M22 20H2"],
  ["database", "Database", "M4 6c0-2 16-2 16 0v12c0 2-16 2-16 0zM4 12c0 2 16 2 16 0"],
  ["calendar", "Calendar", "M4 6h16v14H4zM4 10h16M9 3v4M15 3v4"],
  ["mail", "Mail", "M3 6h18v12H3zM3 6l9 7 9-7"],
  ["translator", "Translator", "M4 5h8M8 3v2M5 9c2 4 5 6 8 7M11 9c-1 3-4 6-7 7M14 21l4-9 4 9M15.5 18h5"],
  ["weather", "Weather", "M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11 2 3 3 0 0 0 1 6z"],
  ["kubernetes", "Kubernetes", "M12 2l8 5v10l-8 5-8-5V7zM12 8v8M8 10l8 4M16 10l-8 4"],
  ["notebook", "Notebook", "M6 3h12v18H6zM9 7h6M9 11h6M9 15h4"],
  ["diagrams", "Diagrams", "M3 3h6v6H3zM15 15h6v6h-6zM9 6h6v9"],
  ["snippets", "Snippets", "M8 7l-5 5 5 5M16 7l5 5-5 5"],
  ["timer", "Timer", "M12 8v5l3 2M9 2h6M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z"],
  ["secrets", "Secrets", "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4"],
];

export default function (portal) {
  const h = portal.React.createElement;
  const icon = (d) => (props) => h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", ...props }, h("path", { d }));

  for (const [id, title, d] of PANELS) {
    portal.slots.register("chat.panel", {
      id,
      title,
      icon: icon(d),
      component: () => h("div", { className: "p-4 text-sm", "data-many-panels": id }, `${title} panel`),
      useButton: () => ({ title: `${title}: a panel of the many-panels stand-in`, live: id === "timer", hidden: id === "secrets" }),
    });
  }
}
