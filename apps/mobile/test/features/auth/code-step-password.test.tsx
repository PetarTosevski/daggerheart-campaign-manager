// The code step proves the password of the sign-up it finishes (plan solid-website, SW7), as the website's form does.
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";

import { PasswordForm, RESEND_COOLDOWN_SECONDS } from "../../../src/features/auth/password-form";

const mockSignIn = jest.fn((_provider: string, _params?: Record<string, unknown>) =>
  Promise.resolve({ signingIn: false }),
);

jest.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signIn: mockSignIn }),
}));

beforeEach(() => {
  mockSignIn.mockReset();
  mockSignIn.mockResolvedValue({ signingIn: false });
});
afterEach(() => {
  jest.useRealTimers();
});

/** Fills email and password and submits, which leads to the code step. */
async function toCodeStep(submit: "Sign in" | "Create account") {
  const screen = await render(<PasswordForm />);
  if (submit === "Create account") await fireEvent.press(screen.getByRole("button", { name: "New here? Create an account" }));
  await fireEvent.changeText(screen.getByLabelText("Email"), "ana@x.com");
  await fireEvent.changeText(screen.getByLabelText("Password"), "long-enough-1");
  await fireEvent.press(screen.getByRole("button", { name: submit }));
  await screen.findByLabelText("6-digit code");
  return screen;
}

test.each(["Sign in", "Create account"] as const)("after %s, the code goes with the password that was typed", async (submit) => {
  const screen = await toCodeStep(submit);
  await fireEvent.changeText(screen.getByLabelText("6-digit code"), "123456");
  await fireEvent.press(screen.getByRole("button", { name: "Verify email" }));
  await waitFor(() =>
    expect(mockSignIn).toHaveBeenLastCalledWith("password", {
      flow: "email-verification",
      email: "ana@x.com",
      code: "123456",
      password: "long-enough-1",
    }),
  );
});

test("when a new code can't be sent because the pending password was replaced, it says to create the account again", async () => {
  jest.useFakeTimers();
  const screen = await toCodeStep("Sign in");
  for (let i = 0; i < RESEND_COOLDOWN_SECONDS; i++) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
  }
  mockSignIn.mockRejectedValueOnce(new Error("Server Error"));
  await fireEvent.press(screen.getByRole("button", { name: "Resend code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("create the account again", { exact: false });
});
