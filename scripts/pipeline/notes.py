"""Single source for annotated tags, package checks and GitHub Release bodies."""

import re
import sys
from pathlib import Path


def validate(text):
    lines = text.splitlines()
    if not lines or any(
        not re.fullmatch(rf"{n}\. \S.*", line) for n, line in enumerate(lines, 1)
    ):
        raise ValueError("发行说明须至少一条，从 1. 开始连续编号，每行一条非空更新")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    try:
        validate(Path(sys.argv[1]).read_text())
    except (ValueError, OSError) as exc:
        sys.exit(str(exc))
