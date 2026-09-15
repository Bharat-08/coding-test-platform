import { describe, expect, it } from "vitest";

import { buildContainerOptions } from "../src/executor.js";
import { getLanguage } from "../src/languages.js";

describe("Docker container restrictions", () => {
  it("builds a non-privileged, resource-bounded container configuration", () => {
    const options = buildContainerOptions({
      configuration: getLanguage("python"),
      workspace: "/safe/generated-workspace",
      memoryLimitMb: 128
    });

    expect(options).toEqual(
      expect.objectContaining({
        Image: "coding-runner-python:3.13",
        Cmd: ["python3", "/workspace/solution.py"],
        User: "10001:10001",
        WorkingDir: "/workspace",
        NetworkDisabled: true,
        Labels: { "coding-platform.runner": "python" }
      })
    );
    expect(options.HostConfig).toEqual(
      expect.objectContaining({
        AutoRemove: false,
        Binds: ["/safe/generated-workspace:/workspace:ro"],
        CapDrop: ["ALL"],
        Memory: 128 * 1024 * 1024,
        MemorySwap: 128 * 1024 * 1024,
        NanoCpus: 1_000_000_000,
        NetworkMode: "none",
        PidsLimit: 16,
        ReadonlyRootfs: true,
        SecurityOpt: ["no-new-privileges"],
        Tmpfs: { "/tmp": "rw,noexec,nosuid,size=67108864" }
      })
    );
    expect(options.HostConfig).not.toHaveProperty("Privileged", true);
    expect(JSON.stringify(options)).not.toContain("docker.sock");
  });
});
