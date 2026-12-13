import { describe, expect, it } from "vitest";
import { areaOf, areasFor } from "./nav";

const ALL = ["section:devices", "section:automations", "section:scripts", "section:dashboards", "section:users",
             "section:system", "section:audit", "section:signin_log"];

describe("areas", () => {
  it("lists six areas for an admin, in order", () => {
    expect(areasFor(ALL).map((a) => a.title)).toEqual(
      ["Overview", "Devices", "Dashboards", "Automations", "Access", "System"]);
  });

  it("shows nothing to someone without a console section", () => {
    expect(areasFor([])).toEqual([]);
  });

  it("keeps only the areas and pages a section allows", () => {
    const areas = areasFor(["section:scripts", "section:audit"]);
    expect(areas.map((a) => a.title)).toEqual(["Overview", "Automations", "System"]);
    expect(areas[1]?.items.map((i) => i.title)).toEqual(["Scripts"]);
    expect(areas[2]?.items.map((i) => i.title)).toEqual(["Audit log"]);
  });

  it("puts Scripts and the Test Center under Automations", () => {
    const a = areasFor(ALL).find((x) => x.title === "Automations");
    expect(a?.items.map((i) => i.title)).toEqual(["Automations", "Scripts", "Test Center"]);
  });

  it("finds the area for a path, including editor pages", () => {
    const areas = areasFor(ALL);
    expect(areaOf(areas, "/admin")?.title).toBe("Overview");
    expect(areaOf(areas, "/admin/automations/new")?.title).toBe("Automations");
    expect(areaOf(areas, "/admin/scripts/Stop-LabHosts.ps1")?.title).toBe("Automations");
    expect(areaOf(areas, "/admin/dashboards/home")?.title).toBe("Dashboards");
    expect(areaOf(areas, "/admin/signins")?.title).toBe("System");
    expect(areaOf(areas, "/admin/unknown")).toBeUndefined();
  });
});
