import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import TrendChart from "./trend-chart";

const day = 86400000;
const pts = (vals: number[]) => vals.map((v, i) => ({ t: new Date(Date.now() - (vals.length - i) * 3 * day).toISOString(), v }));

describe("TrendChart", () => {
  it("draws one line per series with legend, band and table", () => {
    const html = renderToStaticMarkup(
      createElement(TrendChart, {
        title: "Blood pressure", unit: "mmHg", days: 30, timeZone: "Asia/Dubai", band: { min: 60, max: 150 },
        series: [
          { name: "Systolic", color: "#257de0", points: pts([132, 141, 128, 160, 138]) },
          { name: "Diastolic", color: "#f47230", points: pts([84, 88, 80, 96, 86]) },
        ],
      }),
    );
    if (process.env.CHART_OUT) require("node:fs").writeFileSync(process.env.CHART_OUT, html);
    expect(html.match(/<polyline/g)).toHaveLength(2);
    expect(html).toContain("Systolic");
    expect(html).toContain("Normal range 60 to 150");
    expect(html).toContain("Show as table");
  });
  it("says so when there is no data", () => {
    const html = renderToStaticMarkup(createElement(TrendChart, { title: "Weight", unit: "kg", days: 30, timeZone: "UTC", series: [{ name: "Weight", color: "#257de0", points: [] }] }));
    expect(html).toContain("No readings in the last 30 days");
  });
});
