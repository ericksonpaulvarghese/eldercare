/**
 * Normalise a phone number to E.164 ("+919847012345"). A bare 10-digit number is taken as
 * Indian (+91). Returns null when it can't be a valid number. (US-01: Indian and international.)
 */
export function toE164(input: string, defaultCountry = "91"): string | null {
  const trimmed = input.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+")) {
    // already has a country code
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.length === 10) {
    digits = defaultCountry + digits;
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = defaultCountry + digits.slice(1);
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.replace(/\D/g, "") === b.replace(/\D/g, "");
}
