import os
import re
from difflib import SequenceMatcher

import cv2
import numpy as np

csv_path = os.path.join("output", "ocr_results", "plate_results.csv")

# -----------------------------------
# TUNABLE PARAMETERS
# -----------------------------------
TARGET_PLATE_HEIGHT = 128          # upscale small crops to this height
MAX_PLATE_HEIGHT = 160             # never keep crops taller than this
FAST_PATH_MIN_SCORE = 60           # strong registration format score
FAST_PATH_MIN_CONFIDENCE = 0.55    # confident enough to skip preprocessing
PROVINCE_FUZZY_MIN_LEN = 5         # only fuzzy-match reasonably long tokens
PROVINCE_FUZZY_MIN_RATIO = 0.85    # similarity threshold for fuzzy province match
PROVINCE_CONTAINMENT_MIN_LEN = 4   # shortest alias allowed to match inside a glued token
MAX_FRAGMENTS_FOR_SUBSETS = 12     # guard against 2**n blow-up

# Province / region aliases. No unwanted brand or city list is hardcoded here:
# this dictionary only describes the provinces/regions we intentionally support.
PROVINCE_DICTIONARY = {
    "Sindh": ["SINDH", "SIND"],
    "Punjab": ["PUNJAB", "PANJAB"],
    "Khyber Pakhtunkhwa": ["KHYBER PAKHTUNKHWA", "KHYBER", "PAKHTUNKHWA", "KPK", "KP", "NWFP", "SARHAD"],
    "Balochistan": ["BALOCHISTAN", "BALUCHISTAN", "BALOCH"],
    "Islamabad": ["ISLAMABAD", "ICT", "ISB"],
    "Gilgit-Baltistan": ["GILGIT BALTISTAN", "GILGIT", "BALTISTAN", "GB"],
    "Azad Jammu and Kashmir (AJK)": ["AZAD JAMMU KASHMIR", "AZAD KASHMIR", "KASHMIR", "AJK"],
}

# Valid Pakistani registration layouts, from most to least common.
# Each entry maps a compiled pattern to a plausibility score.
_PLATE_PATTERNS = [
    (re.compile(r"^[A-Z]{2,4}\d{1,4}$"), 100),      # ABC-1234
    (re.compile(r"^[A-Z]{2,4}\d{1,4}[A-Z]$"), 90),  # ABC-1234X
    (re.compile(r"^\d{1,4}[A-Z]{2,4}$"), 70),       # 1234-AB (legacy)
    (re.compile(r"^[A-Z]{1,4}\d{1,5}$"), 60),       # A-12345
    (re.compile(r"^\d{3,6}$"), 30),                 # digits only (weak)
]

_reader = None


def _get_reader():
    """Lazily create the PaddleOCR reader so importing this module stays cheap."""
    global _reader
    if _reader is None:
        from paddleocr import PaddleOCR

        print("Loading PaddleOCR...")
        _reader = PaddleOCR(lang="en", enable_mkldnn=False)
        print("PaddleOCR loaded successfully.\n")
    return _reader


# -----------------------------------
# TEXT HELPERS
# -----------------------------------
def clean_plate_text(text):
    """Upper-case and keep only A-Z / 0-9 characters."""
    return re.sub(r"[^A-Z0-9]", "", str(text).upper())


def _split_tokens(text):
    """Return upper-case alphabetic/alphanumeric tokens from a raw OCR line."""
    return [t for t in re.split(r"[^A-Z0-9]+", str(text).upper()) if t]


# -----------------------------------
# PROVINCE / REGION DETECTION
# -----------------------------------
def _region_alias_tokens(min_len=1):
    """Return cleaned region aliases from the supported dictionary.

    Only the supported province/region dictionary is used here - no brand or
    city list is involved.
    """
    tokens = set()
    for aliases in PROVINCE_DICTIONARY.values():
        for alias in aliases:
            cleaned = clean_plate_text(alias)
            if len(cleaned) >= min_len:
                tokens.add(cleaned)
    return tokens


