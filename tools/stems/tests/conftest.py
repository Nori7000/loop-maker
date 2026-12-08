import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))  # tools/stems, so `import stems` works from the repo root
sys.path.insert(0, str(HERE))         # synth helpers
