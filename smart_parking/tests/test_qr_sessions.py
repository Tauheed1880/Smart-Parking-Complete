"""Regression tests for parking-session QR identifiers and client lookup."""

import base64
import os
import sqlite3
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from app.database import sqlite_db  # noqa: E402
from app.main import app  # noqa: E402
from src.parking import parking_service, vehicle_database  # noqa: E402
from src.parking.parking_reconciliation import ParkingError  # noqa: E402


class QRSessionTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.db_path = Path(self.temp_dir.name) / "qr_sessions.db"
        self.original_initialize_database = sqlite_db.initialize_database
        self.original_get_connection = sqlite_db.get_connection
        self.original_initialize_database(self.db_path)

        self._get_connection_patch = patch.object(
            sqlite_db,
            "get_connection",
            side_effect=lambda db_path=None: self.original_get_connection(
                self.db_path if db_path is None else db_path
            ),
        )
        self._initialize_patch = patch.object(
            sqlite_db,
            "initialize_database",
            side_effect=lambda db_path=None: self.original_initialize_database(
                self.db_path if db_path is None else db_path
            ),
        )
        self._get_connection_patch.start()
        self._initialize_patch.start()
        self.addCleanup(self._get_connection_patch.stop)
        self.addCleanup(self._initialize_patch.stop)

        connection = sqlite_db.get_connection()
        try:
            for category in ("car", "bus", "motorcycle"):
                connection.execute(
                    "INSERT INTO layouts (type, image_path, sha256) VALUES (?, ?, ?)",
                    (category, f"output/parking_layout/{category}_base_layout.jpg", "test"),
                )
            connection.commit()
        finally:
            connection.close()

    def _decode_qr(self, data_uri):
        self.assertTrue(data_uri.startswith("data:image/png;base64,"))
        image_bytes = base64.b64decode(data_uri.split(",", 1)[1])
        image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        decoded, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
        self.assertTrue(decoded)
        return decoded

    def _run_mocked_entry(self):
        def snapshot(first_status):
            return {
                "slots": pd.DataFrame(
                    [
                        {
                            "slot": "A1",
                            "status": first_status,
                            "row": "A",
                            "column": 1,
                            "x1": 0,
                            "y1": 0,
                            "x2": 1,
                            "y2": 1,
                        },
                        {
                            "slot": "A2",
                            "status": "empty",
                            "row": "A",
                            "column": 2,
                            "x1": 1,
                            "y1": 0,
                            "x2": 2,
                            "y2": 1,
                        },
                    ]
                ),
                "protected_slots": set(),
                "layout": {"category": "car"},
                "occupancy": {"total": 2, "empty": 1, "occupied": 1},
            }

        snapshots = [snapshot("empty"), snapshot("occupied"), snapshot("occupied"), snapshot("occupied")]
        plate_results = [
            {"plate_number": "QR-101", "province": "Test", "confidence": 0.99},
            {"plate_number": "QR-102", "province": "Test", "confidence": 0.98},
        ]
        with (
            patch.object(parking_service, "OUTPUT_DIR", Path(self.temp_dir.name) / "output"),
            patch.object(parking_service.cv2, "imdecode", return_value=np.zeros((4, 4, 3), dtype=np.uint8)),
            patch.object(
                parking_service,
                "detect_vehicle",
                return_value=("vehicle-box.jpg", ["vehicle.jpg"], ["car"], [0.99]),
            ),
            patch.object(parking_service, "detect_plate", return_value=(["plate-box.jpg"], ["plate.jpg"])),
            patch.object(
                parking_service,
                "read_plate",
                side_effect=[(None, [plate_results[0]]), (None, [plate_results[1]])],
            ),
            patch.object(parking_service, "reconcile_layout", side_effect=snapshots),
            patch.object(parking_service, "_request_image_urls", return_value={}),
            patch.object(parking_service, "_relative_output_path", return_value="test.jpg"),
            patch.object(parking_service, "draw_parking_layout"),
        ):
            first = parking_service.process_vehicle_entry(b"image", "incoming.jpg")
            second = parking_service.process_vehicle_entry(b"image", "incoming.jpg")
        return first, second

    def test_successful_entries_persist_unique_ids_and_qr_payloads(self):
        first, second = self._run_mocked_entry()
        self.assertEqual(first["action"], "entry")
        self.assertEqual(second["action"], "entry")
        self.assertEqual(first["assigned_slot"], "A1")
        self.assertEqual(second["assigned_slot"], "A2")
        self.assertEqual(first["fee"]["payment_status"], "Unpaid")
        self.assertEqual(second["fee"]["payment_status"], "Unpaid")
        self.assertNotEqual(first["session_id"], second["session_id"])
        uuid.UUID(hex=first["session_id"])
        uuid.UUID(hex=second["session_id"])

        connection = sqlite_db.get_connection()
        try:
            rows = connection.execute(
                "SELECT session_id, qr_token, plate_number FROM vehicle_records ORDER BY id"
            ).fetchall()
        finally:
            connection.close()
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(rows[0]["qr_token"], rows[1]["qr_token"])
        self.assertEqual(rows[0]["session_id"], first["session_id"])
        self.assertEqual(rows[1]["session_id"], second["session_id"])

        for result, row in zip((first, second), rows):
            payload = self._decode_qr(result["qr_code"])
            self.assertEqual(payload, row["qr_token"])
            self.assertNotIn(row["plate_number"], payload)
            self.assertNotIn("qr_token", result)

    def test_client_lookup_requires_valid_session_qr_token(self):
        vehicle_database.add_vehicle("CLIENT-201", "car", assigned_slot="A1", layout_id="car")
        connection = sqlite_db.get_connection()
        try:
            record = connection.execute(
                "SELECT session_id, qr_token FROM vehicle_records WHERE plate_number = ?",
                ("CLIENT-201",),
            ).fetchone()
        finally:
            connection.close()

        client = TestClient(app)
        response = client.post(
            "/api/client/parking-sessions/lookup",
            json={"qr_token": record["qr_token"]},
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["session_id"], record["session_id"])
        self.assertEqual(data["vehicle"]["plate_number"], "CLIENT-201")
        self.assertEqual(data["fee"]["payment_status"], "Unpaid")
        self.assertTrue(data["qr_code"].startswith("data:image/png;base64,"))
        self.assertNotIn("qr_token", data)
        self.assertEqual(response.headers.get("cache-control"), "no-store, no-cache, must-revalidate")

        wrong_token = client.post(
            "/api/client/parking-sessions/lookup",
            json={"qr_token": "A" * 43},
        )
        malformed = client.post(
            "/api/client/parking-sessions/lookup",
            json={"qr_token": "bad"},
        )
        self.assertEqual(wrong_token.status_code, 404)
        self.assertEqual(malformed.status_code, 404)

        vehicles = client.get("/api/vehicles")
        self.assertEqual(vehicles.status_code, 200)
        client_record = next(
            item for item in vehicles.json()["data"]["records"]
            if item["plate_number"] == "CLIENT-201"
        )
        self.assertNotIn("qr_token", client_record)

        fee_id = data["fee"]["fee_id"]
        fee_response = client.get(f"/api/fees/{fee_id}")
        self.assertEqual(fee_response.status_code, 200)

    def test_schema_migration_preserves_legacy_vehicle_rows(self):
        legacy_path = Path(self.temp_dir.name) / "legacy.db"
        connection = sqlite3.connect(str(legacy_path))
        try:
            connection.execute(
                "CREATE TABLE layouts (type TEXT PRIMARY KEY, image_path TEXT NOT NULL, sha256 TEXT NOT NULL)"
            )
            connection.execute(
                "INSERT INTO layouts (type, image_path, sha256) VALUES ('car', 'layout.jpg', 'hash')"
            )
            connection.execute(
                """
                CREATE TABLE vehicle_records (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    plate_number TEXT NOT NULL,
                    vehicle_type TEXT NOT NULL,
                    entry_time TEXT NOT NULL,
                    exit_time TEXT NOT NULL DEFAULT '',
                    assigned_slot TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL CHECK (status IN ('Inside', 'Exited')),
                    layout_id TEXT NOT NULL REFERENCES layouts(type),
                    province TEXT,
                    vehicle_crop_path TEXT,
                    plate_crop_path TEXT
                )
                """
            )
            connection.execute(
                """
                INSERT INTO vehicle_records
                    (id, plate_number, vehicle_type, entry_time, exit_time, assigned_slot, status, layout_id)
                VALUES (42, 'LEGACY-42', 'car', '2026-12-12 10:00:00', '', 'A2', 'Inside', 'car')
                """
            )
            connection.commit()
        finally:
            connection.close()

        self.original_initialize_database(legacy_path)
        connection = sqlite3.connect(str(legacy_path))
        connection.row_factory = sqlite3.Row
        try:
            row = connection.execute(
                "SELECT id, plate_number, assigned_slot, status, session_id, qr_token FROM vehicle_records"
            ).fetchone()
            self.assertEqual(row["id"], 42)
            self.assertEqual(row["plate_number"], "LEGACY-42")
            self.assertEqual(row["assigned_slot"], "A2")
            self.assertEqual(row["status"], "Inside")
            self.assertIsNone(row["session_id"])
            self.assertIsNone(row["qr_token"])
            indexes = {
                item["name"]
                for item in connection.execute("PRAGMA index_list(vehicle_records)").fetchall()
            }
            self.assertIn("uq_vehicle_session_id", indexes)
            self.assertIn("uq_vehicle_qr_token", indexes)
        finally:
            connection.close()

    def test_entry_failures_before_recording_do_not_create_qr_sessions(self):
        with (
            patch.object(parking_service, "OUTPUT_DIR", Path(self.temp_dir.name) / "failed-output"),
            patch.object(parking_service.cv2, "imdecode", return_value=np.zeros((4, 4, 3), dtype=np.uint8)),
            patch.object(parking_service, "detect_vehicle", return_value=("", [], [], [])),
        ):
            with self.assertRaises(ParkingError):
                parking_service.process_vehicle_entry(b"image", "incoming.jpg")
        self.assertTrue(vehicle_database.load_database().empty)


if __name__ == "__main__":
    unittest.main()
