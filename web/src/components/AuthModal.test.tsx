import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../lib/auth";
import { AuthModal } from "./AuthModal";

describe("AuthModal focus behavior", () => {
  it("keeps cursor in the Email field when parent re-renders with a new onClose reference", () => {
    const { rerender } = render(
      <AuthProvider>
        <AuthModal open={true} initialMode="signup" onClose={() => vi.fn()} />
      </AuthProvider>
    );

    const nameInput = screen.getByLabelText(/Display Name/i);
    const emailInput = screen.getByLabelText(/Email/i);

    // Initial focus lands on Display Name once when opened
    expect(document.activeElement).toBe(nameInput);

    // User moves focus to Email
    emailInput.focus();
    expect(document.activeElement).toBe(emailInput);

    // Simulate live WebSocket re-render passing a brand-new onClose callback
    rerender(
      <AuthProvider>
        <AuthModal open={true} initialMode="signup" onClose={() => vi.fn()} />
      </AuthProvider>
    );

    // Focus must stay on Email
    expect(document.activeElement).toBe(emailInput);
  });
});
