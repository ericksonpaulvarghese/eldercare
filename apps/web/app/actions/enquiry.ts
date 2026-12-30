"use server";

import { parseEnquiry, type EnquiryState } from "@/lib/enquiry";
import { COPY, type Lang } from "@/lib/landing-copy";
import { createClient } from "@/lib/supabase/server";

/** Public enquiry form. Visitors aren't signed in; submit_enquiry() is the only thing they can reach. */
export async function sendEnquiryAction(lang: Lang, source: string, _prev: EnquiryState, fd: FormData): Promise<EnquiryState> {
  // Hidden from people; only bots fill it. Look successful so they don't try another way.
  if (fd.get("website")) return { sent: true };
  const { ok, values, phone, fieldErrors } = parseEnquiry(fd, lang);
  if (!ok) return { fieldErrors, values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_enquiry", {
    p_name: values.name, p_phone: phone, p_place: values.place, p_message: values.message || null, p_source: source || null, p_language: lang,
  });
  if (error) {
    console.error("enquiry not saved:", error.code, error.message);
    return { error: COPY[lang].errors.failed, values };
  }
  return { sent: true };
}
