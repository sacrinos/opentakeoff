// The notices this build must show (AGPL-3.0 section 7(b), see NOTICE): the
// attribution to the project it is built on, and where to get the source of
// the version that is running.
export const SOURCE_URL = "https://github.com/sacrinos/opentakeoff/tree/ujenzibora";

export function LegalLine({ style }) {
  return (
    <div style={{ fontSize: 11, color: "var(--ink-muted)", lineHeight: 1.5, ...style }}>
      Built on OpenTakeoff, an open project by Kentucky AI (
      <a href="https://opentakeoff.kentucky-ai.com" target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>https://opentakeoff.kentucky-ai.com</a>
      ). Licensed AGPL-3.0. This is a modified version;{" "}
      <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>its source is here</a>.
    </div>
  );
}
