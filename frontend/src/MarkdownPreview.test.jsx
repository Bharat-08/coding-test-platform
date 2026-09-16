/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import MarkdownPreview from "./components/MarkdownPreview.jsx";

describe("MarkdownPreview", () => {
  afterEach(cleanup);

  it("renders supported Markdown and protected HTTPS images", () => {
    render(
      <MarkdownPreview
        markdown={[
          "## Add the values",
          "",
          "Use `a + b` and return the answer.",
          "",
          "```text",
          "2 3 -> 5",
          "```",
          "",
          "![addition diagram](https://images.example.test/add.png)"
        ].join("\n")}
      />
    );

    expect(screen.getByRole("heading", { name: "Add the values" })).toBeVisible();
    expect(screen.getByText("a + b")).toBeVisible();
    expect(screen.getByText("2 3 -> 5")).toBeVisible();
    const image = screen.getByRole("img", { name: "addition diagram" });
    expect(image).toHaveAttribute("src", "https://images.example.test/add.png");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
  });

  it("does not render raw HTML or unsafe URL schemes", () => {
    const { container } = render(
      <MarkdownPreview
        markdown={[
          "<script>alert('unsafe')</script>",
          "<img src=\"https://images.example.test/raw.png\" alt=\"raw\">",
          "![data image](data:text/html,unsafe)",
          "[unsafe link](javascript:alert)"
        ].join("\n\n")}
      />
    );

    expect(container.querySelector("script")).not.toBeInTheDocument();
    expect(container.querySelector('img[alt="raw"]')).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "data image" })).not.toBeInTheDocument();
    expect(screen.getByText("data image")).toBeVisible();
    expect(screen.getByText("unsafe link").closest("a")).toBeNull();
  });

  it("allows safe relative links", () => {
    render(<MarkdownPreview markdown="[Read the guide](./guide)" />);

    expect(screen.getByRole("link", { name: "Read the guide" })).toHaveAttribute(
      "href",
      "./guide"
    );
  });
});
