"""Regression tests for the modular OCR post-processing helpers.

These tests only exercise the pure, model-free helpers in
``src/detection/ocr.py`` so they run fast and do not depend on the PaddleOCR
model or any specific plate-crop image. No expected OCR output for a particular
test image is hardcoded here.
"""

import os
import sys
import unittest

import numpy as np

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from src.detection.ocr import (  # noqa: E402
    TARGET_PLATE_HEIGHT,
    _analyze_fragments,
    _best_fragment_subset,
    _group_lines,
    clean_plate_text,
    detect_province,
    extract_registration,
    finalize_plate,
    preprocess_plate_image,
    registration_score,
    remove_province_from_plate,
)


class CleanPlateTextTests(unittest.TestCase):
    def test_strips_separators_and_lowercases(self):
        self.assertEqual(clean_plate_text("byc·899"), "BYC899")
        self.assertEqual(clean_plate_text("BTA-347"), "BTA347")
        self.assertEqual(clean_plate_text("  abc 123  "), "ABC123")

    def test_keeps_alphanumerics_only(self):
        self.assertEqual(clean_plate_text("LEF-3503 #@!"), "LEF3503")


class RegistrationScoreTests(unittest.TestCase):
    def test_valid_formats_score_above_zero(self):
        for plate in ("BYC899", "CKBC1695", "BTA347", "LEF3503", "ARC356", "BAT777"):
            self.assertGreater(registration_score(plate), 0, plate)

    def test_pure_letters_never_score(self):
        for text in ("YAMAHA", "ISLAMABAD", "PUNJAB"):
            self.assertEqual(registration_score(text), 0, text)

    def test_empty_scores_zero(self):
        self.assertEqual(registration_score(""), 0)
        self.assertEqual(registration_score("---"), 0)

    def test_standard_layout_outranks_word_with_digit(self):
        self.assertGreater(registration_score("BTA347"), registration_score("A1335"))


class ProvinceDetectionTests(unittest.TestCase):
    def test_all_supported_regions_detected(self):
        cases = [
            ("Sindh", ["SINDH"]),
            ("Punjab", ["PUNJAB"]),
            ("Khyber Pakhtunkhwa", ["KHYBER PAKHTUNKHWA"]),
            ("Khyber Pakhtunkhwa", ["KP"]),
            ("Balochistan", ["BALOCHISTAN"]),
            ("Islamabad", ["ICT"]),
            ("Gilgit-Baltistan", ["GILGIT"]),
            ("Azad Jammu and Kashmir (AJK)", ["AJK"]),
        ]
        for expected, lines in cases:
            self.assertEqual(detect_province(lines), expected, lines)

    def test_abbreviation_and_full_names_detected(self):
        self.assertEqual(detect_province(["KPK"]), "Khyber Pakhtunkhwa")
        self.assertEqual(detect_province(["KP"]), "Khyber Pakhtunkhwa")
        self.assertEqual(detect_province(["NWFP"]), "Khyber Pakhtunkhwa")
        self.assertEqual(detect_province(["GB"]), "Gilgit-Baltistan")

    def test_fuzzy_ocr_variant_detected(self):
        # A noisy OCR rendering of "ISLAMABAD" must still resolve to Islamabad.
        self.assertEqual(detect_province(["ICT-ISLAMAGAD"]), "Islamabad")

    def test_city_name_is_not_a_region(self):
        # Cities must not be mapped to a province/region by the OCR layer.
        for lines in (["KARACHI"], ["LAHORE"], ["QUETTA"], ["PESHAWAR"]):
            self.assertIsNone(detect_province(lines), lines)

    def test_unrelated_text_is_not_a_province(self):
        for lines in (["YAMAHA"], ["HONDA"], ["BYC·899"], [], ["SUZUKI"]):
            self.assertIsNone(detect_province(lines), lines)

    def test_attached_province_is_detected_without_containment(self):
        cases = [
            ("ABC123SINDH", "Sindh"),
            ("ABC123PUNJAB", "Punjab"),
            ("ABC123ISLAMABAD", "Islamabad"),
            ("SINDHABC123", "Sindh"),
            ("PUNJABABC123", "Punjab"),
            ("ISLAMABADABC123", "Islamabad"),
        ]
        for text, expected in cases:
            self.assertEqual(detect_province([text]), expected, text)

    def test_attached_ocr_variation_is_detected_when_reliable(self):
        self.assertEqual(detect_province(["ABC123ISLAMAGAD"]), "Islamabad")
        self.assertIsNone(detect_province(["ABC123PUNJAP"]))
        self.assertIsNone(detect_province(["ABC123KASHMEER"]))

    def test_valid_plate_alias_collision_is_not_a_province(self):
        for text in ("SIND123", "123SIND", "NWFP123", "123NWFP"):
            self.assertIsNone(detect_province([text]), text)

    def test_alias_substrings_are_not_province_false_positives(self):
        for text in (
            "PUNJABTEXT",
            "SINDHIKA",
            "KASHMIRVIEW",
            "GILGITBAZAAR",
            "BALOCHISTANXXX",
        ):
            self.assertIsNone(detect_province([text]), text)


