"""Replay the release acceptance suites against a local or published Wrangler origin."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
from urllib.parse import urlparse

here = Path(__file__).resolve().parent
repo = here.parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("base")
parser.add_argument("evidence", type=Path)
args = parser.parse_args()
base = args.base.rstrip("/") + "/"
if urlparse(base).scheme not in {"http", "https"} or not urlparse(base).netloc:
    parser.error("An HTTP(S) origin is required.")
out = args.evidence.resolve()
out.mkdir(parents=True, exist_ok=False)
prod = out / "production"
prod.mkdir()
env = dict(os.environ, CLASSROOM_ORIGIN=base)


def run(path, *arguments):
    subprocess.run([sys.executable, path, *arguments], cwd=repo, env=env, check=True)


for name in ("sha256.json", "directory-check.py", "check-assets.py", "report.py"):
    shutil.copyfile(here / name, out / name)
run(out / "directory-check.py", base, "production")
run(out / "check-assets.py", base)
for name in ("first", "seven", "study", "new"):
    dest = prod / "old" / name / "verify.py"
    dest.parent.mkdir(parents=True)
    shutil.copyfile(here / "old" / name / "verify.py", dest)
    if name == "new":
        for width in ("320", "390"):
            run(dest, width)
    else:
        run(dest)
scripts = repo / "scripts"
run(scripts / "mm100-math.py", "--base-url", base, "--output", prod / "math")
run(scripts / "mm100-physics.py", base, prod / "physics")
run(scripts / "mm100-digital.py", "--base-url", base, "--output-dir", prod / "digital")
run(scripts / "mm100-workbooks.py", "--base-url", base, "--output", prod / "workbooks")
run(out / "report.py")
print(f"Evidence: {out / 'acceptance.html'}")

