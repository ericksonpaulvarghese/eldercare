import { toE164 } from "@eldercare/shared";
import { COPY, type Lang } from "@/lib/landing-copy";

export const ENQUIRY_STATUSES = ["new", "contacted", "customer", "closed"] as const;
export type EnquiryField = "name" | "phone" | "place" | "message";

export interface EnquiryState {
  sent?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<EnquiryField, string>>;
  values?: Record<EnquiryField, string>;
}

export function parseEnquiry(fd: FormData, lang: Lang) {
  const get = (k: string) => String(fd.get(k) ?? "").trim();
  const values = { name: get("name"), phone: get("phone"), place: get("place"), message: get("message") };
  const e = COPY[lang].errors;
  const phone = toE164(values.phone);
  const fieldErrors: Partial<Record<EnquiryField, string>> = {};
  if (values.name.length < 2 || values.name.length > 120) fieldErrors.name = e.name;
  if (!phone) fieldErrors.phone = e.phone;
  if (values.place.length < 2 || values.place.length > 120) fieldErrors.place = e.place;
  if (values.message.length > 1000) fieldErrors.message = e.message;
  return { values, phone, fieldErrors, ok: !Object.keys(fieldErrors).length };
}