class RemoveProvinceTests(unittest.TestCase):
    def test_prefix_and_suffix_province_tokens_are_removed(self):
        self.assertEqual(remove_province_from_plate("SINDHAVU547", "Sindh"), "AVU547")
        self.assertEqual(remove_province_from_plate("AVU547SINDH", "Sindh"), "AVU547")

    def test_plate_without_province_unchanged(self):
        self.assertEqual(remove_province_from_plate("BTA347", "Sindh"), "BTA347")

    def test_empty_inputs_are_safe(self):
        self.assertEqual(remove_province_from_plate("", "Sindh"), "")
        self.assertEqual(remove_province_from_plate("AVU547", None), "AVU547")

    def test_valid_plate_alias_collision_is_not_removed(self):
        cases = [
            ("SIND123", "Sindh"),
            ("123SIND", "Sindh"),
            ("NWFP123", "Khyber Pakhtunkhwa"),
            ("123NWFP", "Khyber Pakhtunkhwa"),
        ]
        for plate, province in cases:
            self.assertEqual(remove_province_from_plate(plate, province), plate)

    def test_no_valid_registration_is_not_fabricated(self):
        cases = [
            ("PUNJABTEXT", "Punjab"),
            ("SINDHIKA", "Sindh"),
            ("KASHMIRVIEW", "Azad Jammu and Kashmir (AJK)"),
            ("GILGITBAZAAR", "Gilgit-Baltistan"),
            ("BALOCHISTANXXX", "Balochistan"),
        ]
        for text, province in cases:
            self.assertEqual(remove_province_from_plate(text, province), text)


class PreprocessTests(unittest.TestCase):
    def test_small_crop_is_upscaled_and_padded(self):
        small = np.full((20, 60, 3), 128, dtype=np.uint8)
        out = preprocess_plate_image(small)
        self.assertEqual(out.ndim, 3)
        self.assertEqual(out.shape[2], 3)
        self.assertGreater(out.shape[0], TARGET_PLATE_HEIGHT)

    def test_large_crop_is_capped(self):
        large = np.full((400, 900, 3), 200, dtype=np.uint8)
        out = preprocess_plate_image(large)
        self.assertLessEqual(out.shape[0], 200)  # capped height + small padding

    def test_none_input_is_safe(self):
        self.assertIsNone(preprocess_plate_image(None))

    def test_grayscale_input_is_supported(self):
        gray = np.full((30, 90), 128, dtype=np.uint8)
        out = preprocess_plate_image(gray)
        self.assertEqual(out.shape[2], 3)


def _frag(text, conf, box):
    return {"text": text, "cleaned": clean_plate_text(text), "conf": conf, "box": box}


class LineGroupingTests(unittest.TestCase):
    def test_fragments_on_same_row_group_together(self):
        fragments = [
            _frag("BTA", 0.9, [0, 0, 40, 20]),
            _frag("347", 0.9, [45, 0, 90, 20]),
        ]
        lines = _group_lines(fragments)
        self.assertEqual(len(lines), 1)
        self.assertEqual(len(lines[0]), 2)

    def test_fragments_on_separate_rows_split(self):
        fragments = [
            _frag("BYC899", 0.9, [0, 0, 90, 18]),
            _frag("ISLAMABAD", 0.9, [0, 30, 90, 48]),
        ]
        lines = _group_lines(fragments)
        self.assertEqual(len(lines), 2)


