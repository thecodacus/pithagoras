/**
 * A stand-in for an extension whose panel's icon fails as it is drawn, for the
 * chat's panel drawer (core/web/src/components/PanelDrawer.tsx):
 *
 *   "Cracked"  its icon throws; its panel draws as any other
 *
 * Plain JavaScript with the portal's React, as the Notes example is: nothing
 * to build.
 */
export default function (portal) {
  const h = portal.React.createElement;
  portal.slots.register("chat.panel", {
    id: "cracked",
    title: "Cracked",
    icon: () => {
      throw new Error("The Cracked panel's icon is cracked");
    },
    component: () => h("div", { className: "p-4 text-sm", "data-cracked": "" }, "Cracked panel"),
  });
}
