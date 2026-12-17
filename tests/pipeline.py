"""Pipeline regression tests, isolated from production credentials and services."""

import runpy
import unittest

checks = runpy.run_path("scripts/pipeline/check.py")
select = checks["select"]


class Selection(unittest.TestCase):
    def test_docs(self):
        self.assertEqual(select(["README.md", "docs/installation.md"]), set())

    def test_combined(self):
        self.assertEqual(
            select(["apps/web/src/main.tsx", "apps/bff/main.mts", "deploy/checks.sh"]),
            {"build", "core", "browser", "deploy"},
        )

    def test_expansion(self):
        for name in ("packages/protocol/src/types.mts", "pnpm-lock.yaml", "unknown"):
            self.assertEqual(select([name]), checks["ALL"])
        self.assertIn("docker", select(["compose.release.yaml"]))
        self.assertIn("automation", select([".github/workflows/release.yml"]))


if __name__ == "__main__":
    unittest.main()
