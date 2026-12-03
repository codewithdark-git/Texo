// The title bar's menus. Alt alone (or F10) puts the keyboard on the first
// one and Alt with a letter opens one; Left and Right go to the menus beside
// it, Up and Down through its lines, and Esc goes back to where you were.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { dropdownPlace, menuKeyTarget } from "../components/Menu";
import { Codicon } from "../components/icons";
import { modalOpen } from "../ai/composer/composerLogic";
import { allCommands, canRun, formatKeys, runCommand, type Command } from "../commands/registry";
import { CHECKED, MENUS, type MenuDef } from "./commands";

export interface MenuLine {
  id: string;
  title: string;
  keys: string;
  enabled: boolean;
  /** Undefined for a command that isn't on or off. */
  checked?: boolean;
}

/** A menu's lines as they are right now. */
export function menuLines(menu: MenuDef, commands: readonly Command[] = allCommands()): (MenuLine | "divider")[] {
  return menu.entries.flatMap((entry): (MenuLine | "divider")[] => {
    if (entry === "divider") return ["divider"];
    const { id, keys, title } = typeof entry === "string" ? { id: entry, keys: undefined, title: undefined } : entry;
    const command = commands.find((c) => c.id === id);
    if (!command) return [];
    return [{ id, title: title ?? command.title, keys: keys ?? formatKeys(command.keys), enabled: canRun(command), checked: CHECKED[id]?.() }];
  });
}

/** The menu `key` goes to from the one at `at`: Left and Right, around the ends. */
export function menuBeside(key: string, at: number, count = MENUS.length): number | null {
  if (key === "ArrowRight") return (at + 1) % count;
  if (key === "ArrowLeft") return (at - 1 + count) % count;
  return null;
}

/** The menu Alt with this key opens, or -1. */
export function menuForLetter(e: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "shiftKey" | "metaKey" | "key">): number {
  if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return -1;
  return MENUS.findIndex((m) => m.letter === e.key.toLowerCase());
}

const LINES = '[role^="menuitem"]:not([aria-disabled="true"])';

interface MenuListProps {
  menu: MenuDef;
  style?: CSSProperties;
  onPick: (id: string) => void;
}

