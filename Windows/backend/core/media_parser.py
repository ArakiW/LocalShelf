#!/usr/bin/env python3
"""
Windows/backend/core/media_parser.py

Media Parser & Integrated Cinema Engine for LocalShelf Windows.
Parses:
1. Video edition metadata (Director's Cut, Theatrical Cut, 4K UHD, Dolby Vision, Atmos).
2. Kodi-compatible .nfo XML metadata with XXE entity resolution disabled (ADR-003).
3. Local .srt / .ass subtitle dialogues with exact timestamp synchronization.
4. TV / anime episode naming (S01E02, 1x02, 第03话, [Group] Show - 03).
"""

import logging
import os
import re
import xml.etree.ElementTree as ET
from typing import List, Dict, Optional

logger = logging.getLogger(__name__)
MAX_TEXT_READ_BYTES = 25 * 1024 * 1024
_DTD_ENTITY_RE = re.compile(r"<!\s*(?:doctype|entity)\b", re.IGNORECASE)

class MediaParser:
    EDITION_PATTERNS = [
        (r"(?i)\b(director'?s?\s*cut|dc)\b", "Director's Cut"),
        (r"(?i)\b(theatrical\s*cut|theatrical)\b", "Theatrical Cut"),
        (r"(?i)\b(extended\s*cut|extended)\b", "Extended Cut"),
        (r"(?i)\b(imax)\b", "IMAX Edition"),
        (r"(?i)\b(remux)\b", "Remux"),
        (r"(?i)\b(unrated)\b", "Unrated Cut")
    ]

    VIDEO_QUALITIES = [
        (r"(?i)\b(2160p|4k\s*uhd|4k|uhd)\b", "4K UHD"),
        (r"(?i)\b(1080p|fhd)\b", "1080p FHD"),
        (r"(?i)\b(720p)\b", "720p HD")
    ]

    HDR_FORMATS = [
        (r"(?i)\b(dolby\s*vision|dovi|dv)\b", "Dolby Vision"),
        (r"(?i)(\bhdr10\+|\bhdr10plus\b)", "HDR10+"),
        (r"(?i)\b(hdr10|hdr)\b", "HDR10")
    ]

    AUDIO_FORMATS = [
        (r"(?i)\b(truehd\s*atmos|atmos)\b", "Dolby Atmos"),
        (r"(?i)\b(truehd)\b", "Dolby TrueHD"),
        (r"(?i)\b(dts-hd\s*ma|dts-hd)\b", "DTS-HD MA"),
        (r"(?i)\b(dts)\b", "DTS"),
        (r"(?i)\b(flac)\b", "FLAC"),
        (r"(?i)\b(eac3|ddp)\b", "Dolby Digital Plus"),
        (r"(?i)\b(ac3|dd5\.1)\b", "Dolby Digital 5.1"),
        (r"(?i)\b(aac)\b", "AAC")
    ]

    EPISODE_PATTERNS = [
        re.compile(r"(?i)\bS(\d{1,2})[ ._-]?E(\d{1,4})\b"),
        re.compile(r"(?i)\b(\d{1,2})x(\d{2,3})\b"),
        re.compile(r"第\s*(\d{1,4})\s*[话話集]"),
        re.compile(r"(?i)\b(?:EP|E)[ ._-]?(\d{1,4})\b"),
        re.compile(r"\[(\d{1,4})(?:v\d)?\]"),
        re.compile(r"\s-\s(\d{1,4})(?:v\d)?(?=\s|\[|\(|$)"),
    ]

    def parse_filename_metadata(self, filename: str) -> Dict:
        name_clean = os.path.splitext(os.path.basename(filename))[0]
        # Treat dots/underscores as separators so \b boundaries work on scene-style names
        spaced = re.sub(r"[._]", " ", name_clean)

        editions = []
        for pat, label in self.EDITION_PATTERNS:
            if re.search(pat, spaced):
                editions.append(label)
        edition = editions[0] if editions else "Theatrical Cut"

        quality = "1080p"
        for pat, label in self.VIDEO_QUALITIES:
            if re.search(pat, spaced):
                quality = label
                break

        hdr = None
        for pat, label in self.HDR_FORMATS:
            if re.search(pat, spaced):
                hdr = label
                break

        audio = None
        for pat, label in self.AUDIO_FORMATS:
            if re.search(pat, spaced):
                audio = label
                break

        # Year detection
        year_match = re.search(r'\b(19\d\d|20\d\d)\b', spaced)
        year = int(year_match.group(1)) if year_match else None

        # Clean display title: everything before the year or the first technical tag
        title = re.sub(r'\[.*?\]', ' ', spaced)
        if year_match:
            cut = re.search(r'[\(\[]?\b' + str(year) + r'\b', title)
            if cut and cut.start() > 0:
                title = title[:cut.start()]
        title = re.sub(r'\(.*?\)', '', title)
        title = re.sub(r'(?i)\b(2160p|1080p|720p|4k|uhd|hdr|remux|bluray|blu-ray|web-?dl|webrip|x264|x265|h264|h265|hevc|aac|dts|truehd|atmos|imax|extended|unrated|director\'?s cut|theatrical)\b.*$', '', title)
        title = re.sub(r'\s+', ' ', title).strip(" -")

        return {
            "title": title or name_clean,
            "edition": edition,
            "quality": quality,
            "hdr": hdr,
            "audio": audio,
            "year": year
        }

    def parse_kodi_nfo(self, nfo_path: str) -> Dict:
        """
        Parses Kodi movie.nfo or <stem>.nfo XML with entity resolution disabled.
        """
        result = {"title": None, "plot": None, "year": None, "rating": None, "director": None,
                  "directors": [], "genres": [], "studios": [], "credits": [], "actors": [],
                  "originalTitle": None, "edition": None, "tagline": None}
        if not os.path.exists(nfo_path):
            return result
        try:
            raw = self.read_text(nfo_path)
            # ADR-003: refuse documents that declare a DTD/entities (case-insensitive)
            if _DTD_ENTITY_RE.search(raw):
                return result
            # Some scrapers append a URL line after the XML document
            end = raw.rfind(">")
            root = ET.fromstring(raw[:end + 1] if end >= 0 else raw)

            title_elem = root.find("title")
            if title_elem is not None and title_elem.text:
                result["title"] = title_elem.text.strip()

            plot_elem = root.find("plot")
            if plot_elem is not None and plot_elem.text:
                result["plot"] = plot_elem.text.strip()

            year_elem = root.find("year")
            if year_elem is not None and year_elem.text:
                try:
                    result["year"] = int(year_elem.text.strip()[:4])
                except ValueError:
                    pass

            rating_elem = root.find("rating")
            if rating_elem is None:
                rating_elem = root.find("ratings/rating/value")
            if rating_elem is not None and rating_elem.text:
                try:
                    result["rating"] = float(rating_elem.text.strip())
                except ValueError:
                    pass

            director_elem = root.find("director")
            if director_elem is not None and director_elem.text:
                result["director"] = director_elem.text.strip()

            def texts(tag):
                return [e.text.strip() for e in root.findall(tag) if e.text and e.text.strip()]

            result["directors"] = texts("director")
            result["genres"] = texts("genre")
            result["studios"] = texts("studio")
            result["credits"] = texts("credits")
            result["originalTitle"] = (texts("originaltitle") or [None])[0]
            result["edition"] = (texts("edition") or [None])[0]
            result["tagline"] = (texts("tagline") or [None])[0]
            result["actors"] = [
                (a.findtext("name") or "").strip() for a in root.findall("actor") if (a.findtext("name") or "").strip()
            ][:8]

        except Exception as exc:
            logger.debug("Failed to parse Kodi NFO %s: %s", nfo_path, exc)
        return result

    def parse_srt_subtitles(self, srt_path: str) -> List[Dict]:
        """Parses .srt subtitle cues into timestamps and text."""
        cues = []
        if not os.path.exists(srt_path):
            return cues
        try:
            content = self.read_text(srt_path).replace("\r\r\n", "\n").replace("\r\n", "\n").replace("\r", "\n")

            blocks = re.split(r'\n\s*\n', content.strip())
            for block in blocks:
                lines = block.strip().split('\n')
                # The cue index line is optional in many real-world files
                time_idx = next((i for i, l in enumerate(lines[:2]) if "-->" in l), None)
                if time_idx is None or len(lines) <= time_idx + 1:
                    continue
                time_match = re.search(
                    r'(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})', lines[time_idx])
                if not time_match:
                    continue
                h, m, s, ms = map(int, time_match.groups()[:4])
                h2, m2, s2, ms2 = map(int, time_match.groups()[4:])
                start_sec = h * 3600 + m * 60 + s + ms / 1000.0
                end_sec = h2 * 3600 + m2 * 60 + s2 + ms2 / 1000.0
                text = " ".join([l.strip() for l in lines[time_idx + 1:]])
                # Remove formatting tags <i>, <b>, {\an8}
                clean_text = re.sub(r'<[^>]+>|\{[^}]*\}', '', text).strip()
                if clean_text:
                    cues.append({
                        "timestampSeconds": start_sec,
                        "endSeconds": end_sec,
                        "timestampDisplay": f"{h:02d}:{m:02d}:{s:02d}",
                        "text": clean_text
                    })
        except Exception as exc:
            logger.debug("Failed to parse SRT %s: %s", srt_path, exc)
        return cues

    def parse_ass_subtitles(self, ass_path: str) -> List[Dict]:
        """Parses SSA/ASS Dialogue events into cues (override tags stripped)."""
        cues = []
        if not os.path.exists(ass_path):
            return cues
        try:
            content = self.read_text(ass_path)
            fmt = None
            in_events = False
            for line in content.splitlines():
                stripped = line.strip()
                if stripped.startswith("["):
                    in_events = stripped.lower() == "[events]"
                    continue
                if not in_events:
                    continue
                if stripped.lower().startswith("format:"):
                    fmt = [f.strip().lower() for f in stripped[7:].split(",")]
                    continue
                if not stripped.lower().startswith("dialogue:") or not fmt:
                    continue
                parts = stripped[9:].split(",", len(fmt) - 1)
                if len(parts) < len(fmt):
                    continue
                fields = dict(zip(fmt, parts))
                start = self._ass_time(fields.get("start", ""))
                end = self._ass_time(fields.get("end", ""))
                text = fields.get("text", "")
                text = re.sub(r"\{[^}]*\}", "", text)
                text = text.replace("\\N", " ").replace("\\n", " ").replace("\\h", " ").strip()
                if start is None or not text:
                    continue
                h, rem = divmod(int(start), 3600)
                m, s = divmod(rem, 60)
                cues.append({
                    "timestampSeconds": start,
                    "endSeconds": end if end is not None else start,
                    "timestampDisplay": f"{h:02d}:{m:02d}:{s:02d}",
                    "text": text,
                })
        except Exception as exc:
            logger.debug("Failed to parse ASS %s: %s", ass_path, exc)
        cues.sort(key=lambda c: c["timestampSeconds"])
        # Karaoke/typesetting tracks often repeat the same line many times
        deduped = []
        for c in cues:
            if deduped and deduped[-1]["text"] == c["text"] and abs(deduped[-1]["timestampSeconds"] - c["timestampSeconds"]) < 1.0:
                continue
            deduped.append(c)
        return deduped

    @staticmethod
    def _ass_time(value: str) -> Optional[float]:
        m = re.match(r"\s*(\d+):(\d{2}):(\d{2})[.:](\d{1,3})", value)
        if not m:
            return None
        h, mi, s, frac = m.groups()
        return int(h) * 3600 + int(mi) * 60 + int(s) + int(frac) / (10 ** len(frac))

    def parse_subtitles(self, path: str) -> List[Dict]:
        ext = os.path.splitext(path)[1].lower()
        if ext in (".ass", ".ssa"):
            return self.parse_ass_subtitles(path)
        if ext == ".srt":
            return self.parse_srt_subtitles(path)
        return []

    @staticmethod
    def read_text(path: str, max_bytes: int = MAX_TEXT_READ_BYTES) -> str:
        """Reads subtitle/NFO text (capped at max_bytes), trying CJK encodings cleanly."""
        with open(path, "rb") as f:
            raw = f.read(max_bytes)
        if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
            return raw.decode("utf-16", errors="ignore")
        for enc in ("utf-8-sig", "gb18030", "big5", "shift_jis"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="ignore")

    def detect_episode(self, filename: str) -> Optional[Dict]:
        """
        Detects TV/anime episode naming. Returns {season, episode, seriesHint} or None for films.
        seriesHint is the filename text preceding the episode marker (leading [Group] tag removed).
        """
        stem = os.path.splitext(os.path.basename(filename))[0]
        for idx, pat in enumerate(self.EPISODE_PATTERNS):
            m = pat.search(stem)
            if not m:
                continue
            if idx in (0, 1):
                season, episode = int(m.group(1)), int(m.group(2))
            else:
                season, episode = None, int(m.group(1))
                # Bracketed / dashed numbers that look like years or resolutions are not episodes
                if episode >= 1900 or episode in (264, 265, 480, 576, 720, 1080, 2160):
                    continue
            hint = stem[:m.start()]
            hint = re.sub(r"^\s*\[[^\]]*\]\s*", "", hint)
            hint = re.sub(r"[._]", " ", hint)
            hint = re.sub(r"\s+", " ", hint).strip(" -[(")
            return {"season": season, "episode": episode, "seriesHint": hint}
        return None
