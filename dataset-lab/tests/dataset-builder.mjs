import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = fileURLToPath(new URL("../lib/", import.meta.url));
test("cross-source editions and their checkout receipts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "arctic-edition-"));
  try {
    for (const name of [
      "builder-schema",
      "builder-brief",
      "museum-join",
      "cohort-rules",
      "builder-csv",
      "builder-comparisons",
      "dataset-builder",
      "build-order",
    ]) {
      const code = await readFile(join(root, name + ".ts"), "utf8");
      const js = ts.transpileModule(code, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      }).outputText;
      await writeFile(join(dir, name + ".js"), js);
    }
    for (const name of ["recipe-inputs-v1", "stimuli-v1", "sources", "museum-sample"])
      await copyFile(join(root, name + ".json"), join(dir, name + ".json"));
    const require = createRequire(join(dir, "check.cjs"));
    const { defaults } = require("./builder-schema"),
      { buildEdition, serialize } = require("./dataset-builder"),
      { referencesFor } = require("./builder-comparisons");
    const { productId, verifyPaid, testLink } = require("./build-order");
    const { exampleSha } = require("./build-order");
    const { digest } = require("./dataset-builder");
    const sold = await readFile(join(root, "example-county-edition.json"), "utf8");
    const example = JSON.parse(sold);
    assert.equal(await digest(JSON.stringify(example) + "\n"), exampleSha);
    assert.equal(example.records.length, 9);
    assert.equal(example.sources.length, 3);
    const { museumRecipe, museumRows, joinedMuseumCsv } = require("./museum-join");
    const { readTable } = require("./builder-csv");
    const { restoreDraft } = require("./builder-schema");
    const unfinished = defaults("custom");
    unfinished.external = [
      { csv: "code,stock\nA,7", url: "https://", key: "code", field: "stock" },
      { csv: "", url: "", key: "", field: "" },
    ];
    assert.deepEqual(restoreDraft(unfinished), unfinished);
    assert.throws(() => buildEdition(restoreDraft(unfinished)));
    assert.deepEqual(restoreDraft(defaults("custom")), defaults("custom"));
    const museumEdition = buildEdition(museumRecipe());
    assert.equal(museumEdition.matchedCount, 5);
    assert.deepEqual(museumEdition.included.map((r) => [r.base.left_value, r.base.right_value]),
      museumRows.map((r) => [r.title, r.artist]));
    assert.deepEqual(readTable(joinedMuseumCsv()).rows[3],
      ["364", "Parc de la Villette project, Paris, France", "6953", "Zaha Hadid"]);
    const questions = new Set();
    for (const measure of ["CASTHMA", "DIABETES", "COPD"]) {
      const recipe = defaults("county");
      recipe.options.measure = measure;
      const edition = buildEdition(recipe);
      assert.equal(edition.matchedCount, 984);
      for (const row of edition.rows) for (const text of row.prompts) questions.add(text);
    }
    assert.equal(questions.size, 12048);
    const county = defaults("county");
    const original = buildEdition(county),
      row = original.included[0],
      ref = referencesFor("county", row, original.rows, "prevalence_percent")[0];
    const { recipeForBrief } = require("./builder-brief"),
      { matchesCondition } = require("./cohort-rules");
    const thresholds = (field) =>
      new Map(
        [...new Set(original.included.map((row) => row.base[field]))].map((value) => {
          const condition = { field, operator: "gte", value: String(value) };
          const bits = original.included.reduce(
            (mask, row, i) => (matchesCondition(row, condition) ? mask | (1n << BigInt(i)) : mask),
            0n,
          );
          return [value, bits];
        }),
      );
    const air = thresholds("median_daily_aqi"),
      prevalence = thresholds("prevalence_percent"),
      editions = new Set();
    for (const a of air.values())
      for (const p of prevalence.values()) if ((a & p) !== 0n) editions.add(a & p);
    assert.equal(editions.size, 2500);
    const filters = {
      logic: "all",
      conditions: [
        { field: "median_daily_aqi", operator: "gte", value: "40" },
        { field: "prevalence_percent", operator: "gte", value: "10" },
      ],
    };
    const split = buildEdition({ ...county, criteria: filters });
    assert(split.included.length > 0 && split.included.length < 984);
    assert(
      split.included.every((r) => r.base.median_daily_aqi >= 40 && r.base.prevalence_percent >= 10),
    );
    assert.deepEqual(JSON.parse((await serialize(split)).body).row_conditions, filters);
    assert(
      buildEdition({ ...county, criteria: { ...filters, logic: "any" } }).included.length >
        split.included.length,
    );
    assert.equal(
      buildEdition(recipeForBrief("MRI scans acquired in February 2020")).rows.length,
      0,
    );
    assert.equal(recipeForBrief("Get brain tumor MRI segmentation").pair, "custom");
    assert.equal(recipeForBrief("Train arrivals in 2025-12-03").options.period, "2025-12-03");
    console.log(
      editions.size + " distinct, nonempty county row sets using just two cross-source conditions.",
    );
    const baseline = await serialize(original);
    county.answers[row.id] = {
      review: "flagged",
      comparison: { reference: ref.id, field: "prevalence_percent", operation: "difference" },
    };
    const revised = await serialize(buildEdition(county)),
      record = JSON.parse(revised.body).records[0];
    assert.notEqual(revised.sha, baseline.sha);
    assert.equal(record.comparison.reference_id, ref.id);
    assert.equal(
      record.comparison.result,
      Number((row.base.prevalence_percent - ref.base.prevalence_percent).toFixed(7)),
    );
    assert.equal((await serialize(buildEdition(county))).sha, revised.sha);
    county.answers[row.id] = { include: false };
    assert.equal(buildEdition(county).included.length, 983);
    county.options.geography = "on";
    county.options.state = "Alabama";
    county.options.measure = "DIABETES";
    county.options.coverage = "330";
    const triple = buildEdition(county);
    assert.equal(triple.sources.length, 3);
    assert.equal(triple.included.length, 9);
    assert(triple.included.every((r) => typeof r.base.land_area_km2 === "number"));
    county.options.period = "2022-06";
    assert.equal(buildEdition(county).rows.length, 0);
    const rail = defaults("rail");
    assert.equal(buildEdition(rail).matchedCount, 30);
    rail.options.period = "2026-01";
    rail.options.missing = "keep";
    const january = buildEdition(rail);
    assert.equal(january.included.length, 1);
    assert.equal(january.included[0].base.temperature_c, null);
    const mri = defaults("mri");
    mri.options.stimulus = "face";
    assert.equal(buildEdition(mri).matchedCount, 10);
    mri.options.period = "2022-06";
    assert.equal(buildEdition(mri).rows.length, 0);
    const custom = defaults("custom");
    custom.external = [
      {
        csv: 'id,name\n001,"one, first"\n002,two\n003,three',
        url: "https://example.org/a",
        key: "id",
        field: "name",
      },
      {
        csv: "id,n\n001,7\n002,0\n002,8\n3,6",
        url: "https://example.net/b",
        key: "id",
        field: "n",
      },
    ];
    const matching = buildEdition(custom);
    assert.equal(matching.matchedCount, 1);
    assert.equal(matching.included[0].base.left_value, "one, first");
    assert.match(matching.rows[1].reason, /Multiple/);
    assert.match(matching.rows[2].reason, /No matching/);
    const c = {
      mode: "test",
      id: "checkout",
      request_id: "request",
      status: "completed",
      metadata: { application: "arctic-custom-v1", edition_sha256: revised.sha },
      product: { id: productId },
      order: { id: "paid-id", amount: 500, currency: "USD", status: "paid" },
    };
    const order = { id: "request", checkout_id: "checkout", digest: revised.sha };
    assert(verifyPaid(c, order));
    assert(!verifyPaid({ ...c, mode: "prod" }, order));
    assert(!verifyPaid({ ...c, mode: undefined }, order));
    assert(!verifyPaid({ ...c, product: "another" }, order));
    assert(!verifyPaid(c, { ...order, digest: baseline.sha }));
    assert(!verifyPaid({ ...c, status: "pending" }, order));
    assert(!testLink("https://www.creem.io/payment/abc"));
    assert(!testLink("https://example.org/test/payment/abc"));
    console.log(
      questions.size +
        " unique county questions across three outcomes; " +
        original.comparisons +
        " same-state record-pair and measure combinations for the default edition.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
