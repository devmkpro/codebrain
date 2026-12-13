import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));

import { WhatsNewModal, LATEST_RELEASE_VERSION } from "./WhatsNewModal";
import { RELEASES } from "./releases-data";

describe("WhatsNewModal", () => {
  afterEach(cleanup);

  it("renders nothing when closed", () => {
    const { container } = render(<WhatsNewModal open={false} onClose={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it("apresenta a versão atual com a data de conclusão", () => {
    render(<WhatsNewModal open onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "Conheça o Codebrain " + LATEST_RELEASE_VERSION.split(".")[0] })).toBeTruthy();
    expect(screen.getByText("Versão concluída em " + RELEASES[0].date)).toBeTruthy();
    expect(RELEASES[0].date).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(screen.getByText(/times prontos/i)).toBeTruthy();
    expect(screen.getByText(/Economize tokens de sa.da/i)).toBeTruthy();
    expect(screen.queryByText(/mais barato/i)).toBeNull();
    expect(screen.queryByText("188.631")).toBeNull();
  });

  it("reports the version it is announcing", () => {
    render(<WhatsNewModal open onClose={() => {}} currentVersion="2.0.16" />);
    expect(screen.getByText("Codebrain v2.0.16")).toBeTruthy();
  });

  it("keeps LATEST_RELEASE_VERSION in sync with the generated notes", () => {
    // Regression guard: a release whose commits are all filtered out by
    // gen-releases.mjs would silently leave this pointing at an older version.
    expect(RELEASES[0]?.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(LATEST_RELEASE_VERSION).toBe(RELEASES[0].version);
  });
});
