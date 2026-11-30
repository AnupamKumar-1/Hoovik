import React from "react";
import "../styles/hybrid-ui.css";
import { POLICY_INFO, normalizeSource } from "../ai/services/policy.js";

// The source comes from the provenance stored with the summary, which the hybrid service took from the
// model response (never from the mode that was requested). Wording states where it ran, nothing more.
const SOURCE_TEXT = {
  "on-device": { glyph: "✓", label: "Made on this device" },
  cloud: { glyph: "↗", label: "Made in the cloud (Google Gemini)" },
};
// Summaries saved before Hoovik recorded where analysis ran carry no provenance. Nothing more is claimed for them.
const LEGACY = { glyph: "○", label: "Earlier summary (source not recorded)" };

/**
 * provenance: analysis.provenance. A summary without provenance was saved before provenance was recorded;
 * it only gets a badge when `legacy` is set.
 */
export default function ProvenanceBadge({ provenance, legacy = false }) {
  const source = normalizeSource(provenance?.source);
  if (!source) {
    if (!legacy || provenance) return null;
    return (
      <div className="hu-prov" data-source="unrecorded">
        <span className="hu-badge hu-badge--legacy"><span aria-hidden="true" className="hu-glyph">{LEGACY.glyph}</span>{LEGACY.label}</span>
      </div>
    );
  }
  const t = SOURCE_TEXT[source];
  const policy = POLICY_INFO[provenance.policy]?.label;
  const parts = Number.isInteger(provenance.chunkCount) && provenance.chunkCount > 1 ? `${provenance.chunkCount} parts` : null;
  const redacted = source === "cloud" && provenance.redaction?.total > 0 ? `${provenance.redaction.total} item${provenance.redaction.total === 1 ? "" : "s"} replaced before sending` : null;
  const meta = [policy && `Policy: ${policy}`, parts, redacted].filter(Boolean);

  return (
    <div className="hu-prov" data-source={source}>
      <span className={`hu-badge hu-badge--${source === "cloud" ? "cloud" : "local"}`}>
        <span aria-hidden="true" className="hu-glyph">{t.glyph}</span>
        {t.label}
      </span>
      {meta.length > 0 && <span className="hu-prov-meta">{meta.join(" · ")}</span>}
    </div>
  );
}
