"""Regression tests for supported vehicle categories and unsupported handling."""

import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pandas as pd

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from app.routes import parking as parking_routes  # noqa: E402
import src.detection.vehicle_detection as vehicle_detection  # noqa: E402
from src.detection.vehicle_detection import VEHICLE_CLASS_IDS, VEHICLE_CLASS_NAMES  # noqa: E402
from src.parking import parking_fee, parking_service, vehicle_database  # noqa: E402
from src.parking.parking_reconciliation import (  # noqa: E402
    ParkingError,
    SUPPORTED_VEHICLE_TYPES,
    get_category,
    is_supported_vehicle_type,
)


class VehicleCategoryTests(unittest.TestCase):
    def _reconciliation(self, category):
        slots = pd.DataFrame(
            [
                {
                    "slot": "A1",
                    "status": "empty",
                    "row": "A",
                    "column": 1,
                    "x1": 0,
                    "y1": 0,
                    "x2": 10,
                    "y2": 10,
                }
            ]
        )
        return {
            "category": category,
            "layout": {"category": category},
            "slots": slots,
            "protected_slots": {},
            "occupancy": {"total": 1, "empty": 1, "occupied": 0},
        }

    def _run_entry(self, detected_type, allocation="A1"):
        temporary_output = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_output.cleanup)
        output_dir = Path(temporary_output.name)
        category = get_category(detected_type) if is_supported_vehicle_type(detected_type) else None
        reconciliation = self._reconciliation(category or "car")
        empty_records = pd.DataFrame(columns=["status", "plate_number"])

        patches = [
            patch.object(parking_service, "OUTPUT_DIR", output_dir),
            patch.object(parking_service.cv2, "imdecode", return_value=np.zeros((12, 12, 3), dtype=np.uint8)),
            patch.object(
                parking_service,
                "detect_vehicle",
                return_value=("vehicle_detection.jpg", ["vehicle_crop.jpg"], [detected_type]),
            ),
            patch.object(parking_service, "detect_plate", return_value=(["plate_detection.jpg"], ["plate_crop.jpg"])),
            patch.object(parking_service, "read_plate", return_value=(None, [{"plate_number": "ABC123", "confidence": 0.9}])),
            patch.object(parking_service, "reconcile_layout", return_value=reconciliation),
            patch.object(parking_service, "_allocate_from_snapshot", return_value=allocation),
            patch.object(parking_service.vehicle_database, "is_vehicle_inside", return_value=False),
            patch.object(parking_service.vehicle_database, "load_database", return_value=empty_records),
            patch.object(parking_service.vehicle_database, "add_vehicle", return_value=7),
            patch.object(parking_service.vehicle_database, "get_assigned_slot", return_value="A1"),
            patch.object(parking_service.parking_fee, "get_fee_by_vehicle_record_id", return_value={"id": 7}),
            patch.object(parking_service, "draw_parking_layout", return_value="live.jpg"),
        ]
        started = []
        for mocked in patches:
            started.append(mocked.start())
            self.addCleanup(mocked.stop)

        result = parking_service.process_vehicle_entry(b"image bytes", "vehicle.jpg")
        return result, started

    def test_supported_vehicle_classes_map_to_their_layouts(self):
        expected = {"car": "car", "motorcycle": "motorcycle", "bus": "bus"}
        for vehicle_type, category in expected.items():
            with self.subTest(vehicle_type=vehicle_type):
                self.assertTrue(is_supported_vehicle_type(vehicle_type))
                self.assertEqual(get_category(vehicle_type), category)
                result, mocks = self._run_entry(vehicle_type)
                self.assertEqual(result["action"], "entry")
                self.assertEqual(result["selected_layout"]["category"], category)
                add_vehicle = mocks[9]
                self.assertEqual(add_vehicle.call_args.kwargs["layout_id"], category)
                self.assertEqual(add_vehicle.call_args.kwargs["assigned_slot"], "A1")

    def test_detector_exposes_only_the_three_supported_classes(self):
        self.assertEqual(VEHICLE_CLASS_IDS, (2, 3, 5))
        self.assertEqual(
            VEHICLE_CLASS_NAMES,
            {2: "car", 3: "motorcycle", 5: "bus"},
        )

    def test_yolo_filters_out_every_class_except_car_motorcycle_and_bus(self):
        image = np.zeros((10, 10, 3), dtype=np.uint8)
        boxes = []
        for class_id in range(80):
            boxes.append(
                SimpleNamespace(
                    conf=np.array([0.9]),
                    cls=np.array([class_id]),
                    xyxy=np.array([[1, 1, 8, 8]]),
                )
            )

        class FakeResult:
            def __init__(self):
                self.boxes = boxes

            def plot(self):
                return image

        class FakeModel:
            classes = None

            def __call__(self, frame, classes):
                self.classes = classes
                return [FakeResult()]

        fake_model = FakeModel()
        with tempfile.TemporaryDirectory() as folder:
            with (
                patch.object(vehicle_detection, "model", fake_model),
                patch.object(vehicle_detection.cv2, "imwrite", return_value=True),
            ):
                _, vehicle_images, vehicle_types = vehicle_detection.detect_vehicle(
                    image,
                    image_name="mixed.jpg",
                    vehicle_folder=str(Path(folder) / "vehicles"),
                    bounding_box_folder=str(Path(folder) / "boxes"),
                )

        self.assertEqual(fake_model.classes, [2, 3, 5])
        self.assertEqual(vehicle_types, ["car", "motorcycle", "bus"])
        self.assertEqual(len(vehicle_images), 3)
        self.assertEqual(SUPPORTED_VEHICLE_TYPES, ("car", "motorcycle", "bus"))

    def test_motorcycle_class_covers_scooter_only_when_yolo_emits_class_three(self):
        self.assertEqual(VEHICLE_CLASS_NAMES[3], "motorcycle")
        self.assertNotIn("scooter", VEHICLE_CLASS_NAMES.values())
        self.assertFalse(is_supported_vehicle_type("scooter"))
        result, _ = self._run_entry(VEHICLE_CLASS_NAMES[3])
        self.assertEqual(result["selected_layout"]["category"], "motorcycle")

    def test_unexpected_detector_labels_stop_before_ocr_or_parking(self):
        for vehicle_type in ("truck", "rickshaw", "bicycle", "airplane", "train", "boat", "unknown"):
            with self.subTest(vehicle_type=vehicle_type):
                temporary_output = tempfile.TemporaryDirectory()
                self.addCleanup(temporary_output.cleanup)
                with (
                    patch.object(parking_service, "OUTPUT_DIR", Path(temporary_output.name)),
                    patch.object(parking_service.cv2, "imdecode", return_value=np.zeros((12, 12, 3), dtype=np.uint8)),
                    patch.object(
                        parking_service,
                        "detect_vehicle",
                        return_value=("vehicle_detection.jpg", ["vehicle_crop.jpg"], [vehicle_type]),
                    ),
                    patch.object(parking_service, "detect_plate") as detect_plate,
                    patch.object(parking_service, "reconcile_layout") as reconcile,
                    patch.object(parking_service.vehicle_database, "add_vehicle") as add_vehicle,
                ):
                    with self.assertRaises(ParkingError) as caught:
                        parking_service.process_vehicle_entry(b"image bytes", "vehicle.jpg")

                self.assertEqual(caught.exception.code, "vehicle_not_detected")
                self.assertNotIn("Unsupported Vehicle", str(caught.exception))
                detect_plate.assert_not_called()
                reconcile.assert_not_called()
                add_vehicle.assert_not_called()

    def test_database_insert_guard_rejects_unsupported_types(self):
        with (
            patch.object(vehicle_database.sqlite_db, "initialize_database") as initialize_database,
            patch.object(vehicle_database.sqlite_db, "get_connection") as get_connection,
        ):
            with self.assertRaisesRegex(ValueError, "Unsupported Vehicle"):
                vehicle_database.add_vehicle("XYZ123", "truck", assigned_slot="A1", layout_id="bus")
        initialize_database.assert_not_called()
        get_connection.assert_not_called()

    def test_fee_calculation_rejects_unsupported_type(self):
        with self.assertRaisesRegex(ValueError, "Unsupported vehicle type"):
            parking_fee.get_vehicle_rates("truck")

    def test_bulk_database_save_rejects_unsupported_type_before_deleting(self):
        frame = pd.DataFrame(
            [{"plate_number": "TRK123", "vehicle_type": "truck", "layout_id": "bus"}]
        )
        with (
            patch.object(vehicle_database.sqlite_db, "initialize_database") as initialize_database,
            patch.object(vehicle_database.sqlite_db, "get_connection") as get_connection,
        ):
            with self.assertRaisesRegex(ValueError, "Unsupported Vehicle"):
                vehicle_database.save_database(frame)
        initialize_database.assert_not_called()
        get_connection.assert_not_called()

    def test_supported_vehicle_with_no_available_slot_keeps_existing_error(self):
        with self.assertRaises(ParkingError) as caught:
            self._run_entry("car", allocation=None)
        self.assertEqual(caught.exception.code, "no_available_space")

    def test_unsupported_vehicle_exit_stops_before_ocr_or_occupancy(self):
        temporary_output = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_output.cleanup)
        output_dir = Path(temporary_output.name)
        with (
            patch.object(parking_service, "OUTPUT_DIR", output_dir),
            patch.object(parking_service.cv2, "imdecode", return_value=np.zeros((12, 12, 3), dtype=np.uint8)),
            patch.object(
                parking_service,
                "detect_vehicle",
                return_value=("vehicle_detection.jpg", ["vehicle_crop.jpg"], ["truck"]),
            ),
            patch.object(parking_service, "detect_plate") as detect_plate,
            patch.object(parking_service, "reconcile_layout") as reconcile,
            patch.object(parking_service.vehicle_database, "is_vehicle_inside") as is_inside,
            patch.object(parking_service.vehicle_database, "assess_exit_fee") as assess_exit,
            patch.object(parking_service.vehicle_database, "finalize_exit") as finalize_exit,
            patch.object(parking_service.vehicle_database, "add_vehicle") as add_vehicle,
        ):
            with self.assertRaises(ParkingError) as caught:
                parking_service.process_vehicle_exit(b"image bytes", "truck.jpg")

        self.assertEqual(caught.exception.code, "vehicle_not_detected")
        self.assertNotIn("Unsupported Vehicle", str(caught.exception))
        detect_plate.assert_not_called()
        reconcile.assert_not_called()
        is_inside.assert_not_called()
        assess_exit.assert_not_called()
        finalize_exit.assert_not_called()
        add_vehicle.assert_not_called()

    def test_supported_paid_exit_still_releases_its_assigned_slot(self):
        temporary_output = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_output.cleanup)
        output_dir = Path(temporary_output.name)
        reconciliation = self._reconciliation("bus")
        active_record = pd.Series(
            {"vehicle_type": "bus", "layout_id": "bus", "assigned_slot": "A1"}
        )
        fee = {"id": 3, "payment_status": "Paid", "total_fee": 100}
        with (
            patch.object(parking_service, "OUTPUT_DIR", output_dir),
            patch.object(parking_service.cv2, "imdecode", return_value=np.zeros((12, 12, 3), dtype=np.uint8)),
            patch.object(
                parking_service,
                "detect_vehicle",
                return_value=("vehicle_detection.jpg", ["vehicle_crop.jpg"], ["bus"]),
            ),
            patch.object(parking_service, "detect_plate", return_value=([], ["plate_crop.jpg"])),
            patch.object(
                parking_service,
                "read_plate",
                return_value=(None, [{"plate_number": "BUS123", "confidence": 0.9}]),
            ),
            patch.object(parking_service, "reconcile_layout", return_value=reconciliation),
            patch.object(parking_service.vehicle_database, "is_vehicle_inside", return_value=True),
            patch.object(parking_service.vehicle_database, "get_vehicle", return_value=active_record),
            patch.object(parking_service.vehicle_database, "assess_exit_fee", return_value={"fee": fee}),
            patch.object(
                parking_service.vehicle_database,
                "finalize_exit",
                return_value={"fee": fee},
            ) as finalize_exit,
            patch.object(parking_service, "draw_parking_layout", return_value="live.jpg") as draw_layout,
        ):
            result = parking_service.process_vehicle_exit(b"image bytes", "bus.jpg")

        self.assertEqual(result["action"], "exit")
        self.assertEqual(result["assigned_slot"], "A1")
        self.assertTrue(result["exit_authorized"])
        finalize_exit.assert_called_once_with("BUS123")
        draw_layout.assert_called_once_with("bus", "A1")

    def test_unsupported_fee_exit_cannot_mark_vehicle_exited(self):
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        connection.executescript(
            """
            CREATE TABLE parking_fees (
                id INTEGER PRIMARY KEY, vehicle_record_id INTEGER, payment_status TEXT
            );
            CREATE TABLE vehicle_records (
                id INTEGER PRIMARY KEY, entry_time TEXT, vehicle_type TEXT, assigned_slot TEXT,
                layout_id TEXT, plate_number TEXT, status TEXT, exit_time TEXT
            );
            INSERT INTO parking_fees VALUES (4, 8, 'Paid');
            INSERT INTO vehicle_records VALUES (8, '2026-01-01 10:00:00', 'truck', 'A1', 'bus', 'TRK123', 'Inside', '');
            """
        )
        class KeepOpenConnection:
            def __getattr__(self, name):
                return getattr(connection, name)

            def close(self):
                pass

        with (
            patch.object(vehicle_database.sqlite_db, "initialize_database"),
            patch.object(
                vehicle_database.sqlite_db,
                "get_connection",
                return_value=KeepOpenConnection(),
            ),
        ):
            with self.assertRaisesRegex(ValueError, "Unsupported Vehicle"):
                vehicle_database.finalize_exit_by_fee_id(4)
            with self.assertRaisesRegex(ValueError, "Unsupported Vehicle"):
                vehicle_database.finalize_exit("TRK123")
        row = connection.execute("SELECT status, exit_time FROM vehicle_records WHERE id=8").fetchone()
        self.assertEqual((row["status"], row["exit_time"]), ("Inside", ""))
        connection.close()

    def test_vehicle_records_endpoint_omits_unsupported_legacy_types(self):
        frame = pd.DataFrame(
            [
                {"vehicle_type": "car", "plate_number": "CAR123"},
                {"vehicle_type": "truck", "plate_number": "TRK123"},
            ]
        )
        with patch.object(parking_routes.vehicle_database, "load_database", return_value=frame):
            result = parking_routes.get_vehicle_records()
        self.assertEqual([row["vehicle_type"] for row in result["data"]["records"]], ["car"])

    def test_dashboard_vehicle_counts_exclude_unsupported_legacy_types(self):
        frame = pd.DataFrame(
            [
                {"vehicle_type": "car", "status": "Inside"},
                {"vehicle_type": "truck", "status": "Inside"},
                {"vehicle_type": "bus", "status": "Exited"},
            ]
        )
        reconciliation = {"occupancy": {"total": 10, "empty": 8, "occupied": 2}}
        with (
            patch.object(parking_routes.vehicle_database, "load_database", return_value=frame),
            patch.object(parking_routes, "reconcile_layout", return_value=reconciliation),
        ):
            result = parking_routes.get_summary()
        data = result["data"]
        self.assertEqual(data["vehicles_inside"], {"cars": 1, "buses": 0, "motorcycles": 0})
        self.assertEqual(data["vehicle_totals"], {"entries": 2, "exits": 1, "inside": 1})

    def test_analytics_counts_only_the_three_supported_types(self):
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        connection.execute("CREATE TABLE vehicle_records (vehicle_type TEXT, entry_time TEXT)")
        connection.executemany(
            "INSERT INTO vehicle_records VALUES (?, ?)",
            [
                ("car", "2026-05-05 08:00:00"),
                ("motorcycle", "2026-05-05 08:00:00"),
                ("bus", "2026-05-05 08:00:00"),
                ("truck", "2026-05-05 08:00:00"),
            ],
        )
        with patch.object(parking_routes.sqlite_db, "get_connection", return_value=connection):
            result = parking_routes.get_analytics(
                date_range="custom",
                start="2026-05-01",
                end="2026-05-31",
            )
        data = result["data"]
        self.assertEqual(data["total_entries"], 3)
        self.assertEqual(sum(data["vehicle_types"].values()), 3)
        self.assertEqual(sum(item["count"] for item in data["daily"]), 3)
        self.assertEqual(sum(item["count"] for item in data["hourly"]), 3)


if __name__ == "__main__":
    unittest.main()
