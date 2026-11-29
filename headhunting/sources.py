"""Location of the private headhunting media bundle."""
import os
from pathlib import Path

DATA = Path(os.environ.get("EXUBOT_HEADHUNTING_ASSETS") or Path(__file__).resolve().parent.parent / "data/headhunting")
