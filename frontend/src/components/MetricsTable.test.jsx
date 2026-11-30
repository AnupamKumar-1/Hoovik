import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, within, act, cleanup } from "@testing-library/react";
import MetricsTable from "./MetricsTable.jsx";
import { clearRecords, recordRun } from "../ai/services/telemetry.js";

const local = { requestId: "r-1", policy: "local-only", source: "on-device", status: "done", success: true, latencyMs: 2400, inputChars: 1900, chunkCount: 1, aiRequests: 0, verdict: "local-verified" };
const cloud = { requestId: "r-2", policy: "ask-before-cloud", source: "cloud", status: "done", success: true, latencyMs: 12000, inputChars: 31000, chunkCount: 2, aiRequests: 3, verdict: "cloud" };

beforeEach(clearRecords);
afterEach(cleanup);

describe("MetricsTable", () => {
  it("labels a question as Ask and a summary as Summary", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun(local); recordRun({ ...cloud, task: "rag" }); });
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Summary")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Ask")).toBeInTheDocument();
  });

  it("starts empty with a clear message and disabled actions", () => {
    render(<MetricsTable onDownload={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("No runs yet");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  });

  it("adds a row live when a run is recorded, in plain language", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun(local); });
    const table = screen.getByRole("table");
    const row = within(table).getAllByRole("row")[1];
    expect(within(row).getByText("Local only")).toBeInTheDocument();
    expect(within(row).getByText("This device")).toBeInTheDocument();
    expect(within(row).getByText("Done")).toBeInTheDocument();
    expect(within(row).getByText("2.4 s")).toBeInTheDocument();
    expect(within(row).getByText("1,900")).toBeInTheDocument();
    expect(within(row).getByText("Stayed on device")).toBeInTheDocument();
    expect(within(row).getAllByText("0").length).toBeGreaterThan(0);
  });

  it("shows cloud runs and rounds long times to whole seconds", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun(cloud); });
    expect(screen.getByText("Cloud")).toBeInTheDocument();
    expect(screen.getByText("12 s")).toBeInTheDocument();
    expect(screen.getByText("Sent to cloud")).toBeInTheDocument();
    expect(screen.getByText("31,000")).toBeInTheDocument();
  });

  it("shows a dash for anything a run did not report, and never invents a label", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun({ requestId: "r-3", status: "weird-new-status" }); });
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(within(row).getAllByText("—").length).toBeGreaterThanOrEqual(6);
    expect(within(row).queryByText("weird-new-status")).toBeNull();
  });

  it("labels the failure states", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => {
      recordRun({ requestId: "a", status: "consent-required" });
      recordRun({ requestId: "b", status: "unsupported" });
      recordRun({ requestId: "c", status: "too-long" });
      recordRun({ requestId: "d", status: "failed" });
    });
    for (const t of ["Asked for consent", "Not available", "Too long", "Failed"]) expect(screen.getByText(t)).toBeInTheDocument();
  });

  it("numbers rows in the order the runs happened", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun(local); recordRun(cloud); });
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Local only")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Local, ask before cloud")).toBeInTheDocument();
  });

  it("picks up runs recorded before it was shown", () => {
    recordRun(local);
    render(<MetricsTable onDownload={() => {}} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("downloads exactly the rows it shows", () => {
    const onDownload = vi.fn();
    render(<MetricsTable onDownload={onDownload} />);
    act(() => { recordRun(local); });
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload.mock.calls[0][0]).toEqual([expect.objectContaining({ requestId: "r-1", latencyMs: 2400 })]);
  });

  it("clears the table and the stored records", () => {
    const { unmount } = render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun(local); });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeDisabled();
    unmount();
    render(<MetricsTable onDownload={() => {}} />);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("stops listening when removed", () => {
    const { unmount } = render(<MetricsTable onDownload={() => {}} />);
    unmount();
    expect(() => recordRun(local)).not.toThrow();
  });

  it("the table is a keyboard-focusable, labelled region with column and row headers", () => {
    render(<MetricsTable onDownload={() => {}} />);
    act(() => { recordRun(local); });
    const region = screen.getByRole("region", { name: "Run metrics table" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(within(region).getAllByRole("columnheader").length).toBe(10);
    expect(within(region).getAllByRole("rowheader")).toHaveLength(1);
  });

  it("says plainly that no transcript text is recorded", () => {
    render(<MetricsTable onDownload={() => {}} />);
    expect(screen.getByText(/no transcript text is recorded or exported/)).toBeInTheDocument();
  });

  it("can render injected records without touching the store", () => {
    render(<MetricsTable onDownload={() => {}} records={[local]} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("table")).toBeNull();
  });
});
