import files from "./shop-files.json";

export type Edition = keyof typeof files;
type Choice = { value: string; label: string };
type EditionNote = {
  name: string; publisher: string; description: string; target: string; excluded: string;
  missing: string; limit: string; clock: string; clockValue: "month" | "year" | "undated";
  period: string; labelProof: string; training: string; causal: string; image: string;
  attribution: string; dates: string; sourceNames: [string, string];
};
const notes: Record<Edition, EditionNote> = {
  winter: {
    sourceNames: ["FMI release and licence","Digitraffic rail data"],
    name: "Arctic rail × weather", publisher: "Fintraffic × Finnish Meteorological Institute",
    description: "Pair overnight arrivals in Rovaniemi with the last completed hour of local weather observations.",
    target: "Delay and hourly temperature", excluded: "Exact platform temperature",
    missing: "The temperature comes from sensor 69812, 1.25 km from the rail station. It is an hourly observation.",
    limit: "30 of 31 departures have a weather match. The December 31 train arrived in January, outside the weather file.",
    clock: "Month of arrival (UTC)", clockValue: "month", period: "2025-12",
    labelProof: "Every exported row has an observed arrival, a delay, a weather hour ending before arrival and its measured temperature.",
    training: "Thirty matched arrivals on one train cannot test transfer to another route or season. Hold out a later winter.",
    causal: "Season, service conditions and weather can move together. Add comparable services before attributing delays to temperature.",
    image: "Hourly temperature in °C at each matched arrival, in arrival order. The horizontal line marks zero.",
    attribution: "Fintraffic / Digitraffic and Finnish Meteorological Institute, CC BY 4.0. Joined by Arctic Dataset Lab.",
    dates: "December 2025 arrivals · UTC",
  },
  retina: {
    sourceNames: ["RetinaMNIST image archive","Publisher record and licence"],
    name: "Retinal severity grades", publisher: "MedMNIST × DeepDRiD",
    description: "Look up each fundus image by array index, original split and one of five diabetic retinopathy grades.",
    target: "Image index and severity grade", excluded: "Calendar-dated patient outcomes",
    missing: "This manifest has no patient outcomes, examination dates or patient identifiers. Its labels are ordinal grades.",
    limit: "The CSV indexes the publisher’s images. Calendar dates and longitudinal outcomes are unavailable.",
    clock: "Keep the original split", clockValue: "undated", period: "",
    labelProof: "Every index addresses the named image array in the pinned RetinaMNIST archive. Grades run from 0 to 4.",
    training: "Use the original train, validation and test partitions for the published grading task. Evaluate clinical transfer separately.",
    causal: "Severity labels alone cannot identify what caused a change in disease. Longitudinal outcomes and covariates are missing.",
    image: "Three actual RetinaMNIST training images, indices 0, 1 and 2, from the 128-pixel edition.",
    attribution: "RetinaMNIST by Jiancheng Yang et al., derived from DeepDRiD. CC BY 4.0. CSV adaptation by Arctic Dataset Lab.",
    dates: "Original benchmark partitions · acquisition dates unavailable",
  },
  air: {
    sourceNames: ["EPA daily AQI","CDC PLACES estimates"],
    name: "Air quality × asthma", publisher: "US EPA × CDC PLACES",
    description: "Join median air quality to estimated adult asthma prevalence by US county and reporting year.",
    target: "County prevalence and AQI", excluded: "Individual exposure and diagnosis",
    missing: "Each row is a county aggregate. It contains no linked patient exposure or diagnosis.",
    limit: "Only counties observed by both sources appear. Local monitoring coverage varies, and prevalence is an estimate.",
    clock: "Reporting year", clockValue: "year", period: "2022",
    labelProof: "Each county FIPS code joins the EPA median AQI and monitoring days to the CDC crude prevalence estimate and confidence limits.",
    training: "One reporting year does not establish transfer across places or years. Hold out entire states and a later reporting period.",
    causal: "Age, smoking and access to care can vary across counties. This aggregate join cannot establish a personal health effect.",
    image: "Each point is a county. Horizontal position is median AQI and vertical position is asthma prevalence. Lines show the CDC interval.",
    attribution: "Source data from US EPA AirData and CDC PLACES. County join by Arctic Dataset Lab.",
    dates: "2022 annual estimates · US counties with matched records",
  },
  space: {
    sourceNames: ["JPL approach data","JPL field definitions"],
    name: "Earth close approaches", publisher: "NASA / JPL · CNEOS",
    description: "Compare nominal distances, uncertainty bounds and relative speeds for June 2022 Earth approaches.",
    target: "Approach distances and speeds", excluded: "Impact probability",
    missing: "Close-approach distance is not an impact probability. This file contains no impact labels.",
    limit: "The cutoff is 0.05 au. Orbital solutions can be revised after the encounter.",
    clock: "Encounter month (TDB)", clockValue: "month", period: "2022-06",
    labelProof: "Every record retains the JPL designation, orbit-solution ID and nominal, minimum and maximum approach distances in au.",
    training: "Later orbit revisions can leak future information. A forecast evaluation needs an archived orbit solution available at prediction time.",
    causal: "This is a catalogue of calculated encounters. It contains no intervention or outcome for testing a causal effect.",
    image: "June encounter dates run left to right. Higher points indicate larger nominal distances, with vertical uncertainty ranges.",
    attribution: "NASA/JPL-Caltech, CNEOS SBDB Close-Approach Data API. Fields selected by Arctic Dataset Lab.",
    dates: "June 2022 encounters · TDB",
  },
  quake: {
    sourceNames: ["USGS January catalogue","ComCat documentation"],
    name: "Global earthquake catalogue", publisher: "US Geological Survey · ComCat",
    description: "Inspect a full year of earthquake origins, depths and magnitudes worldwide, or download a single UTC month.",
    target: "Observed origin and magnitude", excluded: "Future earthquake labels",
    missing: "The catalogue records observed events. It has no examples of non-events or advance warning labels.",
    limit: "Detection varies with the monitoring network. Event revisions can postdate the earthquake. Check the revision timestamp before a historical evaluation.",
    clock: "Origin year (UTC)", clockValue: "year", period: "2022",
    labelProof: "Each row retains its ComCat event ID, origin time, coordinates, depth, magnitude type and review status.",
    training: "Observed earthquakes alone provide no non-event windows. For a forecast, use an as-of catalogue and an independent time period.",
    causal: "Locations and depths describe events. They do not measure exposure to a proposed trigger or identify its effect.",
    image: "Epicentres by longitude and latitude. Warm pixels contain more events. Rings mark magnitude 7 or higher. North is up.",
    attribution: "US Geological Survey ComCat and contributing seismic networks. Global 2022 selection by Arctic Dataset Lab.",
    dates: "January–December 2022 · UTC",
  },
};
export const editionCatalog = Object.fromEntries((Object.keys(notes) as Edition[]).map(id => {
  const note = notes[id];
  const clocks: Choice[] = [{ value: note.clockValue, label: note.clock }];
  if (id === "quake") clocks.push({ value: "month", label: "Origin month (UTC)" });
  if (note.clockValue === "undated") clocks.push({ value: "acquired", label: "Month the images were taken" });
  clocks.push({ value: "asof", label: "Available by a cutoff" });
  return [id, { ...note, file: files[id].rows.toLocaleString("en-US") + (id === "quake" ? " rows · CSV in ZIP" : " rows · CSV"), price: "Free download",
    labels: [{value:"target", label:note.target}, {value:"excluded", label:note.excluded}], clocks }];
})) as Record<Edition, EditionNote & { file: string; price: string; labels: Choice[]; clocks: Choice[] }>;
export { files };
