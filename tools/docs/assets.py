"""Metadata and SEO asset management for Stable and Beta doc builds."""

from __future__ import annotations

import json
from pathlib import Path


def finalize_stable_assets(out_dir: Path, stable_tag: str) -> None:
    """Record the built Stable git tag so incremental CI runs know when Stable is fresh."""
    (out_dir / ".docs-stable-tag").write_text(f"{stable_tag}\n", encoding="utf-8")


def cleanup_beta_seo_files(out_dir: Path) -> None:
    """Remove crawler-facing sitemap and robots files from the noindex Beta subdirectory."""
    for name in ("sitemap.xml", "sitemap.xml.gz", "robots.txt"):
        target = out_dir / name
        if target.exists():
            target.unlink()


def write_version_info(out_dir: Path, stable_version: str, beta_version: str, stable_tag: str) -> None:
    payload = {
        "stable": stable_version,
        "beta": beta_version,
        "stableTag": stable_tag,
    }
    (out_dir / "version-info.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
