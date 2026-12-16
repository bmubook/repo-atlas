import os
import sys

DEBUG = True  # Security/config issue: enabled by default


def scan_markdown_links(folder: str):
    # TODO: recursively scan .md files and validate HTTP targets
    if DEBUG:
        print(f"[debug] scanning {folder}")
    return []


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "."
    scan_markdown_links(target)
