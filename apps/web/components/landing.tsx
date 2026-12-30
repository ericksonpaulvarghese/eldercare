import Image from "next/image";
import Link from "next/link";
import EnquiryForm from "@/components/enquiry-form";
import { APP_NAME } from "@/lib/brand";
import { COPY, type Lang } from "@/lib/landing-copy";

/** What signed-out visitors see at "/": what the service is, and a way to ask for a call. */
export default function Landing({ lang, source }: { lang: Lang; source: string }) {
  const t = COPY[lang];
  const otherLang = `/?${new URLSearchParams({ ...(lang === "ml" ? { lang: "en" } : {}), ...(source ? { utm_source: source } : {}) })}`;
  const whatsapp = (process.env.NEXT_PUBLIC_CONTACT_WHATSAPP ?? "").replace(/\D/g, "");
  return (
    <div lang={lang} className={lang === "ml" ? "leading-relaxed" : ""}>
      <header className="mx-auto flex max-w-6xl items-center gap-5 px-5 py-4 text-sm font-medium">
        <Image src="/brand/logo-horizontal.png" alt={APP_NAME} width={129} height={44} priority className="mr-auto h-11 w-auto" />
        <Link href={otherLang} lang={lang === "ml" ? "en" : "ml"} className="text-brand-700 hover:underline">{t.other}</Link>
        <Link href="/login" className="text-brand-700 hover:underline">{t.signIn}</Link>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pt-8 pb-16 lg:grid-cols-[1.2fr_1fr] lg:pt-16 lg:pb-24">
          <div>
            <h1 className={`text-balance font-semibold tracking-tight ${lang === "ml" ? "text-4xl leading-snug lg:text-5xl lg:leading-snug" : "text-4xl leading-tight lg:text-6xl"}`}>{t.title}</h1>
            <p className="mt-5 max-w-xl text-lg text-slate-700">{t.lead}</p>
            <a href="#enquiry" className="btn mt-7 !px-7 !py-3 !text-base">{t.cta}</a>
          </div>
          <figure className="w-full max-w-md justify-self-center">
            <div className="rounded-3xl bg-ink p-6 text-white shadow-lg">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xl font-semibold">{t.example.parent}</span>
                <span className="text-sm text-slate-300">{t.example.when}</span>
              </div>
              <dl className="mt-4 divide-y divide-white/15">
                {t.example.rows.map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between py-2.5">
                    <dt className="text-slate-300">{k}</dt>
                    <dd className="text-lg font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-sm text-slate-300">{t.example.noteLabel}</p>
              <p className="mt-1">{t.example.note}</p>
            </div>
            <figcaption className="mt-3 text-center text-sm text-slate-600">{t.example.label}</figcaption>
          </figure>
        </section>

        <section className="bg-white">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="text-2xl font-semibold lg:text-3xl">{t.howTitle}</h2>
            <ol className="mt-8 grid gap-8 md:grid-cols-3">
              {t.steps.map((s, i) => (
                <li key={s.title}>
                  <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-accent font-semibold text-ink">{i + 1}</span>
                  <h3 className="mt-3 text-lg font-semibold">{s.title}</h3>
                  <p className="mt-1 text-slate-700">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="bg-brand-800 text-white">
          <div className="mx-auto grid max-w-6xl gap-x-10 gap-y-3 px-5 py-12 lg:grid-cols-2">
            <h2 className="text-2xl font-semibold !text-white lg:text-3xl">{t.help.title}</h2>
            <p className="max-w-xl text-lg">{t.help.text}</p>
          </div>
        </section>

        <section id="enquiry" className="mx-auto grid max-w-6xl scroll-mt-4 gap-8 px-5 py-16 lg:grid-cols-2">
          <div>
            <h2 className="text-2xl font-semibold lg:text-3xl">{t.formTitle}</h2>
            <p className="mt-2 text-slate-700">{t.formLead}</p>
            {whatsapp && <a href={`https://wa.me/${whatsapp}`} className="btn-secondary mt-5" target="_blank" rel="noreferrer">{t.whatsapp}</a>}
          </div>
          <div className="card p-6"><EnquiryForm lang={lang} source={source} /></div>
        </section>
      </main>

      <footer className="border-t border-black/10">
        <p className="mx-auto max-w-6xl px-5 py-6 text-sm text-slate-600">{t.emergency}</p>
      </footer>
    </div>
  );
}
