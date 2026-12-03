# Dataset Atlas

Open `Open Dataset Atlas.command` on the demo Mac, or run `python3 explorer/server.py` from the project root and visit http://127.0.0.1:8731/. Volume viewing, saved collections, CSV matching, and exports work offline.

## Data chat and API usage

Open **Data chat**, choose Haiku 5.5 or Opus 5.5, and ask “Find ON-Harmony T1 brain scans on scanner software 5.6.1.1.” Follow with “Only keep people scanned on both versions.” Each answer includes the computed result, a downloadable snapshot and the model receipt. To combine with another table, use **Join a CSV**, select the key, and supply a two-column file. Parsed CSV values stay in the browser.

The server reads `ANTHROPIC_API_KEY` from its environment or the macOS `apikey` helper. Custom questions send the public brief, recent questions and compact cohort criteria to Anthropic. Saved examples and local filters work offline. Install and authenticate the Keenable CLI to enable optional publisher search and page fetch.

Open **API usage** beside the chat title for successful Anthropic replies and completed interactive Keenable calls since this page loaded. Per-reply token counts are taken from the Messages API. Dollar estimates use the standard base input/output rates for the reported model, checked 3 December 2026. A call with missing pricing, cache use or a nonstandard service tier receives no estimate. The meter excludes account-wide traffic, provider discounts, failed requests without receipts, and background report jobs. Creem's sandbox product price is separate from API costs.

## Volume studio

Orbit with a drag or the arrow keys. Use the on-screen zoom controls, mouse wheel, or + and −. Switch between a whole-volume rendering, a planar cutaway and seven separated slices. Clicking a linked section moves the other two crosshairs to the same point. Normalized slice position is retained when changing specimens. The stack expands the distance between displayed slices for legibility.

The two research scans come from different participants in ON-Harmony 2.0.1. The source checksums, native dimensions and orientation are recorded in the accompanying volume JSON files. The demonstration uses intensity-normalized, 1.5 mm RAS volumes. The rendering and color mapping support exploration. A comparison of the two scans does not isolate a software effect.

## Dataset and sponsor demo

Choose software 5.6.1.1 in the cohort explorer, then switch between releases 1.0.2, 2.0.0 and 2.0.1. Check latest MRI release compares the selected software group against the publisher’s tagged scan files. Optional five-minute rechecks run while the page is open.

Each NOAA row pairs one six-minute prediction with one water-level observation from The Battery on 1 June 2022. All timestamps use UTC, and all heights use metres relative to MLLW. The retinal, ECG and wind collections expose their own source links and row definitions.

Custom briefs require Anthropic access. Keenable supplies live discovery and publisher evidence. The Creem product is a US$5 sandbox example. A scoped test API key enables order-specific checkout and return-page verification. A test webhook secret enables signed callbacks where reachable. After checkout, the return page displays payment status and checks automatically for the report. When ready, it shows the selected collection, matching count, publisher evidence, and questions for the data provider. The same link reopens the report and its downloadable manifest. Local replay uses an isolated database and an ephemeral signature, and calls the real publisher lookup. Run it with `python3 explorer/verify_delivery.py`.

To rebuild the display assets from the pinned public images, use `python3 explorer/prepare_volume.py` with NumPy and SciPy installed.


## Research sources

