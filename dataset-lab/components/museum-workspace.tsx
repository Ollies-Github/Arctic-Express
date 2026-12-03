import { IntegrationPaper } from "./integration-paper";
import { joinedMuseumCsv, museumRows, museumTables } from "../lib/museum-join";
import "./museum-workspace.css";

export function MuseumInspector({ selected, choose }: { selected: string; choose: (id: string) => void }) {
  const work = museumRows.find((row) => row.objectId === selected) ?? museumRows[0];
  return (
    <section className="museumCard" aria-labelledby="museum-heading">
      <div className="museumPaper">
        <IntegrationPaper />
        <div>
          <p>MoMA collection metadata</p>
          <h2 id="museum-heading">Artworks × artists</h2>
          <span>Two CSV files joined by artist ID</span>
        </div>
      </div>
      <div className="museumBody">
        <label htmlFor="museum-work">Inspect an artwork</label>
        <select id="museum-work" value={work.objectId} onChange={(e) => choose(e.target.value)}>
          {museumRows.map((r) => <option key={r.objectId} value={r.objectId}>{r.title}</option>)}
        </select>
        <dl aria-live="polite">
          <div><dt>Artist ID</dt><dd>{work.artistId}</dd></div>
          <div><dt>Matched artist</dt><dd>{work.artist ?? "No match"}</dd></div>
        </dl>
        <a className="museumAction" href="/builder?pair=custom&example=moma">Try this join in the builder</a>
      </div>
    </section>
  );
}

export function MuseumRecords({ selected, choose }: { selected: string; choose: (id: string) => void }) {
  const [works, artists] = museumTables();
  return (
    <section className="result" id="collection-records" aria-label="Museum collection records">
      <div className="resultHead"><div><small>The Museum of Modern Art · CC0 metadata excerpt</small><h3>{museumRows.length} architectural works</h3></div>
        <a download="moma-architecture-sample.csv" href={"data:text/csv;charset=utf-8," + encodeURIComponent(joinedMuseumCsv())}>Download joined CSV</a>
      </div>
      <div className="scroll" tabIndex={0} role="region" aria-label="Artwork rows">
        <table><thead><tr>{["Artist ID", "Artwork", "Matched artist"].map((s) => <th key={s} scope="col">{s}</th>)}</tr></thead>
          <tbody>{museumRows.map((r) => <tr key={r.objectId} data-selected={selected === r.objectId}>
            <td><button className="rowPick" type="button" aria-label={"Inspect " + r.title}
              aria-pressed={selected === r.objectId} onClick={() => choose(r.objectId)}>{r.artistId}</button></td>
            <td><a href={"https://www.moma.org/collection/works/" + r.objectId}>{r.title}</a></td><td>{r.artist ?? "No match"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <details className="publisherLinks"><summary>Publisher sources</summary>
        <p>Five selected architectural works and their artists. Both tables use MoMA’s ConstituentID. The extracts contain catalogue metadata.</p>
        <ul><li><a href={works.url}>MoMA artworks table</a></li><li><a href={artists.url}>MoMA artists table</a></li></ul>
      </details>
    </section>
  );
}
