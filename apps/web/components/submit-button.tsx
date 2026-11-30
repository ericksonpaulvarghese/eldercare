"use client";
import { useFormStatus } from "react-dom";

/**
 * A form's submit button that shows it is working and can't be pressed twice.
 * Saving goes to the server and can take a moment; without this, people press again and create duplicates.
 */
export default function SubmitButton({ children, pendingText = "Please wait...", disabled, className, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button {...rest} type="submit" className={`${className ?? ""} ${pending ? "cursor-wait opacity-70" : ""}`.trim()}
      disabled={pending || disabled} aria-busy={pending}>
      {pending ? pendingText : children}
    </button>
  );
}
