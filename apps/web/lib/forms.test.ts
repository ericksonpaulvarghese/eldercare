import { describe, expect, it } from "vitest";
import { parseClientForm, parseLatLng } from "./forms";

function fd(entries: [string, string][]) {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
}

describe("parseClientForm", () => {
  it("parses a full client", () => {
    const r = parseClientForm(
      fd([
        ["full_name", " Mary Joseph "],
        ["date_of_birth", "1946-03-12"],
        ["address_line", "12 Rose Villa"],
        ["locality", "Panampilly Nagar"],
        ["city", "Kochi"],
        ["pincode", "682036"],
        ["conditions", "Diabetes, Hypertension ,"],
        ["allergies", ""],
        ["latitude", "9.9312"],
        ["longitude", "76.2673"],
        ["preferred_days", "1"],
        ["preferred_days", "4"],
        ["preferred_time", "09:30"],
        ["plan_id", ""],
      ]),
    );
    expect("data" in r && r.data).toMatchObject({
      full_name: "Mary Joseph",
      conditions: ["Diabetes", "Hypertension"],
      allergies: [],
      latitude: 9.9312,
      preferred_days: [1, 4],
      plan_id: null,
      city: "Kochi",
    });
  });
  it("names every missing required field", () => {
    const r = parseClientForm(fd([["full_name", ""]]));
    expect("fieldErrors" in r && r.fieldErrors).toMatchObject({
      full_name: "Full name is required",
      date_of_birth: "Date of birth is required",
      address_line: "House / street is required",
      locality: "Locality is required",
      city: "City is required",
      pincode: "PIN code is required",
    });
  });
  const base: [string, string][] = [["full_name", "A B"], ["date_of_birth", "1950-01-01"], ["address_line", "x"], ["locality", "y"], ["city", "Kochi"], ["pincode", "682001"]];
  it("rejects bad coordinates, half a map pin, a bad PIN and a future birth date", () => {
    expect(parseClientForm(fd([...base, ["latitude", "123"], ["longitude", "76"]]))).toHaveProperty("fieldErrors.latitude");
    expect(parseClientForm(fd([...base, ["latitude", "9.9"]]))).toHaveProperty("fieldErrors.longitude");
    expect(parseClientForm(fd([...base.filter(([k]) => k !== "pincode"), ["pincode", "6820"]]))).toHaveProperty("fieldErrors.pincode", "PIN code must be 6 digits");
    expect(parseClientForm(fd([...base.filter(([k]) => k !== "date_of_birth"), ["date_of_birth", "2999-01-01"]]))).toHaveProperty("fieldErrors.date_of_birth");
  });
  it("accepts a map pin pasted into the latitude box", () => {
    const r = parseClientForm(fd([...base, ["latitude", "9.9312, 76.2673"], ["longitude", ""]]));
    expect("data" in r && r.data).toMatchObject({ latitude: 9.9312, longitude: 76.2673 });
  });
  it("checks phone numbers", () => {
    expect(parseClientForm(fd([...base, ["ambulance_phone", "call me"]]))).toHaveProperty("fieldErrors.ambulance_phone");
    expect(parseClientForm(fd([...base, ["ambulance_phone", "+91 484 1234567"]]))).toHaveProperty("data.ambulance_phone", "+91 484 1234567");
  });
});

describe("parseLatLng", () => {
  it("reads pasted Google Maps coordinates", () => expect(parseLatLng("9.9312, 76.2673")).toEqual({ lat: 9.9312, lng: 76.2673 }));
  it("returns null for text", () => expect(parseLatLng("Kakkanad")).toBeNull());
});

import { pinProblem } from "./forms";
describe("parseLatLng with Google Maps links", () => {
  it("reads the pin from a place link", () =>
    expect(parseLatLng("https://www.google.com/maps/place/Rose+Villa/@9.9300,76.2600,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d9.9312!4d76.2673")).toEqual({ lat: 9.9312, lng: 76.2673 }));
  it("reads q= links", () => expect(parseLatLng("https://maps.google.com/?q=9.9312,76.2673")).toEqual({ lat: 9.9312, lng: 76.2673 }));
  it("reads @ links", () => expect(parseLatLng("https://www.google.com/maps/@9.9312,76.2673,15z")).toEqual({ lat: 9.9312, lng: 76.2673 }));
  it("refuses a link with no location in it", () => expect(parseLatLng("https://maps.app.goo.gl/abc123")).toBeNull());
});
describe("pinProblem", () => {
  it("accepts Kochi", () => expect(pinProblem({ lat: 9.93, lng: 76.26 })).toBeNull());
  it("catches swapped numbers", () => expect(pinProblem({ lat: 76.26, lng: 9.93 })).toMatch(/swapped/));
  it("catches places outside India", () => expect(pinProblem({ lat: 51.5, lng: -0.12 })).toMatch(/outside India/));
  it("explains what to paste", () => expect(pinProblem(null)).toMatch(/long-press/));
});
