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
  it("requires a name", () => {
    const r = parseClientForm(fd([["full_name", ""]]));
    expect("error" in r && r.error).toMatch(/Name is required/);
  });
  it("rejects bad coordinates", () => {
    const r = parseClientForm(fd([["full_name", "A B"], ["latitude", "123"]]));
    expect("error" in r).toBe(true);
  });
});

describe("parseLatLng", () => {
  it("reads pasted Google Maps coordinates", () => expect(parseLatLng("9.9312, 76.2673")).toEqual({ lat: 9.9312, lng: 76.2673 }));
  it("returns null for text", () => expect(parseLatLng("Kakkanad")).toBeNull());
});
