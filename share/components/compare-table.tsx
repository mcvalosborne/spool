import { COMPARE, COMPARE_COLS } from "@/lib/marketing";

export function Tick() {
  return (
    <svg className="lp-tick" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Yes">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function Dash() {
  return (
    <span className="lp-dash" role="img" aria-label="No">
      –
    </span>
  );
}

/** Spool against Screen Studio, Loom and Cap on the four things buyers compare. */
export function CompareTable() {
  return (
    <div className="lp-compare-wrap">
      <table className="lp-compare">
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">App</span>
            </th>
            {COMPARE_COLS.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARE.map((row) => (
            <tr key={row.name} className={row.us ? "lp-compare-us" : undefined}>
              <th scope="row">{row.name}</th>
              {row.cells.map((c, i) => (
                <td key={i}>{c === true ? <Tick /> : c === false ? <Dash /> : c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
