"""Starts PA's server in the Mac app. Python looks for code in its own library and in this folder, nowhere else."""

import runpy
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path[:0] = [str(here), str(here / 'packages')]
runpy.run_module('base', run_name='__main__')