def detect_province(raw_lines):
    """Return the supported province/region for the given raw OCR lines, else None."""
    if not raw_lines:
        return None

    candidates = []
    for line in raw_lines:
        if not line or not isinstance(line, str):
            continue
        for token in _split_tokens(line):
            candidates.append(token)

    # 1) exact alias match first
    for candidate in candidates:
        for province, aliases in PROVINCE_DICTIONARY.items():
            if candidate in aliases:
                return province

    # 2) Attached aliases are accepted only when the rest of the text is a
    #    valid registration. A whole valid registration is never interpreted as
    #    a province-plus-plate collision.
    for candidate in candidates:
        province = _detect_attached_province(candidate)
        if province:
            return province

    # 3) fuzzy match on complete OCR tokens only, with a margin requirement.
    # Arbitrary substring matching is intentionally not used.
    scores = {}
    for candidate in candidates:
        if len(candidate) < PROVINCE_FUZZY_MIN_LEN:
            continue
        for province, aliases in PROVINCE_DICTIONARY.items():
            for alias in aliases:
                if len(alias) < PROVINCE_FUZZY_MIN_LEN:
                    continue
                if abs(len(candidate) - len(alias)) > 2:
                    continue
                ratio = SequenceMatcher(None, candidate, alias).ratio()
                if ratio >= PROVINCE_FUZZY_MIN_RATIO:
                    scores[province] = max(scores.get(province, 0.0), ratio)

    if not scores:
        return None

    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    top_province, top_score = ranked[0]
    if len(ranked) > 1 and (top_score - ranked[1][1]) <= 0.03:
        return None
    return top_province


def _detect_attached_province(candidate):
    """Detect a province attached to a registration, without mutating it."""
    cleaned = clean_plate_text(candidate)
    if not cleaned or registration_score(cleaned) > 0:
        return None

    exact_matches = []
    for province, aliases in PROVINCE_DICTIONARY.items():
        for alias in aliases:
            cleaned_alias = clean_plate_text(alias)
            if len(cleaned_alias) < PROVINCE_CONTAINMENT_MIN_LEN:
                continue
            if cleaned.startswith(cleaned_alias):
                remainder = cleaned[len(cleaned_alias):]
            elif cleaned.endswith(cleaned_alias):
                remainder = cleaned[:-len(cleaned_alias)]
            else:
                continue
            if registration_score(remainder) > 0:
                exact_matches.append((province, len(cleaned_alias)))

    if exact_matches:
        exact_matches.sort(key=lambda item: item[1], reverse=True)
        top_province, top_len = exact_matches[0]
        if (
            len(exact_matches) > 1
            and exact_matches[1][1] == top_len
            and exact_matches[1][0] != top_province
        ):
            return None
        return top_province

    fuzzy_scores = {}
    for split in range(1, len(cleaned)):
        left = cleaned[:split]
        right = cleaned[split:]
        for plate_candidate, province_candidate in ((left, right), (right, left)):
            if registration_score(plate_candidate) <= 0:
                continue
            if len(province_candidate) < PROVINCE_FUZZY_MIN_LEN:
                continue
            for province, aliases in PROVINCE_DICTIONARY.items():
                for alias in aliases:
                    cleaned_alias = clean_plate_text(alias)
                    if len(cleaned_alias) < PROVINCE_FUZZY_MIN_LEN:
                        continue
                    ratio = SequenceMatcher(None, province_candidate, cleaned_alias).ratio()
                    if ratio >= PROVINCE_FUZZY_MIN_RATIO:
                        fuzzy_scores[province] = max(fuzzy_scores.get(province, 0.0), ratio)

    if not fuzzy_scores:
        return None
    ranked = sorted(fuzzy_scores.items(), key=lambda item: item[1], reverse=True)
    top_province, top_score = ranked[0]
    if len(ranked) > 1 and (top_score - ranked[1][1]) <= 0.03:
        return None
    return top_province


def remove_province_from_plate(plate_number, province, raw_lines=None):
    """Strip a province only when a strong registration remains."""
    if not plate_number or not province:
        return plate_number

    cleaned = clean_plate_text(plate_number)
    if registration_score(cleaned) > 0:
        return cleaned

    aliases = [
        clean_plate_text(alias)
        for alias in PROVINCE_DICTIONARY.get(province, [])
    ]
    for alias in sorted(aliases, key=len, reverse=True):
        if len(alias) < PROVINCE_CONTAINMENT_MIN_LEN:
            continue
        if cleaned.startswith(alias):
            remainder = cleaned[len(alias):]
        elif cleaned.endswith(alias):
            remainder = cleaned[:-len(alias)]
        else:
            continue
        if registration_score(remainder) >= FAST_PATH_MIN_SCORE:
            return remainder
        return cleaned

    for split in range(1, len(cleaned)):
        left = cleaned[:split]
        right = cleaned[split:]
        for plate_candidate, province_candidate in ((left, right), (right, left)):
            if registration_score(plate_candidate) < FAST_PATH_MIN_SCORE:
                continue
            if len(province_candidate) < PROVINCE_FUZZY_MIN_LEN:
                continue
            for alias in aliases:
                if len(alias) < PROVINCE_FUZZY_MIN_LEN:
                    continue
                ratio = SequenceMatcher(None, province_candidate, alias).ratio()
                if ratio >= PROVINCE_FUZZY_MIN_RATIO:
                    return plate_candidate

    return cleaned


