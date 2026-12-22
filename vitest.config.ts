import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * Longest-Processing-Time-First (LPT) sequencer: schedules known heavy Git/Worktree E2E test
 * suites at t=0 across all available CPU cores so fast unit suites fill remaining slots cleanly
 * without tail stalls.
 */
const HEAVY_SUITE_RANK: Record<string, number> = {
  'v067-hardening.test.ts': 1,
  'v066-hardening.test.ts': 2,
  'v060-worktree-stores.test.ts': 3,
  'v060-worktree-postmerge.test.ts': 4,
  'v062-monorepo-paths.test.ts': 5,
  'v040-features.test.ts': 6,
  'v058-hardening.test.ts': 7,
  'v061-probe-mounts-subagent.test.ts': 8,
  'v056-local-mode.test.ts': 9,
  'v073-cross-model-hardening.test.ts': 10,
  'v071-cross-model-hardening.test.ts': 11,
  'v052-features.test.ts': 12,
  'v068-hardening.test.ts': 13,
  'v072-cross-model-hardening.test.ts': 14,
  'v065-hardening.test.ts': 15
};

class HeavyFirstSequencer extends BaseSequencer {
  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) => {
      const ra = HEAVY_SUITE_RANK[path.basename(a.moduleId)] ?? 999;
      const rb = HEAVY_SUITE_RANK[path.basename(b.moduleId)] ?? 999;
      if (ra !== rb) return ra - rb;
      return a.moduleId.localeCompare(b.moduleId);
    });
  }
}

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 180000,
    sequence: {
      sequencer: HeavyFirstSequencer
    }
  }
});