class BestFragmentSubsetTests(unittest.TestCase):
    def test_brand_fragment_is_excluded(self):
        fragments = [
            _frag("C", 0.6, [0, 0, 10, 20]),
            _frag("KB", 1.0, [10, 0, 40, 20]),
            _frag("C", 1.0, [40, 0, 50, 20]),
            _frag("1", 0.4, [50, 0, 60, 20]),
            _frag("695", 1.0, [60, 0, 90, 20]),
            _frag("YAMAHA", 1.0, [0, 25, 90, 45]),
        ]
        result = _best_fragment_subset(fragments)
        self.assertIsNotNone(result)
        plate = result[0]
        self.assertNotIn("YAMAHA", plate)
        self.assertGreater(registration_score(plate), 0)

    def test_only_unrelated_fragments_returns_none(self):
        fragments = [
            _frag("YAMAHA", 1.0, [0, 0, 90, 20]),
            _frag("ISLAMABAD", 1.0, [0, 25, 90, 45]),
        ]
        self.assertIsNone(_best_fragment_subset(fragments))

    def test_empty_fragment_list_returns_none(self):
        self.assertIsNone(_best_fragment_subset([]))


class RegistrationExtractionTests(unittest.TestCase):
    def test_registration_is_extracted_from_glued_text(self):
        self.assertEqual(extract_registration("BAT777ISLAMABAD"), "BAT777")
        self.assertEqual(extract_registration("ISLAMABADBAT777"), "BAT777")
        self.assertEqual(extract_registration("BAT777YAMAHA"), "BAT777")
        self.assertEqual(extract_registration("BAT777SINDH"), "BAT777")

    def test_plain_registration_is_returned_unchanged(self):
        self.assertEqual(extract_registration("BAT777"), "BAT777")
        self.assertEqual(extract_registration("ARC356"), "ARC356")

    def test_text_without_registration_extracts_nothing(self):
        self.assertEqual(extract_registration("ISLAMABAD"), "")
        self.assertEqual(extract_registration("YAMAHA"), "")

    def test_finalize_strips_region_then_extra_text(self):
        self.assertEqual(finalize_plate("BAT777ISLAMABAD", "Islamabad"), "BAT777")
        self.assertEqual(finalize_plate("BAT777SINDH", "Sindh"), "BAT777")
        self.assertEqual(finalize_plate("BAT777PUNJAB", "Punjab"), "BAT777")
        self.assertEqual(finalize_plate("BAT777YAMAHA", None), "BAT777")

    def test_finalize_keeps_valid_registration_untouched(self):
        self.assertEqual(finalize_plate("BTA347", None), "BTA347")
        self.assertEqual(finalize_plate("ARC356", "Islamabad"), "ARC356")

    def test_valid_plate_alias_collisions_remain_unchanged(self):
        for text in ("SIND123", "123SIND", "NWFP123", "123NWFP"):
            self.assertEqual(finalize_plate(text, None), text)

    def test_attached_province_is_removed_from_plate_only(self):
        cases = [
            ("ABC123SINDH", "ABC123"),
            ("ABC123PUNJAB", "ABC123"),
            ("ABC123ISLAMABAD", "ABC123"),
            ("SINDHABC123", "ABC123"),
            ("PUNJABABC123", "ABC123"),
            ("ISLAMABADABC123", "ABC123"),
            ("ABC123ISLAMAGAD", "ABC123"),
        ]
        for text, expected in cases:
            self.assertEqual(finalize_plate(text, None), expected, text)

    def test_invalid_text_does_not_create_a_plate(self):
        for text in (
            "PUNJABTEXT",
            "SINDHIKA",
            "KASHMIRVIEW",
            "GILGITBAZAAR",
            "BALOCHISTANXXX",
        ):
            self.assertEqual(finalize_plate(text, None), "", text)


def _analyze_row(*texts, conf=0.95):
    """Feed OCR texts as a single visual row through the real analysis step."""
    fragments = []
    raw_texts = list(texts)
    x = 0
    for text in texts:
        fragments.append(_frag(text, conf, [x, 0, x + 40, 20]))
        x += 45
    return _analyze_fragments(fragments, raw_texts)


