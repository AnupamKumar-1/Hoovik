import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import ConfidentialToggle from "./ConfidentialToggle.jsx";

afterEach(cleanup);

describe("ConfidentialToggle", () => {
  it("is a labelled switch with a description that is honest about server storage", () => {
    render(<ConfidentialToggle confidential={false} onChange={() => {}} />);
    const sw = screen.getByRole("switch", { name: /Confidential meeting/ });
    expect(sw).not.toBeChecked();
    expect(sw).toHaveAccessibleDescription(/still stored on Hoovik’s server/);
    expect(screen.getByText(/Turns off cloud analysis and Ask-this-meeting/)).toBeInTheDocument();
  });

  it("asks for the opposite value when clicked", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ConfidentialToggle confidential={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenLastCalledWith(true);
    rerender(<ConfidentialToggle confidential onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("shows an indicator, with text, when the meeting is confidential", () => {
    render(<ConfidentialToggle confidential onChange={() => {}} />);
    expect(screen.getByRole("switch")).toBeChecked();
    expect(screen.getByText("On")).toBeInTheDocument();
  });

  it("is disabled while a change is being saved", () => {
    render(<ConfidentialToggle confidential={false} onChange={() => {}} busy />);
    expect(screen.getByRole("switch")).toBeDisabled();
  });

  it("announces an error", () => {
    render(<ConfidentialToggle confidential={false} onChange={() => {}} error="Not authorized" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Not authorized");
  });

  it("on the demo page it does not claim the transcript is stored on Hoovik's server", () => {
    render(<ConfidentialToggle confidential={false} onChange={() => {}} storedOnServer={false} />);
    expect(screen.getByRole("switch")).toHaveAccessibleDescription(/does not save your transcript or summary/);
    expect(screen.queryByText(/stored on Hoovik/)).toBeNull();
  });
});
