import React from "react";
import "../styles/hybrid-ui.css";
import EvidenceLine from "./EvidenceLine.jsx";

/**
 * Decisions from a hybrid summary. Old summaries have none, so this renders nothing for them.
 * `segments` and `onJump` (both optional) let an item's source line be opened in the transcript.
 */
export default function DecisionsCard({ decisions, segments, onJump }) {
  const items = Array.isArray(decisions) ? decisions.filter((d) => d && typeof d.text === "string" && d.text) : [];
  if (!items.length) return null;
  return (
    <section className="tv-card" aria-label="Decisions">
      <div className="tv-card-label">DECISIONS</div>
      <ul className="hu-items">
        {items.map((d, i) => (
          <li key={i} className="hu-item">
            <span className="hu-item-mark" aria-hidden="true">✓</span>
            <div>
              <div className="hu-item-text">{d.text}</div>
              <EvidenceLine item={d} segments={segments} onJump={onJump} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
