import { describe, expect, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import {
  checkDeleteRow,
  describeSource,
  displayPath,
  validateDatasetId,
  validateField,
  validateTag,
} from "./parse";
import { flagOffTag, readStub } from "./test-fixtures";

describe("validateDatasetId", () => {
  test("accepts digits", () => {
    expect(() => validateDatasetId("042")).not.toThrow();
  });

  test.each(["", "abc", "42a", "-1", "4 2"])("rejects %p", (id) => {
    expect(() => validateDatasetId(id)).toThrow(
      `Dataset IDs are numeric: ${id}`,
    );
  });
});

describe("validateTag", () => {
  test("accepts 127 bytes", () => {
    expect(() => validateTag("a".repeat(127))).not.toThrow();
  });

  test("rejects an empty tag", () => {
    expect(() => validateTag("")).toThrow("--tag must be 1-127 bytes");
  });

  test("counts UTF-8 bytes, not characters", () => {
    // 43 characters of 3 bytes each: 129 bytes.
    const tag = "日".repeat(43);
    expect(tag.length).toBeLessThan(127);
    expect(() => validateTag(tag)).toThrow("--tag must be 1-127 bytes");
  });
});

describe("validateField", () => {
  test("rejects an empty field", () => {
    expect(() => validateField("")).toThrow("--field is required");
  });

  test("accepts a field", () => {
    expect(() => validateField("attrs")).not.toThrow();
  });
});

describe("displayPath", () => {
  test("shows the whole field for an empty path", () => {
    expect(displayPath("")).toBe("(whole field)");
  });

  test("shows a path as is", () => {
    expect(displayPath('"service.name"')).toBe('"service.name"');
  });
});

describe("describeSource", () => {
  const base = { tag: "t", field: "f", path: "" };

  test("own", () => {
    expect(describeSource({ ...base, inherited: false })).toBe("own");
  });

  test("inherited with and without a label", () => {
    expect(
      describeSource({
        ...base,
        inherited: true,
        origin: { id: "41", label: "Logs/raw" },
      }),
    ).toBe("inherited from Logs/raw (41)");
    expect(
      describeSource({ ...base, inherited: true, origin: { id: "40" } }),
    ).toBe("inherited from 40");
  });

  test("unknown while the write API is off", () => {
    expect(describeSource(base)).toBe("unknown");
  });
});

describe("checkDeleteRow", () => {
  const own = {
    datasetId: "42",
    tag: "service.name",
    field: "attrs",
    path: "svc",
  };

  test("allows a mapping that matches the flags", () => {
    expect(
      checkDeleteRow({ read: readStub(), mappingId: "AXsiown", ...own }),
    ).toBeUndefined();
  });

  test("refuses while ids are missing", () => {
    expect(
      checkDeleteRow({
        read: readStub([flagOffTag]),
        mappingId: "AXsiown",
        ...own,
      }),
    ).toBe(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("refuses an unknown id", () => {
    expect(
      checkDeleteRow({ read: readStub(), mappingId: "AXsigone", ...own }),
    ).toBe(
      "Dataset 42 has no mapping with id AXsigone. It may be gone already. Run list again.",
    );
  });

  test("refuses an id that names another tag, field or path", () => {
    expect(
      checkDeleteRow({
        read: readStub(),
        mappingId: "AXsiown",
        ...own,
        path: "",
      }),
    ).toBe(
      "Mapping AXsiown names tag service.name on field attrs, path svc, not tag service.name on field attrs, path (whole field). Nothing was deleted.",
    );
    expect(
      checkDeleteRow({
        read: readStub(),
        mappingId: "AXsiown",
        ...own,
        tag: "host.name",
      }),
    ).toContain("not tag host.name on field attrs");
    expect(
      checkDeleteRow({
        read: readStub(),
        mappingId: "AXsiown",
        ...own,
        field: "body",
      }),
    ).toContain("not tag service.name on field body");
  });

  test("refuses an inherited mapping, naming its origin", () => {
    expect(
      checkDeleteRow({
        read: readStub(),
        datasetId: "42",
        mappingId: "AXsiinherited",
        tag: "k8s.namespace",
        field: "namespace",
        path: "",
      }),
    ).toBe(
      "Inherited from dataset Logs/raw (41). Only that dataset can remove it, and removing it there changes every dataset that inherits it.",
    );
    expect(
      checkDeleteRow({
        read: readStub(),
        datasetId: "42",
        mappingId: "AXsihidden",
        tag: "k8s.pod",
        field: "pod",
        path: "",
      }),
    ).toStartWith("Inherited from dataset 40. ");
  });

  test("refuses a mapping a discovery rule manages", () => {
    expect(
      checkDeleteRow({
        read: readStub(),
        datasetId: "42",
        mappingId: "AXsirule",
        tag: "cloud.region",
        field: "region",
        path: "",
      }),
    ).toBe(
      'Discovery rule "aws-region" manages this mapping, so the API refuses to remove it.',
    );
  });

  test("reports a mismatch before inheritance", () => {
    expect(
      checkDeleteRow({ read: readStub(), mappingId: "AXsiinherited", ...own }),
    ).toContain("Nothing was deleted.");
  });
});
