"""Delegate to the shared, reproducible 36-frame vector collection."""
from pathlib import Path
import subprocess


def frame(index, entry):
    return subprocess.check_output(
        ['node', str(Path(__file__).with_name('generate-profile-frames.mjs')), '--id', entry[0]],
        text=True,
    )
