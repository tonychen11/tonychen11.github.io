"""Publish an approved song request: adds it to data/setlist.json, which the Coda page reads.

    python tools/add_request.py "Baby" "Justin Bieber"
    python tools/add_request.py "River Flows in You" "Yiruma" --from "Sam"
    python tools/add_request.py "Baby" --played https://www.youtube.com/watch?v=...   (mark it played, with the video)

Then commit and push data/setlist.json for it to show on the live site.
"""
import argparse
import json
from pathlib import Path

FILE = Path(__file__).resolve().parent.parent / "data" / "setlist.json"


def main():
    parser = argparse.ArgumentParser(description="Add or update a song request on the Coda page.")
    parser.add_argument("song")
    parser.add_argument("artist", nargs="?", default="")
    parser.add_argument("--from", dest="sender", default="", help="who asked for it (optional)")
    parser.add_argument("--status", choices=["queued", "learning", "played"], default=None)
    parser.add_argument("--played", metavar="URL", default=None, help="mark as played and link the video (https)")
    args = parser.parse_args()

    data = json.loads(FILE.read_text(encoding="utf-8"))
    requests = data.setdefault("requests", [])
    # Same title and, when an artist is given, the same artist: two songs can share a title
    def same(r):
        if r.get("song", "").lower() != args.song.lower():
            return False
        return not args.artist or not r.get("artist") or r["artist"].lower() == args.artist.lower()

    entry = next((r for r in requests if same(r)), None)
    added = entry is None
    if added:
        entry = {"song": args.song, "status": "queued"}
        requests.append(entry)
    if args.artist:
        entry["artist"] = args.artist
    if args.sender:
        entry["from"] = args.sender
    if args.status:
        entry["status"] = args.status
    if args.played:
        if not args.played.startswith("https://"):
            parser.error("--played needs an https link")
        entry["status"] = "played"
        entry["link"] = args.played

    FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(("Added" if added else "Updated"), json.dumps(entry))  # ASCII-safe on any console


if __name__ == "__main__":
    main()
