// Which personas a run takes, from run.mjs's second argument. Pure, so test/lab-boxlog.test.mjs can feed it.
//   ""            every persona
//   "AH"          club personas A and H (letters, as before BL-40; BOX-LOG letters work the same way)
//   "club"        every club persona;  "boxlog"  every BOX-LOG persona (BL-40)
//   "boxlog,A"    tokens joined by commas add up
export function selectPersonas(all, arg) {
  const tokens = String(arg || "").split(",").map((t) => t.trim().toUpperCase()).filter(Boolean);
  if (!tokens.length) return all.slice();
  return all.filter((p) => tokens.some((t) => (t === "CLUB" && p.app === "club") || (t === "BOXLOG" && p.app === "boxlog") || (t !== "CLUB" && t !== "BOXLOG" && t.includes(p.key))));
}
