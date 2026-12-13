import { useEffect, useState } from "react";
import { FilePlus2, Heart, Info, Keyboard, Monitor, Moon, Settings2, Sun } from "./icons";
import { getThemePref, onThemeChange, setThemePref, type ThemePref } from "../lib/theme";
import { useUi } from "../ui";
import { Menu, type MenuItem } from "./Menu";

const THEMES: [ThemePref, string, typeof Sun][] = [
  ["system", "Match system", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
];

/** The gear menu: New project, theme, Settings, keyboard shortcuts, About, and Support. */
export function AppMenu({ align = "right" }: { align?: "left" | "right" }) {
  const [pref, setPref] = useState(getThemePref);
  const openDialog = useUi((s) => s.openDialog);
  const openNewProject = useUi((s) => s.openNewProject);
  useEffect(() => onThemeChange(() => setPref(getThemePref())), []);

  const items: (MenuItem | "divider")[] = [
    { label: "New project…", icon: <FilePlus2 size={16} />, onSelect: () => openNewProject() },
    "divider",
    ...THEMES.map(([value, label, Icon]) => ({
      label,
      icon: <Icon size={16} />,
      hint: pref === value ? "In use" : undefined,
      onSelect: () => setThemePref(value),
    })),
    "divider",
    {
      label: "Settings…",
      icon: <Settings2 size={16} />,
      hint: "Ctrl+,",
      onSelect: () => openDialog("settings"),
    },
    {
      label: "Keyboard shortcuts",
      icon: <Keyboard size={16} />,
      hint: "Ctrl+Shift+/",
      onSelect: () => openDialog("shortcuts"),
    },
    { label: "About Texo", icon: <Info size={16} />, onSelect: () => openDialog("about") },
    "divider",
    { label: "Support Texo", icon: <Heart size={16} />, onSelect: () => openDialog("support") },
  ];

  return (
    <Menu
      align={align}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          aria-label="Settings and help"
          title="Settings and help"
          onClick={toggle}
          className={`grid size-[30px] place-items-center rounded-md hover:bg-top-hover hover:text-top-ink ${open ? "bg-top-hover text-top-ink" : "text-top-dim"}`}
        >
          <Settings2 size={16} />
        </button>
      )}
      items={items}
    />
  );
}
