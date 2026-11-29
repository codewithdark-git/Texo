// The text field used in dialogs, panels and settings. `inputClass` is for
// the places that need their own <input>, <select> or <textarea>.
import type { InputHTMLAttributes, Ref } from "react";

const look = "rounded-sm border border-border-strong bg-input text-[13px] text-text placeholder:text-muted disabled:opacity-50 aria-invalid:border-danger";

/** One-line fields and selects: 26 px high, as wide as their container. */
export const inputClass = `h-[26px] w-full px-2 ${look}`;
export const textareaClass = `w-full px-2 py-1 leading-[1.4] ${look}`;

export function Input({ className = "", type = "text", ...props }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input type={type} className={`${inputClass} ${className}`} {...props} />;
}
