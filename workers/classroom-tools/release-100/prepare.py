"""Recreate the recorded static asset tree and Wrangler config in a new directory."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile

metadata = Path(__file__).resolve().parent
repo = metadata.parents[2]
assets = Path("examples/classroom-tools")
config = Path("workers/classroom-tools/wrangler.jsonc")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    output = parser.parse_args().output.resolve()
    if output.exists() or output.is_relative_to(repo / assets):
        parser.error("Choose a new directory outside the published asset tree.")
    manifest = json.loads((metadata / "sha256.json").read_text(encoding="utf-8"))
    expected = {Path(name) for name in manifest if Path(name).is_relative_to(assets)}
    actual = {p.relative_to(repo) for p in (repo / assets).rglob("*") if p.is_file()}
    if actual != expected:
        raise ValueError(f"Asset tree differs from release: {sorted(actual ^ expected)}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        candidate = Path(temporary) / "candidate"
        for name, digest in manifest.items():
            relative = Path(name)
            source = repo / relative
            content = source.read_bytes()
            if hashlib.sha256(content).hexdigest() != digest:
                raise ValueError(f"SHA-256 mismatch: {name}")
            if relative in expected or relative == config:
                target = candidate / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
        candidate.rename(output)
    print(f"{len(manifest)} hashes match; {len(expected)} asset files including _headers, plus Wrangler config.")


if __name__ == "__main__":
    main()

