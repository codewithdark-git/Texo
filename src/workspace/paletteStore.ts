// Whether the palette is open, and what it opens with: "" lists files, ">"
// commands, "@" headings, ":" asks for a line.
import { create } from "zustand";

interface PaletteStore {
  open: boolean;
  text: string;
  setText: (text: string) => void;
  show: (text?: string) => void;
  close: () => void;
}

export const usePalette = create<PaletteStore>((set) => ({
  open: false,
  text: "",
  setText: (text) => set({ text }),
  show: (text = "") => set({ open: true, text }),
  close: () => set({ open: false }),
}));
