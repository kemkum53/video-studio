"""Import existing project folders into the studio through its API.

Usage: python scripts/import.py [--copy] <folder> [<folder> ...]

Folders are linked in place by default; --copy puts a copy into the studio projects folder.
"""
import json
import sys
import urllib.error
import urllib.request

API = "http://127.0.0.1:8420/api/projects/import"


def main() -> int:
    failed = 0
    args = sys.argv[1:]
    mode = "copy" if "--copy" in args else "link"
    for folder in [a for a in args if a != "--copy"]:
        req = urllib.request.Request(
            API,
            data=json.dumps({"path": folder, "mode": mode}).encode(),
            headers={"content-type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req) as res:
                body = json.load(res)
                p = body["project"]
                state = "added" if body["created"] else "known"
                print(f"{state:5} {p['id']:44} {p['engine']:11} renders={p['renderCount']:<3} duration={p['duration']}")
        except urllib.error.HTTPError as e:
            failed += 1
            print(f"error {folder}: {e.code} {e.read().decode()}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
