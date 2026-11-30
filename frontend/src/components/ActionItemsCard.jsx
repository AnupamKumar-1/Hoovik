import React from "react";
import "../styles/hybrid-ui.css";
import EvidenceLine from "./EvidenceLine.jsx";

/**
 * Action items from a hybrid summary. An owner or deadline that was not stated is shown as "not stated",
 * never guessed. Owners that appear in the transcript but are not tied to the task are marked, because the
 * check behind that label is a heuristic. Old summaries have no action items, so nothing renders for them.
 * `segments` and `onJump` (both optional) let an item's source line be opened in the transcript.
 */
export default function ActionItemsCard({ items, segments, onJump }) {
  const list = Array.isArray(items) ? items.filter((a) => a && typeof a.task === "string" && a.task) : [];
  if (!list.length) return null;
  return (
    <section className="tv-card" aria-label="Action items">
      <div className="tv-card-label">ACTION ITEMS</div>
      <ul className="hu-items">
        {list.map((a, i) => (
          <li key={i} className="hu-item">
            <span className="hu-item-mark" aria-hidden="true">→</span>
            <div>
              <div className="hu-item-text">{a.task}</div>
              <div className="hu-item-meta">
                <span className={a.owner ? "" : "hu-muted"}>{a.owner ? `Owner: ${a.owner}` : "Owner not stated"}</span>
                <span aria-hidden="true">·</span>
                <span className={a.deadline ? "" : "hu-muted"}>{a.deadline ? `Due: ${a.deadline}` : "No deadline stated"}</span>
              </div>
              {a.owner && a.ownerGrounding === "present" && (
                <div className="hu-flag">Named in the meeting, but not clearly tied to this task. Please check.</div>
              )}
              <EvidenceLine item={a} segments={segments} onJump={onJump} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