# -----------------------------------
# REGISTRATION FORMAT SCORING
# -----------------------------------
def registration_score(text):
    """Score how much a cleaned string looks like a valid Pakistani registration."""
    text = clean_plate_text(text)
    if not text:
        return 0
    if not any(char.isdigit() for char in text):
        return 0  # pure letters are never a registration number
    best = 0
    for pattern, score in _PLATE_PATTERNS:
        if pattern.match(text):
            best = max(best, score)
    return best


def extract_registration(text):
    """Return the strongest valid registration substring from OCR text."""
    cleaned = clean_plate_text(text)
    if registration_score(cleaned) > 0:
        return cleaned

    province = detect_province([cleaned])
    if province:
        stripped = remove_province_from_plate(cleaned, province, [cleaned])
        if stripped != cleaned:
            return stripped
        return ""

    best_text, best_score = "", 0
    length = len(cleaned)
    for start in range(length):
        for end in range(start + 1, length + 1):
            candidate = cleaned[start:end]
            score = registration_score(candidate)
            if score < FAST_PATH_MIN_SCORE:
                continue
            if score > best_score or (
                score == best_score
                and score > 0
                and len(candidate) > len(best_text)
            ):
                best_text, best_score = candidate, score
    return best_text


def finalize_plate(plate_text, province, raw_lines=None):
    """Turn raw OCR text into a registration number without province mutation."""
    cleaned = clean_plate_text(plate_text)
    if registration_score(cleaned) > 0:
        return cleaned

    province = province or detect_province([cleaned])
    if province:
        stripped = remove_province_from_plate(cleaned, province, [cleaned])
        if stripped != cleaned:
            return stripped
        return ""

    return extract_registration(cleaned)


# -----------------------------------
# IMAGE PREPROCESSING
# -----------------------------------
def preprocess_plate_image(image):
    """Upscale small crops and enhance them for OCR without distorting characters.

    Steps: grayscale -> resize to a target height -> light denoise -> CLAHE
    contrast -> gentle sharpen -> padding. Returns a 3-channel BGR image so the
    OCR reader can consume it directly.
    """
    if image is None:
        return None

    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    height = gray.shape[0]
    if height == 0:
        return image

    if height < TARGET_PLATE_HEIGHT:
        scale = TARGET_PLATE_HEIGHT / float(height)
        gray = cv2.resize(
            gray,
            (int(round(gray.shape[1] * scale)), TARGET_PLATE_HEIGHT),
            interpolation=cv2.INTER_CUBIC,
        )
    elif height > MAX_PLATE_HEIGHT:
        scale = MAX_PLATE_HEIGHT / float(height)
        gray = cv2.resize(
            gray,
            (int(round(gray.shape[1] * scale)), MAX_PLATE_HEIGHT),
            interpolation=cv2.INTER_AREA,
        )

    gray = cv2.bilateralFilter(gray, 5, 50, 50)

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    gray = clahe.apply(gray)

    blurred = cv2.GaussianBlur(gray, (0, 0), 3)
    gray = cv2.addWeighted(gray, 1.5, blurred, -0.5, 0)

    pad = max(8, int(round(0.08 * gray.shape[0])))
    gray = cv2.copyMakeBorder(gray, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=255)

    return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)


# -----------------------------------
# LINE ISOLATION
# -----------------------------------
def _y_overlaps(box_a, box_b, tolerance=1):
    return not (box_a[3] < box_b[1] - tolerance or box_a[1] > box_b[3] + tolerance)


def _group_lines(fragments):
    """Group OCR fragments into visual text lines using vertical overlap."""
    if not fragments:
        return []

    order = sorted(range(len(fragments)), key=lambda i: fragments[i]["box"][1] + fragments[i]["box"][3])
    groups = []
    for index in order:
        fragment = fragments[index]
        for group in groups:
            if any(_y_overlaps(fragment["box"], fragments[member]["box"]) for member in group):
                group.append(index)
                break
        else:
            groups.append([index])

    # keep the original reading order inside each line
    return [[fragments[i] for i in sorted(group)] for group in groups]


