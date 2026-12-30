"use client";

import { useActionState } from "react";
import SubmitButton from "@/components/submit-button";
import { sendEnquiryAction } from "@/app/actions/enquiry";
import type { EnquiryField, EnquiryState } from "@/lib/enquiry";
import { COPY, type Lang } from "@/lib/landing-copy";

export default function EnquiryForm({ lang, source }: { lang: Lang; source: string }) {
  const t = COPY[lang];
  const [state, action] = useActionState<EnquiryState, FormData>(sendEnquiryAction.bind(null, lang, source), {});

  if (state.sent) {
    return (
      <div role="status" className="rounded-2xl bg-brand-50 p-6">
        <p className="text-xl font-semibold text-brand-800">{t.sentTitle}</p>
        <p className="mt-1 text-brand-800">{t.sentText}</p>
      </div>
    );
  }

  const field = (name: EnquiryField, label: string, hint: string | null, input: React.InputHTMLAttributes<HTMLInputElement> | null) => {
    const error = state.fieldErrors?.[name];
    const shared = {
      id: name, name, defaultValue: state.values?.[name] ?? "", "aria-invalid": Boolean(error),
      "aria-describedby": error ? `${name}-error` : hint ? `${name}-hint` : undefined,
      className: `input !text-base ${error ? "border-red-500 ring-1 ring-red-500" : ""}`,
    };
    return (
      <div>
        <label className="label" htmlFor={name}>{label}</label>
        {input ? <input {...shared} {...input} /> : <textarea {...shared} rows={3} maxLength={1000} />}
        {error ? <p id={`${name}-error`} className="mt-1 text-sm text-red-700">{error}</p>
          : hint && <p id={`${name}-hint`} className="mt-1 text-sm text-slate-600">{hint}</p>}
      </div>
    );
  };

  return (
    <form action={action} noValidate className="space-y-4">
      {field("name", t.fields.name, null, { autoComplete: "name", required: true, maxLength: 120 })}
      {field("phone", t.fields.phone, t.fields.phoneHint, { type: "tel", autoComplete: "tel", required: true, maxLength: 25 })}
      {field("place", t.fields.place, t.fields.placeHint, { required: true, maxLength: 120 })}
      {field("message", t.fields.message, t.fields.messageHint, null)}
      <div className="hidden" aria-hidden="true">
        <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {state.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{state.error}</p>}
      <SubmitButton className="btn w-full !py-3 !text-base" pendingText={t.sending}>{t.send}</SubmitButton>
      <p className="text-sm text-slate-600">{t.privacy}</p>
    </form>
  );
}
