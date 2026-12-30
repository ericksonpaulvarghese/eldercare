/** Words on the public page, in Malayalam (default) and English. No prices: the owner asked for none. */
export type Lang = "ml" | "en";

export const pickLang = (v: string | undefined): Lang => (v === "en" ? "en" : "ml");

interface Copy {
  signIn: string;
  other: string;
  title: string;
  lead: string;
  cta: string;
  example: { label: string; parent: string; when: string; rows: [string, string][]; noteLabel: string; note: string };
  howTitle: string;
  steps: { title: string; text: string }[];
  help: { title: string; text: string };
  formTitle: string;
  formLead: string;
  whatsapp: string;
  fields: { name: string; phone: string; phoneHint: string; place: string; placeHint: string; message: string; messageHint: string };
  send: string;
  sending: string;
  privacy: string;
  sentTitle: string;
  sentText: string;
  errors: { name: string; phone: string; place: string; message: string; failed: string };
  emergency: string;
}

export const COPY: Record<Lang, Copy> = {
  ml: {
    signIn: "Sign in",
    other: "English",
    title: "അച്ഛനെയും അമ്മയെയും കാണാൻ വീട്ടിലേക്ക് ഒരു നഴ്സ്",
    lead: "നിങ്ങൾ ദൂരെയാണെങ്കിലും, കേരളത്തിലെ വീട്ടിൽ അവരെ സ്ഥിരമായി ഒരു നഴ്സ് വന്നു കാണും. ഓരോ തവണയും BP-യും sugar-ഉം മരുന്നും എങ്ങനെയുണ്ടെന്ന് നിങ്ങൾക്ക് ഫോണിൽ കാണാം.",
    cta: "എന്നെ വിളിക്കൂ",
    example: {
      label: "നിങ്ങൾ കാണുന്നത് ഇങ്ങനെ (ഉദാഹരണം)",
      parent: "അമ്മ",
      when: "ഇന്ന് രാവിലെ 10:05",
      rows: [["BP", "128/82"], ["Sugar", "112 mg/dL"], ["മരുന്ന്", "കഴിച്ചു"]],
      noteLabel: "നഴ്സിന്റെ കുറിപ്പ്",
      note: "ഇന്ന് നല്ല ഉഷാറാണ്. രാവിലെ മുറ്റത്ത് കുറച്ചു നടന്നു.",
    },
    howTitle: "എങ്ങനെയാണ് തുടങ്ങുന്നത്",
    steps: [
      { title: "നമ്മൾ സംസാരിക്കും", text: "അച്ഛനും അമ്മയ്ക്കും എന്താണ് വേണ്ടതെന്ന് ചോദിച്ചറിയും." },
      { title: "ഒരു നഴ്സിനെ ഏൽപ്പിക്കും", text: "ആഴ്ചയിൽ എത്ര തവണ വരണം, blood test എപ്പോഴൊക്കെ വേണം എന്ന് നമുക്ക് ഒരുമിച്ച് തീരുമാനിക്കാം." },
      { title: "വിവരം നിങ്ങളുടെ കൈയിലെത്തും", text: "ഓരോ സന്ദർശനത്തിന്റെയും വിവരങ്ങളും blood report-ഉം login ചെയ്ത് കാണാം. സംശയമുണ്ടെങ്കിൽ നഴ്സിന് message അയക്കാം." },
    ],
    help: {
      title: "ഡോക്ടറോ ആംബുലൻസോ വേണ്ടിവന്നാൽ",
      text: "അതിനുള്ള ഏർപ്പാടുകൾ നഴ്സ് ചെയ്യും. ആരെ വിളിക്കണം, എങ്ങനെ കൊണ്ടുപോകണം എന്ന് അച്ഛനും അമ്മയും ഒറ്റയ്ക്ക് അന്വേഷിച്ചു നടക്കേണ്ട.",
    },
    formTitle: "നമ്പർ തരൂ, ഞങ്ങൾ വിളിക്കാം",
    formLead: "കൂടുതൽ അറിയാനാണെങ്കിലും ചോദിക്കാം.",
    whatsapp: "WhatsApp-ൽ ചോദിക്കാം",
    fields: {
      name: "നിങ്ങളുടെ പേര്",
      phone: "ഫോൺ നമ്പർ",
      phoneHint: "വിദേശത്താണെങ്കിൽ country code ചേർക്കുക, ഉദാ: +971 50 123 4567",
      place: "മാതാപിതാക്കളുടെ സ്ഥലം",
      placeHint: "ഉദാ: തൃശ്ശൂർ",
      message: "എന്തെങ്കിലും പറയാനുണ്ടോ? (നിർബന്ധമില്ല)",
      messageHint: "അസുഖവിവരങ്ങൾ ഇവിടെ എഴുതേണ്ട, വിളിക്കുമ്പോൾ പറയാം.",
    },
    send: "അയക്കുക",
    sending: "അയക്കുന്നു...",
    privacy: "ഈ വിവരങ്ങൾ നിങ്ങളെ തിരിച്ചു വിളിക്കാൻ മാത്രം ഉപയോഗിക്കും.",
    sentTitle: "കിട്ടി, നന്ദി",
    sentText: "നിങ്ങൾ തന്ന നമ്പറിൽ ഞങ്ങൾ വിളിക്കാം.",
    errors: {
      name: "പേര് എഴുതുക.",
      phone: "ശരിയായ ഫോൺ നമ്പർ എഴുതുക. വിദേശ നമ്പറാണെങ്കിൽ + ചേർത്ത് country code-ഉം വേണം.",
      place: "മാതാപിതാക്കളുടെ സ്ഥലം എഴുതുക.",
      message: "1000 അക്ഷരത്തിൽ കുറച്ച് എഴുതുക.",
      failed: "ഇപ്പോൾ അയക്കാൻ പറ്റിയില്ല. കുറച്ചു കഴിഞ്ഞ് വീണ്ടും ശ്രമിക്കുക.",
    },
    emergency: "ഇത് അടിയന്തര സേവനമല്ല. അടിയന്തര ഘട്ടത്തിൽ 108-ൽ വിളിക്കുക.",
  },
  en: {
    signIn: "Sign in",
    other: "മലയാളം",
    title: "A nurse who visits your parents at home",
    lead: "Even when you live far away, a nurse sees your parents regularly at their home in Kerala. After each visit you can check their BP, sugar and medicines on your phone.",
    cta: "Ask us to call you",
    example: {
      label: "What you see (example)",
      parent: "Amma",
      when: "Today, 10:05 am",
      rows: [["BP", "128/82"], ["Sugar", "112 mg/dL"], ["Medicines", "Taken"]],
      noteLabel: "Nurse's note",
      note: "In good spirits today. She took a short walk in the yard this morning.",
    },
    howTitle: "How it starts",
    steps: [
      { title: "We talk", text: "You tell us what your parents need." },
      { title: "We assign a nurse", text: "Together we decide how many visits a week, and how often blood tests are needed." },
      { title: "You stay informed", text: "Sign in to see every visit and blood report. If something worries you, message the nurse." },
    ],
    help: {
      title: "If they need a doctor or an ambulance",
      text: "The nurse coordinates it. Your parents don't have to work out on their own whom to call or how to get there.",
    },
    formTitle: "Leave your number and we'll call",
    formLead: "You can also ask just to find out more.",
    whatsapp: "Ask on WhatsApp",
    fields: {
      name: "Your name",
      phone: "Phone number",
      phoneHint: "Include the country code if you live abroad, e.g. +971 50 123 4567",
      place: "Where your parents live",
      placeHint: "e.g. Thrissur",
      message: "Anything you'd like to tell us? (optional)",
      messageHint: "Please don't write medical details here. You can tell us on the call.",
    },
    send: "Send",
    sending: "Sending...",
    privacy: "We use these details only to call you back.",
    sentTitle: "Got it, thank you",
    sentText: "We'll call you on the number you gave.",
    errors: {
      name: "Enter your name.",
      phone: "Enter a valid phone number. For a number outside India, start with + and the country code.",
      place: "Enter where your parents live.",
      message: "Please keep it under 1000 characters.",
      failed: "We couldn't send this just now. Please try again in a little while.",
    },
    emergency: "This is not an emergency service. In an emergency in Kerala, call 108.",
  },
};