The MRI previews use intensity-normalized and resampled ON-Harmony scans from Warrington et al. (2025), *A multi-site, multi-modal travelling-heads resource for brain MRI harmonisation*. [Paper](https://www.nature.com/articles/s41597-025-04822-2) · [CC0 dataset release](https://openneuro.org/datasets/ds004712/versions/2.0.1).

The rail collection covers 31 train 265 departure dates in December 2025. Each Rovaniemi arrival joins to Fintraffic's station directory by country, station code and UIC. Atlas calculates signed delay from published UTC times. The 31 December departure arrived in January. More than 15 minutes late means strictly greater than 900 seconds. Source: Fintraffic / Digitraffic, CC BY 4.0. [Publisher](https://www.digitraffic.fi/en/railway-traffic/) · [Station directory](https://rata.digitraffic.fi/api/v1/metadata/stations) · [License](https://creativecommons.org/licenses/by/4.0/).

## Verify one join

In the MRI or rail results table, click **Check join** on a row. Atlas asks Keenable for both publisher files, reads their structured fields and compares the selected record. The receipt includes the fields used, the source links, the UTC check time, and whether they matched. Missing or unreadable files leave the record pending confirmation. The exported manifest can include this sample receipt. For these collections, a generated coverage report also rechecks its first selected record independently. The cohort count still comes from the full local manifest.

## Combine public-health and environmental data

Open [Alabama counties](http://127.0.0.1:8731/#county). Ask “Combine Alabama county air quality with adult asthma prevalence in 2022.” It joins EPA annual county AQI to the 2024 CDC PLACES release, using the estimate’s 2022 observation year. Match exact state and county names and year, keep the CDC FIPS as text, and select crude prevalence. The two sources cover 15 overlapping counties out of 67 CDC estimates. Check **All 365 days with AQI** to see Jefferson, Madison and Morgan. The export includes observation days, median AQI, prevalence, confidence limits, year and both sources. These county aggregates describe geographic patterns. Individual exposure and causal effects require different data.

Run `python3 explorer/prepare_counties.py` to rebuild from the [EPA annual file](https://aqs.epa.gov/aqsweb/airdata/annual_aqi_by_county_2022.zip) and [CDC county estimates](https://data.cdc.gov/resource/fu4u-a9bh.json?stateabbr=AL&year=2022&measureid=CASTHMA&datavaluetypeid=CrdPrv). The loader stops on missing or ambiguous keys in the EPA selection.

## Check retinal labels and reuse terms

In [Retinal imaging](http://127.0.0.1:8731/#retina), select **Publisher states CC BY 4.0**. Keenable retrieves the IDRiD authors’ data page. Atlas checks its reviewed sections for image format, grading, lesion masks, download route and license, and includes the findings in the export and coverage report. A changed, missing, stale or incomplete license section leaves the license requirement unconfirmed. Image-level acquisition dates still require separate evidence. A paid report rechecks the statement when it runs. [IDRiD authors’ data description](https://idrid.grand-challenge.org/Data/)

## Measure shortlist time and errors

[Compare sourcing time](http://127.0.0.1:8731/comparison.html) gives two people the same Alabama county brief. Run both attempts in the same browser tab, handing it to a new participant between attempts. Each person starts their own timer. Both get the publisher files, and one randomly assigned workflow also gets Atlas. The first submission ends each timer. The comparison reveals the answer key only after both submit, lists missing and extra counties and incorrect values, and exports both submissions and timings. Drafts and timers survive a refresh in this tab. The facilitator should use participants unfamiliar with the brief, without sharing answers. A single pair measures two observed attempts. Repeat with more participants to estimate typical time and accuracy.

## Join a visual task to measured fMRI volumes

Open [Visual task fMRI](http://127.0.0.1:8731/#fmri). Haxby et al.’s *Visual object recognition* release includes both 4D BOLD data and stimulus onsets. Atlas uses participant 1, run 01, release 3.0.0. The tagged NIfTI contains 121 volumes with a repetition time of 2.5 seconds, matching the task JSON. Of 96 presentations, 12 face events overlap 10 different volumes. The first face appears 48 seconds into the run, during volume 20. Scrub the actual mid-axial slices and switch the stimulus filter to see the acquisition windows included. Window indices are one-based. The 42 windows with no overlapping annotated presentation retain that status. Neural-response modelling would also have to account for hemodynamic timing. [OpenNeuro and authors](https://openneuro.org/datasets/ds000105/versions/3.0.0) · [Event onsets](https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/sub-1/func/sub-1_task-objectviewing_run-01_events.tsv) · [Timing](https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/task-objectviewing_bold.json)

The exported JSON includes per-event overlap seconds and the tagged image checksum. The bundled preview uses one axial slice per acquisition and one fixed intensity scale for the run. To regenerate, download the original BOLD scan linked in the collection and run `python3 explorer/prepare_fmri.py /path/to/scan.nii.gz` with NumPy, Pillow and an authenticated Keenable CLI. The authors declare CC0 for this dataset. [Release metadata](https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/dataset_description.json)
