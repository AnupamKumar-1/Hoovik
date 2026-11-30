import { describe, it, expect, vi, afterEach } from "vitest";
import React, { useState } from "react";
import { render, screen, fireEvent, within, cleanup } from "@testing-library/react";
import ConsentDialog from "./ConsentDialog.jsx";
import { buildCloudPreview } from "../ai/services/cloudPreview.js";
import { piiMeeting } from "../ai/golden/index.js";

afterEach(cleanup);

const preview = () => buildCloudPreview(piiMeeting.segments);

describe("ConsentDialog", () => {
  it("renders nothing while closed", () => {
    render(<ConsentDialog open={false} preview={preview()} onApprove={() => {}} onDecline={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a labelled, described modal dialog", () => {
    render(<ConsentDialog open preview={preview()} reason="local-unavailable" onApprove={() => {}} onDecline={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "Send this transcript to the cloud?" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleDescription(/on-device model is not available here/);
    expect(dialog).toHaveAccessibleDescription(/only the text in the right-hand column below is sent, once/);
  });

  it("explains a too-long meeting", () => {
    render(<ConsentDialog open preview={preview()} reason="too-long" onApprove={() => {}} onDecline={() => {}} />);
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/too long for the on-device model/);
  });

  it("shows exactly what would be sent: the redaction preview", () => {
    render(<ConsentDialog open preview={preview()} onApprove={() => {}} onDecline={() => {}} />);
    const table = within(screen.getByRole("dialog")).getByRole("table", { name: "Original and redacted text" });
    expect(table).toHaveTextContent("<EMAIL_1>");
  });

  it("puts focus on the safe choice, not on 'send'", () => {
    render(<ConsentDialog open preview={preview()} onApprove={() => {}} onDecline={() => {}} />);
    expect(screen.getByRole("button", { name: "Keep on this device" })).toHaveFocus();
  });

  it("'Send this once' approves, 'Keep on this device' declines", () => {
    const onApprove = vi.fn();
    const onDecline = vi.fn();
    render(<ConsentDialog open preview={preview()} onApprove={onApprove} onDecline={onDecline} />);
    fireEvent.click(screen.getByRole("button", { name: "Send this once" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDecline).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep on this device" }));
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it("Escape declines and does not reach the page behind it (the transcript viewer closes on Escape)", () => {
    const onDecline = vi.fn();
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    render(<ConsentDialog open preview={preview()} onApprove={() => {}} onDecline={onDecline} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Keep on this device" }), { key: "Escape" });
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();
    window.removeEventListener("keydown", behind);
  });

  it("traps Tab: from the last control it wraps to the first, and Shift+Tab wraps back", () => {
    render(<ConsentDialog open preview={preview()} onApprove={() => {}} onDecline={() => {}} />);
    const dialog = screen.getByRole("dialog");
    const focusables = [...dialog.querySelectorAll("button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])")];
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    expect(last).toBe(screen.getByRole("button", { name: "Send this once" }));
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(first).toHaveFocus();
    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
  });

  it("pulls focus back in if it ever sits outside the dialog", () => {
    render(
      <>
        <button>outside</button>
        <ConsentDialog open preview={preview()} onApprove={() => {}} onDecline={() => {}} />
      </>
    );
    screen.getByRole("button", { name: "outside" }).focus();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  });

  it("every control has an accessible name", () => {
    render(<ConsentDialog open preview={preview()} onApprove={() => {}} onDecline={() => {}} />);
    for (const b of within(screen.getByRole("dialog")).getAllByRole("button")) {
      expect(b).toHaveAccessibleName();
    }
  });

  it("returns focus to the control that opened it", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>open</button>
          <ConsentDialog open={open} preview={preview()} onApprove={() => {}} onDecline={() => setOpen(false)} />
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole("button", { name: "open" });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep on this device" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("without a redacted preview nothing can be sent from here", () => {
    for (const bad of [null, undefined, {}]) {
      const { unmount } = render(<ConsentDialog open preview={bad} onApprove={() => {}} onDecline={() => {}} />);
      expect(screen.queryByRole("button", { name: "Send this once" })).toBeNull();
      expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/nothing can be sent/);
      expect(screen.getByRole("button", { name: "Keep on this device" })).toBeInTheDocument();
      unmount();
    }
  });
});
