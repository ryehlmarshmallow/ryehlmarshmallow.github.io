"""Extract HSK 3.0 vocabulary from the source workbook into a web-friendly JSON file.

Usage:
    uv run python tools/extract_vocabulary.py
    uv run python tools/extract_vocabulary.py --input "TỪ VỰNG HSK 3.0.xlsx" --output data/hsk-vocabulary.json

The workbook has one sheet per level. Column order differs between sheets, so the
header row is detected by name instead of relying on fixed positions.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT = ROOT / "TỪ VỰNG HSK 3.0.xlsx"
DEFAULT_OUTPUT = ROOT / "data" / "hsk-vocabulary.json"

SHEETS = [
    (1, "HSK1 3.0", "HSK 1"),
    (2, "HSK2 3.0", "HSK 2"),
    (3, "HSK3 3.0", "HSK 3"),
]

HANZI_HEADERS = ("hán tự", "han tu", "hanzi", "chữ hán")
MEANING_HEADERS = ("nghĩa", "meaning")
PINYIN_HEADERS = ("pinyin",)
EXAMPLE_HEADERS = ("ví dụ", "vi du", "example")

# Latin letters and every tone-marked vowel used in Hanyu Pinyin.
PINYIN_LETTER = (
    "a-z"
    "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹ"
    "ĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛÜŃŇǸ"
)
PINYIN_SPACE_RE = re.compile(rf"(?<=[{PINYIN_LETTER}])\s+(?=[{PINYIN_LETTER}])")
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")


@dataclass(frozen=True)
class Word:
    id: str
    lesson: int
    hanzi: str
    pinyin: str
    meaning: str
    example: str | None
    writing: list[str]


def normalize_text(value: object) -> str:
    """Return NFC text with collapsed whitespace."""
    if value is None:
        return ""
    text = unicodedata.normalize("NFC", str(value))
    text = text.replace("\u00a0", " ").replace("\u200b", "")
    return re.sub(r"\s+", " ", text).strip()


def clean_hanzi(value: object) -> str:
    text = normalize_text(value)
    text = re.sub(r"\s*\.\.\.\s*", "…", text)
    text = re.sub(r"\s+([（(])", r"\1", text)
    return text.strip()


def clean_pinyin(value: object) -> str:
    text = normalize_text(value)
    text = re.sub(r"\s*\.\.\.\s*", "…", text)
    # The HSK 3 sheet writes syllables apart ("yǐ wèi"); standard word pinyin is
    # written together ("yǐwèi"). Keep separators around slashes and parentheses.
    text = PINYIN_SPACE_RE.sub("", text)
    text = re.sub(r"\s*…\s*", "…", text)
    text = re.sub(r"\s*/\s*", " / ", text)
    text = re.sub(r"\s*([()])\s*", r"\1", text)
    return text.strip()


def clean_meaning(value: object) -> str:
    text = normalize_text(value)
    return re.sub(r"\s*/\s*", " / ", text)


def writing_characters(hanzi: str) -> list[str]:
    """Characters to train in Hanzi Writer, dropping parentheticals and ellipses."""
    base = re.split(r"[（(…]", hanzi, maxsplit=1)[0]
    chars = CJK_RE.findall(base)
    return chars


def detect_columns(ws) -> dict[str, int]:
    """Locate the header row and map semantic column names to indexes."""
    header_row = 1
    headers: dict[str, int] = {}
    for row_idx in range(1, min(ws.max_row, 6) + 1):
        row = [normalize_text(cell.value).lower() for cell in ws[row_idx]]
        found = {}
        for col_idx, name in enumerate(row):
            if not name:
                continue
            if any(name == h for h in HANZI_HEADERS):
                found["hanzi"] = col_idx
            elif any(name == h for h in MEANING_HEADERS):
                found["meaning"] = col_idx
            elif any(name == h for h in PINYIN_HEADERS):
                found["pinyin"] = col_idx
            elif any(name == h for h in EXAMPLE_HEADERS):
                found["example"] = col_idx
        if {"hanzi", "meaning", "pinyin"} <= found.keys():
            header_row = row_idx
            headers = found
            break
    if not headers:
        raise ValueError(f"Could not find the HSK header row in sheet {ws.title!r}.")

    # Lesson numbers live in a column whose header is unusable ("Cột 1"/"Cột 2").
    lesson_col = None
    for col_idx in range(ws.max_column):
        if col_idx in headers.values():
            continue
        hits = 0
        for row in ws.iter_rows(min_row=header_row + 1, max_col=col_idx + 1, values_only=True):
            if re.match(r"^bài\s*\d+", normalize_text(row[col_idx]).lower()):
                hits += 1
        if hits >= 3:
            lesson_col = col_idx
            break
    if lesson_col is None:
        raise ValueError(f"Could not find the lesson column in sheet {ws.title!r}.")

    headers["lesson"] = lesson_col
    headers["headerRow"] = header_row
    return headers


def extract_level(ws, level: int, label: str) -> dict:
    cols = detect_columns(ws)
    words: list[Word] = []
    lesson_counts: dict[int, int] = {}
    used_ids: set[str] = set()
    skipped = 0

    for row in ws.iter_rows(min_row=cols["headerRow"] + 1, values_only=True):
        hanzi = clean_hanzi(row[cols["hanzi"]] if cols["hanzi"] < len(row) else None)
        if not hanzi:
            continue

        raw_lesson = normalize_text(
            row[cols["lesson"]] if cols["lesson"] < len(row) else None
        )
        match = re.search(r"(\d+)", raw_lesson)
        if not match:
            skipped += 1
            continue
        lesson = int(match.group(1))

        meaning = clean_meaning(
            row[cols["meaning"]] if cols["meaning"] < len(row) else None
        )
        pinyin = clean_pinyin(
            row[cols["pinyin"]] if cols["pinyin"] < len(row) else None
        )
        example = None
        if "example" in cols and cols["example"] < len(row):
            example = normalize_text(row[cols["example"]]) or None

        writing = writing_characters(hanzi)
        if not writing:
            skipped += 1
            continue

        lesson_counts[lesson] = lesson_counts.get(lesson, 0) + 1
        digest = hashlib.sha1(
            f"{hanzi}\u0000{pinyin}\u0000{meaning}".encode("utf-8")
        ).hexdigest()[:10]
        base_id = f"hsk{level}-b{lesson:02d}-{digest}"
        word_id = base_id
        suffix = 2
        while word_id in used_ids:
            word_id = f"{base_id}-{suffix}"
            suffix += 1
        used_ids.add(word_id)
        words.append(
            Word(
                id=word_id,
                lesson=lesson,
                hanzi=hanzi,
                pinyin=pinyin,
                meaning=meaning,
                example=example,
                writing=writing,
            )
        )

    if skipped:
        print(f"  warning: skipped {skipped} row(s) without a lesson or usable hanzi")

    lessons = []
    for number in sorted(lesson_counts):
        lessons.append(
            {
                "number": number,
                "label": f"Bài {number}",
                "wordCount": lesson_counts[number],
            }
        )

    return {
        "id": level,
        "label": label,
        "lessonCount": len(lessons),
        "wordCount": len(words),
        "lessons": lessons,
        "words": [
            {
                "id": w.id,
                "lesson": w.lesson,
                "hanzi": w.hanzi,
                "pinyin": w.pinyin,
                "meaning": w.meaning,
                **({"example": w.example} if w.example else {}),
                "writing": w.writing,
            }
            for w in words
        ],
    }


def validate(payload: dict) -> list[str]:
    problems: list[str] = []
    total = 0
    for level in payload["levels"]:
        total += level["wordCount"]
        if level["wordCount"] == 0:
            problems.append(f"{level['label']} has no words")
        lesson_numbers = [lesson["number"] for lesson in level["lessons"]]
        expected = list(range(1, len(lesson_numbers) + 1))
        if lesson_numbers != expected:
            problems.append(
                f"{level['label']} lessons are not contiguous: {lesson_numbers}"
            )
        ids = set()
        for word in level["words"]:
            if word["id"] in ids:
                problems.append(f"duplicate id {word['id']}")
            ids.add(word["id"])
            if not word["hanzi"] or not word["pinyin"] or not word["meaning"]:
                problems.append(f"{word['id']} is missing a field")
            if not word["writing"]:
                problems.append(f"{word['id']} has no writing characters")
            for char in word["writing"]:
                if not CJK_RE.fullmatch(char):
                    problems.append(f"{word['id']} has non-CJK writing char {char!r}")
    if total < 900:
        problems.append(f"unexpectedly low total word count: {total}")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    input_path: Path = args.input
    output_path: Path = args.output
    if not input_path.exists():
        print(f"error: input workbook not found: {input_path}", file=sys.stderr)
        return 1

    workbook = load_workbook(input_path, data_only=True)
    missing = [sheet for _, sheet, _ in SHEETS if sheet not in workbook.sheetnames]
    if missing:
        print(f"error: missing sheet(s): {', '.join(missing)}", file=sys.stderr)
        return 1

    levels = []
    for level, sheet_name, label in SHEETS:
        print(f"reading {sheet_name} -> {label}")
        levels.append(extract_level(workbook[sheet_name], level, label))

    payload = {
        "version": 1,
        "source": input_path.name,
        "generatedAt": date.fromtimestamp(input_path.stat().st_mtime).isoformat(),
        "levels": levels,
    }

    problems = validate(payload)
    if problems:
        print("\nvalidation failed:", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 1

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print()
    for level in levels:
        print(
            f"{level['label']}: {level['wordCount']} words, "
            f"{level['lessonCount']} lessons"
        )
    try:
        shown_path = output_path.resolve().relative_to(ROOT)
    except ValueError:
        shown_path = output_path
    print(f"wrote {shown_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