export function MenuList({ menu, style, onPick }: MenuListProps) {
  return (
    <div
      role="menu"
      aria-label={menu.title}
      data-menubar-list=""
      data-side="bottom"
      data-align="start"
      style={style}
      className="texo-menu fixed z-50 overflow-y-auto rounded-[4px] border border-border-strong bg-surface p-1 shadow-[var(--shadow-pop)]"
    >
      {menuLines(menu).map((line, i) =>
        line === "divider" ? (
          <div key={`d${i}`} role="separator" className="my-1 h-px bg-border" />
        ) : (
          <button
            key={`${line.id}${i}`}
            type="button"
            role={line.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={line.checked}
            aria-disabled={!line.enabled || undefined}
            tabIndex={-1}
            onClick={() => line.enabled && onPick(line.id)}
            onPointerMove={(e) => line.enabled && e.currentTarget.focus()}
            className={`flex h-[22px] w-full items-center gap-1 rounded-[3px] pr-2 pl-1 text-left text-[13px] outline-none ${
              line.enabled ? "text-text focus:bg-selected focus:text-selected-ink" : "text-muted opacity-60"
            }`}
          >
            <span className="w-4 shrink-0">{line.checked && <Codicon name="check" size={14} />}</span>
            <span className="flex-1 whitespace-nowrap">{line.title}</span>
            {line.keys && <span className="shrink-0 pl-6 text-xs opacity-80">{line.keys}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function MenuBar() {
  const [open, setOpen] = useState<number | null>(null);
  /** The button Tab lands on. */
  const [at, setAt] = useState(0);
  const [letters, setLetters] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  /** What had the keyboard before the menus took it. */
  const before = useRef<HTMLElement | null>(null);
  /** Whether the menu was opened from the keyboard, so its first line takes focus. */
  const byKey = useRef(false);

  const buttons = () => [...(bar.current?.querySelectorAll<HTMLElement>("button") ?? [])];
  const remember = () => {
    const el = document.activeElement as HTMLElement | null;
    if (!bar.current?.contains(el) && !list.current?.contains(el)) before.current = el;
  };
  const show = (i: number, keyboard: boolean) => {
    remember();
    byKey.current = keyboard;
    setAt(i);
    setOpen(i);
  };
  /** Closes the menu and gives the keyboard back. */
  const leave = () => {
    setOpen(null);
    setLetters(false);
    const el = before.current;
    before.current = null;
    if (el?.isConnected && el !== document.body) el.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  };
  const pick = (id: string) => {
    leave();
    runCommand(id);
  };

  useLayoutEffect(() => {
    if (open === null) return;
    const button = buttons()[open];
    const menu = list.current?.firstElementChild as HTMLElement | null;
    if (!button || !menu) return;
    const view = { width: window.innerWidth, height: window.innerHeight };
    const place = dropdownPlace(button.getBoundingClientRect(), view, "left", 0);
    // The menu stays whole at the right edge and scrolls in a low window.
    const left = Math.max(4, Math.min(Number(place.style.left), view.width - menu.offsetWidth - 4));
    setStyle({ ...place.style, left, maxHeight: view.height - Number(place.style.top) - 4 });
  }, [open]);

  // Focus needs the menu visible, so it waits for its place.
  useEffect(() => {
    if (open === null || style.visibility === "hidden") return;
    const lines = list.current?.querySelectorAll<HTMLElement>(LINES);
    if (byKey.current) lines?.[0]?.focus();
    else buttons()[open]?.focus();
  }, [open, style]);

  useEffect(() => {
    // Alt counts only when nothing else is pressed with it.
    let alone = false;
    const onDown = (e: KeyboardEvent) => {
      alone = e.key === "Alt" && !e.repeat && !e.ctrlKey && !e.shiftKey;
      if (modalOpen()) return;
      const i = menuForLetter(e);
      const f10 = e.key === "F10" && !e.shiftKey && !e.ctrlKey && !e.altKey;
      if (i < 0 && !f10) return;
      e.preventDefault();
      e.stopPropagation();
      if (f10) toBar();
      else show(i, true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || !alone) return;
      alone = false;
      if (modalOpen()) return;
      // Otherwise the window's own system menu takes the next key.
      e.preventDefault();
      toBar();
    };
    const toBar = () => {
      if (bar.current?.contains(document.activeElement) || list.current?.contains(document.activeElement)) return leave();
      remember();
      setLetters(true);
      setAt(0);
      buttons()[0]?.focus();
    };
    const off = () => {
      alone = false;
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("pointerdown", off, true);
    window.addEventListener("wheel", off, { capture: true, passive: true });
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("pointerdown", off, true);
      window.removeEventListener("wheel", off, true);
      window.removeEventListener("blur", off);
    };
    // Everything used here reads refs or sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (open === null) return;
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (bar.current?.contains(t) || list.current?.contains(t)) return;
      setOpen(null);
      before.current = null;
    };
    const close = () => setOpen(null);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  const onBarKey = (e: ReactKeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const beside = menuBeside(e.key, at);
    if (beside !== null) {
      e.preventDefault();
      setAt(beside);
      if (open !== null) show(beside, true);
      else buttons()[beside]?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (open === at) list.current?.querySelector<HTMLElement>(LINES)?.focus();
      else show(at, true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      leave();
    } else if (letters) {
      const i = MENUS.findIndex((m) => m.letter === e.key.toLowerCase());
      if (i < 0) return;
      e.preventDefault();
      show(i, true);
    }
  };

  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    // Plain keys belong to the menu, not to what is behind it.
    e.stopPropagation();
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      leave();
      return;
    }
    const beside = menuBeside(e.key, at);
    if (beside !== null) {
      e.preventDefault();
      show(beside, true);
      return;
    }
    const lines = [...e.currentTarget.querySelectorAll<HTMLElement>(LINES)];
    const next = menuKeyTarget(e.key, lines.indexOf(document.activeElement as HTMLElement), lines.length);
    if (next === null) return;
    e.preventDefault();
    lines[next]?.focus();
  };

  return (
    <div
      ref={bar}
      role="menubar"
      aria-label="Main menu"
      onKeyDown={onBarKey}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setLetters(false)}
      className="flex shrink-0 items-center"
    >
      {MENUS.map((m, i) => (
        <button
          key={m.title}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open === i}
          aria-keyshortcuts={`Alt+${m.letter.toUpperCase()}`}
          tabIndex={i === at ? 0 : -1}
          // Keeps the keyboard where it was until the menu takes it, so it can go back there.
          onMouseDown={(e) => e.preventDefault()}
          onFocus={() => setAt(i)}
          onClick={(e) => (open === i ? leave() : show(i, e.detail === 0))}
          onPointerEnter={() => open !== null && open !== i && show(i, false)}
          className={`rounded-[4px] px-2 py-[3px] text-[13px] hover:bg-surface-2 ${open === i ? "bg-surface-2 text-strong" : "text-text"}`}
        >
          {letters ? (
            <>
              <u>{m.title[0]}</u>
              {m.title.slice(1)}
            </>
          ) : (
            m.title
          )}
        </button>
      ))}
      {open !== null &&
        createPortal(
          <div ref={list} onKeyDown={onListKey}>
            <MenuList key={open} menu={MENUS[open]} style={style} onPick={pick} />
          </div>,
          document.body,
        )}
    </div>
  );
}