class PlateRegionSeparationTests(unittest.TestCase):
    """End-to-end separation checks mirroring the required examples."""

    def test_registration_and_region_on_separate_fragments(self):
        analysis = _analyze_row("BAT777", "ISLAMABAD")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertEqual(analysis["province"], "Islamabad")

    def test_sindh_region_separated(self):
        analysis = _analyze_row("BAT777", "SINDH")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertEqual(analysis["province"], "Sindh")

    def test_punjab_region_separated(self):
        analysis = _analyze_row("BAT777", "PUNJAB")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertEqual(analysis["province"], "Punjab")

    def test_brand_text_excluded_without_region(self):
        analysis = _analyze_row("BAT777", "YAMAHA")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertIsNone(analysis["province"])

    def test_glued_region_text_is_separated(self):
        analysis = _analyze_row("BAT777ISLAMABAD")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertEqual(analysis["province"], "Islamabad")

    def test_glued_extra_text_is_excluded(self):
        analysis = _analyze_row("BAT777YAMAHA")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertIsNone(analysis["province"])

    def test_city_text_is_not_assigned_to_region(self):
        analysis = _analyze_row("BAT777", "KARACHI")
        self.assertEqual(analysis["plate"], "BAT777")
        self.assertIsNone(analysis["province"])

    def test_noisy_ict_variant_separated(self):
        analysis = _analyze_row("BYC", "899", "ICT-ISLAMAGAD")
        self.assertEqual(analysis["plate"], "BYC899")
        self.assertEqual(analysis["province"], "Islamabad")

    def test_required_examples_verbatim(self):
        # Region may appear before or after the registration; brand text after
        # the registration must never be appended to it.
        cases = [
            (["ISLAMABAD", "BAT777"], "BAT777", "Islamabad"),
            (["BAT777", "ISLAMABAD"], "BAT777", "Islamabad"),
            (["PUNJAB", "LEF929"], "LEF929", "Punjab"),
            (["AVU547", "SINDH"], "AVU547", "Sindh"),
            (["CKBC1695", "YAMAHA"], "CKBC1695", None),
            (["ABC123", "HONDA"], "ABC123", None),
        ]
        for texts, expected_plate, expected_province in cases:
            analysis = _analyze_row(*texts)
            self.assertEqual(analysis["plate"], expected_plate, texts)
            self.assertEqual(analysis["province"], expected_province, texts)

    def test_expected_separated_and_attached_patterns(self):
        cases = [
            (["ABC123", "SINDH"], "ABC123", "Sindh"),
            (["SINDH", "ABC123"], "ABC123", "Sindh"),
            (["ABC123", "PUNJAB"], "ABC123", "Punjab"),
            (["PUNJAB", "ABC123"], "ABC123", "Punjab"),
            (["ABC123", "ISLAMABAD"], "ABC123", "Islamabad"),
            (["ISLAMABAD", "ABC123"], "ABC123", "Islamabad"),
            (["ABC123SINDH"], "ABC123", "Sindh"),
            (["ABC123PUNJAB"], "ABC123", "Punjab"),
            (["ABC123ISLAMABAD"], "ABC123", "Islamabad"),
            (["ABC123ISLAMAGAD"], "ABC123", "Islamabad"),
        ]
        for texts, expected_plate, expected_province in cases:
            analysis = _analyze_row(*texts)
            self.assertEqual(analysis["plate"], expected_plate, texts)
            self.assertEqual(analysis["province"], expected_province, texts)

    def test_alias_collisions_preserve_the_plate_and_clear_province(self):
        for text in ("SIND123", "123SIND", "NWFP123", "123NWFP"):
            analysis = _analyze_row(text)
            self.assertEqual(analysis["plate"], text)
            self.assertIsNone(analysis["province"])

    def test_false_positive_text_has_no_plate_or_province(self):
        for text in (
            "PUNJABTEXT",
            "SINDHIKA",
            "KASHMIRVIEW",
            "GILGITBAZAAR",
            "BALOCHISTANXXX",
        ):
            analysis = _analyze_row(text)
            self.assertEqual(analysis["plate"], "", text)
            self.assertIsNone(analysis["province"], text)

    def test_province_with_digits_does_not_fabricate_a_plate(self):
        analysis = _analyze_row("PUNJAB123")
        self.assertEqual(analysis["plate"], "")
        self.assertEqual(analysis["province"], "Punjab")


if __name__ == "__main__":
    unittest.main()