def _best_fragment_subset(fragments):
    """Pick the subset of fragments whose concatenation is the best valid plate."""
    count = len(fragments)
    if count == 0:
        return None

    if count > MAX_FRAGMENTS_FOR_SUBSETS:
        text = "".join(clean_plate_text(fragment["text"]) for fragment in fragments)
        score = registration_score(text)
        if score <= 0:
            return None
        confidence = sum(fragment["conf"] for fragment in fragments) / count
        return text, score, confidence

    best = None
    for mask in range(1, 1 << count):
        chosen = [fragments[i] for i in range(count) if mask & (1 << i)]
        text = "".join(clean_plate_text(fragment["text"]) for fragment in chosen)
        score = registration_score(text)
        if score <= 0:
            continue
        confidence = sum(fragment["conf"] for fragment in chosen) / len(chosen)
        key = (score, len(text), confidence)
        if best is None or key > best[0]:
            best = (key, text, score, confidence)

    if best is None:
        return None
    return best[1], best[2], best[3]


# -----------------------------------
# OCR -> ANALYSIS
# -----------------------------------
def _run_ocr_variant(image):
    """Run OCR on one image and analyse the fragments into a plate candidate."""
    reader = _get_reader()
    results = reader.predict(image)

    fragments = []
    raw_texts = []
    for result in results:
        res = result.json["res"]
        texts = res.get("rec_texts", [])
        scores = res.get("rec_scores", [])
        boxes = res.get("rec_boxes", [])
        for text, confidence, box in zip(texts, scores, boxes):
            raw_texts.append(text)
            cleaned = clean_plate_text(text)
            if not cleaned:
                continue
            fragments.append(
                {
                    "text": text,
                    "cleaned": cleaned,
                    "conf": float(confidence),
                    "box": [int(v) for v in box],
                }
            )

    return _analyze_fragments(fragments, raw_texts)


def _analyze_fragments(fragments, raw_texts):
    """Separate the registration number from province / extra plate text.

    ``fragments`` are the individual OCR fragments (already cleaned) and
    ``raw_texts`` holds every raw text line read from the whole plate crop.
    Region detection deliberately uses ALL raw texts and runs before fragment
    selection, so it stays independent of whichever fragments end up forming the
    registration number.
    """
    lines = _group_lines(fragments)
    province = detect_province(raw_texts)

    best = None
    for line in lines:
        candidate = _best_fragment_subset(line)
        if candidate is None:
            continue
        text, score, confidence = candidate
        key = (score, len(text), confidence)
        if best is None or key > best[0]:
            best = (key, text, score, confidence)

    if best is not None:
        _, plate, _, confidence = best
    elif lines:
        # No fragment subset forms a valid plate: keep the most confident line
        # as a weak candidate so preprocessing can be compared against it.
        line = max(lines, key=lambda ln: sum(f["conf"] for f in ln) / len(ln))
        plate = "".join(fragment["cleaned"] for fragment in line)
        confidence = sum(fragment["conf"] for fragment in line) / len(line)
    else:
        plate, confidence = "", 0.0

    plate = finalize_plate(plate, province, raw_texts)

    return {
        "plate": plate,
        "score": registration_score(plate),
        "confidence": confidence,
        "province": province,
        "raw_texts": raw_texts,
    }


def _variant_key(analysis):
    return (analysis["score"], analysis["confidence"])


# -----------------------------------
# OCR FUNCTION
# -----------------------------------
def read_plate(plate_image_paths):
    ocr_records = []

    for plate_path in plate_image_paths:
        filename = os.path.basename(plate_path)
        image = cv2.imread(plate_path)
        if image is None:
            continue

        print(f"Processing: {filename}")

        original = _run_ocr_variant(image)
        chosen = original
        source = "original"

        needs_fallback = (
            original["score"] < FAST_PATH_MIN_SCORE
            or original["confidence"] < FAST_PATH_MIN_CONFIDENCE
        )
        if needs_fallback:
            processed = _run_ocr_variant(preprocess_plate_image(image))
            if _variant_key(processed) > _variant_key(original):
                chosen = processed
                source = "preprocessed"

        plate_number = chosen["plate"]
        province = chosen["province"] or original["province"]
        confidence = round(chosen["confidence"], 2)
        status = "Detected" if plate_number else "No text detected"

        print(f"  source={source} raw={original['raw_texts']}")
        print(f"  plate={plate_number!r} province={province!r} confidence={confidence}")

        ocr_records.append(
            {
                "image": filename,
                "plate_number": plate_number,
                "province": province,
                "confidence": confidence,
                "status": status,
                "source": source,
                "raw_texts": original["raw_texts"],
            }
        )

        print("-" * 50)

    print("\nOCR completed.")
    return csv_path, ocr_records
