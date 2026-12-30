/** The controls a screen takes from the design system and never makes itself. */
const TAG_PART = {
  button: "Button or IconButton; ListRow for a row, MenuItem in a menu",
  input: "TextInput, SearchInput, PasswordInput, Checkbox, Radio, Switch or Slider",
  select: "Select",
  textarea: "Textarea",
  dialog: "Dialog",
  menu: "Menu",
};
const ROLE_PART = {
  button: TAG_PART.button,
  dialog: TAG_PART.dialog,
  alertdialog: TAG_PART.dialog,
  menu: "Menu",
  menuitem: "MenuItem",
  menuitemradio: "MenuItem",
  menuitemcheckbox: "MenuItem",
  checkbox: "Checkbox",
  radio: "Radio in a RadioGroup, or SegmentedControl",
  switch: "Switch",
  slider: "Slider",
  textbox: "TextInput or Textarea",
  searchbox: "SearchInput",
  spinbutton: "TextInput with type=\"number\"",
  combobox: "Select",
  listbox: "Select, or Menu",
};
/** Inputs nobody sees, which no part replaces. */
const UNSEEN_INPUTS = new Set(["file", "hidden"]);

/** What a page element is made by hand to be, or null. `texts(name)` gives what an attribute can say. */
export function handMade(tag, texts) {
  const types = texts("type");
  if (tag === "input" && types.length > 0 && types.every((type) => UNSEEN_INPUTS.has(type))) return null;
  if (Object.hasOwn(TAG_PART, tag)) return { found: `<${tag}>`, use: TAG_PART[tag] };
  const role = texts("role").find((value) => Object.hasOwn(ROLE_PART, value));
  if (role) return { found: `<${tag} role="${role}">`, use: ROLE_PART[role] };
  if (texts("aria-modal").includes("true")) return { found: `<${tag} aria-modal>`, use: TAG_PART.dialog };
  if (texts("contentEditable").some((value) => value !== "false")) return { found: `<${tag} contentEditable>`, use: ROLE_PART.textbox };
  return null;
}
