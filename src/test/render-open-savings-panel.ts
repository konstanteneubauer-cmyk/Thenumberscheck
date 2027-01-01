import { fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";

export function renderOpenSavingsPanel(ui: ReactElement) {
  const view = render(ui);
  const trigger = view.container.querySelector("summary.sp-bar");
  if (!trigger) throw new Error("Missing savings panel header");
  fireEvent.click(trigger);
  return view;
}
