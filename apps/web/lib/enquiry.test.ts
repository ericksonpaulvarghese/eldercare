import { describe, expect, it } from "vitest";
import { parseEnquiry } from "./enquiry";

const form = (v: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  return fd;
};

describe("parseEnquiry", () => {
  it("accepts an Indian number without a country code and a foreign one with it", () => {
    expect(parseEnquiry(form({ name: "Rahul", phone: "98470 12345", place: "Thrissur" }), "ml")).toMatchObject({ ok: true, phone: "+919847012345" });
    expect(parseEnquiry(form({ name: "Rahul", phone: "+971 50 123 4567", place: "Kollam" }), "en")).toMatchObject({ ok: true, phone: "+971501234567" });
  });
  it("names each missing field in the visitor's language and keeps what was typed", () => {
    const r = parseEnquiry(form({ name: "", phone: "12", place: "Kochi" }), "en");
    expect(r.ok).toBe(false);
    expect(Object.keys(r.fieldErrors)).toEqual(["name", "phone"]);
    expect(r.fieldErrors.name).toBe("Enter your name.");
    expect(r.values.place).toBe("Kochi");
  });
});
