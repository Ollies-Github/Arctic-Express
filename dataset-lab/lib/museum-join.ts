import { defaults, type SourceTable } from "./builder-schema";
import sample from "./museum-sample.json";

export const museum = sample;
const repository = "https://github.com/MuseumofModernArt/collection/blob/" + sample.revision;
const artistsById = new Map(sample.artists.map((a) => [a.artistId, a.name]));
export const museumRows = sample.works.map((work) => ({
  ...work,
  artist: artistsById.get(work.artistId) ?? null,
}));

function toCsv(values: string[][]) {
  return values.map((row) => row.map((cell) =>
    /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell
  ).join(",")).join("\n");
}

export function museumTables(): [SourceTable, SourceTable] {
  return [
    { url: repository + "/Artworks.csv", key: "ConstituentID", field: "Title",
      csv: toCsv([["ConstituentID", "Title", "ObjectID"], ...sample.works.map((w) => [w.artistId, w.title, w.objectId])]) },
    { url: repository + "/Artists.csv", key: "ConstituentID", field: "DisplayName",
      csv: toCsv([["ConstituentID", "DisplayName"], ...sample.artists.map((a) => [a.artistId, a.name])]) },
  ];
}

export function museumRecipe() {
  return { ...defaults("custom"), external: museumTables() };
}

export function joinedMuseumCsv() {
  return toCsv([
    ["ObjectID", "Title", "ConstituentID", "DisplayName"],
    ...museumRows.map((r) => [r.objectId, r.title, r.artistId, r.artist ?? ""]),
  ]);
}
