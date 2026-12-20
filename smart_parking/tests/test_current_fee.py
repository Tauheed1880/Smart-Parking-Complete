"""Focused tests for dynamic current_fee calculation, API serialization, UI structure, and payment-before-exit."""

import os
import re
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from app.database import sqlite_db  # noqa: E402
from app.main import app  # noqa: E402
from app.routes import parking as parking_routes  # noqa: E402
from src.parking import parking_fee, vehicle_database  # noqa: E402


class _TemporaryParkingDBMixin:
    """Provide an isolated temporary SQLite database patched into sqlite_db."""

    def setup_temp_db(self):
        self._temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._temp_dir.cleanup)
        self.db_path = Path(self._temp_dir.name) / "test_smart_parking.db"
        sqlite_db.initialize_database(self.db_path)

        orig_get_connection = sqlite_db.get_connection
        orig_initialize_database = sqlite_db.initialize_database

        def _get_conn(db_path=None):
            return orig_get_connection(self.db_path if db_path is None else db_path)

        def _init_db(db_path=None):
            return orig_initialize_database(self.db_path if db_path is None else db_path)

        p1 = patch.object(sqlite_db, "get_connection", side_effect=_get_conn)
        p2 = patch.object(sqlite_db, "initialize_database", side_effect=_init_db)
        p1.start()
        p2.start()
        self.addCleanup(p1.stop)
        self.addCleanup(p2.stop)

        conn = sqlite_db.get_connection()
        try:
            for category in ("car", "bus", "motorcycle"):
                conn.execute(
                    "INSERT INTO layouts (type, image_path, sha256) VALUES (?, ?, ?)",
                    (category, f"output/parking_layout/{category}_base_layout.jpg", "sha"),
                )
            conn.commit()
        finally:
            conn.close()


class CurrentFeeCalculationTests(unittest.TestCase):
    def test_motorcycle_car_bus_under_and_equal_two_hours(self):
        entry = "2026-12-10 10:00:00"
        expected_bases = {"motorcycle": 20.0, "car": 50.0, "bus": 100.0}
        # < 2 hours (0 min, 45 min, 119 min) and == 2 hours (120 min)
        for minutes in (0, 45, 119, 120):
            current = (datetime.strptime(entry, "%Y-%m-%d %H:%M:%S") + timedelta(minutes=minutes)).strftime(
                "%Y-%m-%d %H:%M:%S"
            )
            for vehicle_type, base_fee in expected_bases.items():
                with self.subTest(vehicle_type=vehicle_type, minutes=minutes):
                    self.assertEqual(
                        parking_fee.calculate_current_fee(vehicle_type, entry, current_time=current),
                        base_fee,
                    )

    def test_additional_hourly_rounding_over_two_hours(self):
        entry = "2026-12-10 10:00:00"
        cases = [
            # (minutes, motorcycle, car, bus)
            (121, 25.0, 60.0, 120.0),   # 2h 01m -> ceil(1/60) = 1 additional hour
            (180, 25.0, 60.0, 120.0),   # 3h 00m -> ceil(60/60) = 1 additional hour
            (181, 30.0, 70.0, 140.0),   # 3h 01m -> ceil(61/60) = 2 additional hours
            (240, 30.0, 70.0, 140.0),   # 4h 00m -> 2 additional hours
            (241, 35.0, 80.0, 160.0),   # 4h 01m -> 3 additional hours
        ]
        for minutes, expected_moto, expected_car, expected_bus in cases:
            current = (datetime.strptime(entry, "%Y-%m-%d %H:%M:%S") + timedelta(minutes=minutes)).strftime(
                "%Y-%m-%d %H:%M:%S"
            )
            with self.subTest(minutes=minutes):
                self.assertEqual(parking_fee.calculate_current_fee("motorcycle", entry, current), expected_moto)
                self.assertEqual(parking_fee.calculate_current_fee("car", entry, current), expected_car)
                self.assertEqual(parking_fee.calculate_current_fee("bus", entry, current), expected_bus)

    def test_current_fee_matches_assess_fee_for_period(self):
        entry = "2026-12-10 08:15:00"
        now_dt = datetime(2026, 12, 10, 11, 45, 0)  # 3h 30m -> 2 additional hours
        calc = parking_fee.calculate_fee_for_period("car", entry, end_time=now_dt)
        self.assertEqual(calc["duration_minutes"], 210)
        self.assertEqual(calc["additional_hours"], 2)
        self.assertEqual(calc["total_fee"], 70.0)
        self.assertEqual(parking_fee.calculate_current_fee("car", entry, current_time=now_dt), 70.0)

    def test_uses_server_time_when_current_time_omitted(self):
        fake_now = datetime(2026, 12, 10, 13, 30, 0)

        class FakeDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fake_now

        with patch.object(parking_fee, "datetime", FakeDateTime):
            fee = parking_fee.calculate_current_fee("car", "2026-12-10 10:00:00")
        self.assertEqual(fee, 70.0)

    def test_negative_duration_raises_error(self):
        with self.assertRaises(parking_fee.FeeCalculationError):
            parking_fee.calculate_current_fee("car", "2026-12-10 12:00:00", current_time="2026-12-10 11:00:00")


class DatabaseSchemaTests(_TemporaryParkingDBMixin, unittest.TestCase):
    def setUp(self):
        self.setup_temp_db()

    def test_no_current_fee_column_in_sqlite_tables(self):
        conn = sqlite_db.get_connection()
        try:
            vehicle_cols = {r["name"] for r in conn.execute("PRAGMA table_info(vehicle_records)").fetchall()}
            fee_cols = {r["name"] for r in conn.execute("PRAGMA table_info(parking_fees)").fetchall()}
        finally:
            conn.close()
        self.assertNotIn("current_fee", vehicle_cols)
        self.assertNotIn("current_fee", fee_cols)


class VehicleRecordsApiAndWorkflowTests(_TemporaryParkingDBMixin, unittest.TestCase):
    def setUp(self):
        self.setup_temp_db()

    def _set_entry_time(self, plate_number: str, entry_time: str):
        conn = sqlite_db.get_connection()
        try:
            conn.execute("UPDATE vehicle_records SET entry_time = ? WHERE plate_number = ?", (entry_time, plate_number))
            conn.execute("UPDATE parking_fees SET entry_time = ? WHERE plate_number = ?", (entry_time, plate_number))
            conn.commit()
        finally:
            conn.close()

    def test_api_dynamic_current_fee_updates_over_time_and_preserves_exited_records(self):
        vehicle_database.add_vehicle("CAR-101", "car", assigned_slot="A1", layout_id="car")
        vehicle_database.add_vehicle("MOTO-202", "motorcycle", assigned_slot="M1", layout_id="motorcycle")
        vehicle_database.add_vehicle("BUS-303", "bus", assigned_slot="B1", layout_id="bus")

        self._set_entry_time("CAR-101", "2026-12-10 10:00:00")
        self._set_entry_time("MOTO-202", "2026-12-10 10:00:00")
        self._set_entry_time("BUS-303", "2026-12-10 10:00:00")

        # Finalize exit for BUS-303 at 12:30:00 (2h 30m -> 100 + 20 = 120)
        bus_fee_assessment = vehicle_database.assess_exit_fee("BUS-303", assessment_time="2026-12-10 12:30:00")
        parking_fee.mark_fee_paid(bus_fee_assessment["fee"]["id"], admin_auth=True)
        vehicle_database.finalize_exit("BUS-303", exit_time="2026-12-10 12:30:00")

        client = TestClient(app)

        # First request at 11:30:00 (1h 30m elapsed for inside vehicles)
        t1 = datetime(2026, 12, 10, 11, 30, 0)

        class FakeDateTimeT1(datetime):
            @classmethod
            def now(cls, tz=None):
                return t1

        with patch.object(parking_routes, "datetime", FakeDateTimeT1):
            resp1 = client.get("/api/vehicles")
        self.assertEqual(resp1.status_code, 200)
        by_plate_1 = {r["plate_number"]: r for r in resp1.json()["data"]["records"]}

        self.assertEqual(by_plate_1["CAR-101"]["status"], "Inside")
        self.assertEqual(by_plate_1["CAR-101"]["current_fee"], 50.0)
        self.assertIsNone(by_plate_1["CAR-101"]["total_fee"])

        self.assertEqual(by_plate_1["MOTO-202"]["status"], "Inside")
        self.assertEqual(by_plate_1["MOTO-202"]["current_fee"], 20.0)
        self.assertIsNone(by_plate_1["MOTO-202"]["total_fee"])

        self.assertEqual(by_plate_1["BUS-303"]["status"], "Exited")
        self.assertIsNone(by_plate_1["BUS-303"]["current_fee"])
        self.assertEqual(by_plate_1["BUS-303"]["total_fee"], 120.0)
        self.assertEqual(by_plate_1["BUS-303"]["payment_status"], "Paid")

        # Second request at 13:05:00 (3h 05m elapsed -> 2 additional hours for inside vehicles)
        t2 = datetime(2026, 12, 10, 13, 5, 0)

        class FakeDateTimeT2(datetime):
            @classmethod
            def now(cls, tz=None):
                return t2

        with patch.object(parking_routes, "datetime", FakeDateTimeT2):
            resp2 = client.get("/api/vehicles")
        self.assertEqual(resp2.status_code, 200)
        by_plate_2 = {r["plate_number"]: r for r in resp2.json()["data"]["records"]}

        self.assertEqual(by_plate_2["CAR-101"]["current_fee"], 70.0)
        self.assertIsNone(by_plate_2["CAR-101"]["total_fee"])

        self.assertEqual(by_plate_2["MOTO-202"]["current_fee"], 30.0)
        self.assertIsNone(by_plate_2["MOTO-202"]["total_fee"])

        self.assertIsNone(by_plate_2["BUS-303"]["current_fee"])
        self.assertEqual(by_plate_2["BUS-303"]["total_fee"], 120.0)

        # Confirm DB total_fee for Inside vehicles remained NULL (not overwritten)
        conn = sqlite_db.get_connection()
        try:
            car_row = conn.execute(
                "SELECT total_fee FROM parking_fees WHERE plate_number = 'CAR-101'"
            ).fetchone()
            self.assertIsNone(car_row["total_fee"])
        finally:
            conn.close()

    def test_payment_before_exit_workflow_remains_enforced(self):
        vehicle_database.add_vehicle("PAY-999", "car", assigned_slot="A2", layout_id="car")
        self._set_entry_time("PAY-999", "2026-12-10 10:00:00")

        assessment = vehicle_database.assess_exit_fee("PAY-999", assessment_time="2026-12-10 13:00:00")
        fee_id = assessment["fee"]["id"]
        self.assertEqual(assessment["fee"]["payment_status"], "Unpaid")
        self.assertEqual(assessment["fee"]["total_fee"], 60.0)

        # Unpaid vehicle cannot exit and slot remains assigned
        with self.assertRaisesRegex(PermissionError, "Payment required before exit"):
            vehicle_database.finalize_exit("PAY-999", exit_time="2026-12-10 13:01:00")
        with self.assertRaisesRegex(PermissionError, "Payment required before exit"):
            vehicle_database.finalize_exit_by_fee_id(fee_id, exit_time="2026-12-10 13:01:00")

        self.assertTrue(vehicle_database.is_vehicle_inside("PAY-999"))
        self.assertEqual(vehicle_database.get_assigned_slot("PAY-999"), "A2")

        # Unauthorized pay endpoint must be rejected
        client = TestClient(app)
        unauth_resp = client.post(f"/api/fees/{fee_id}/pay", json={"action": "paid"})
        self.assertEqual(unauth_resp.status_code, 403)
        self.assertTrue(vehicle_database.is_vehicle_inside("PAY-999"))

        # Confirm exit via API before payment must return 402
        blocked_exit = client.post(f"/api/fees/{fee_id}/confirm-exit")
        self.assertEqual(blocked_exit.status_code, 402)
        self.assertTrue(vehicle_database.is_vehicle_inside("PAY-999"))

        # Authorized admin settlement marks Paid; then confirm exit succeeds
        auth_resp = client.post(
            f"/api/fees/{fee_id}/pay",
            headers={"X-Admin-Action": "demo-admin"},
            json={"action": "demo_admin_settlement", "admin_token": "demo-admin-override"},
        )
        self.assertEqual(auth_resp.status_code, 200)
        self.assertEqual(auth_resp.json()["data"]["payment_status"], "Paid")

        with (
            patch.object(parking_routes, "reconcile_layout", return_value={"occupancy": {"total": 1, "empty": 1, "occupied": 0}}),
            patch.object(parking_routes, "draw_parking_layout", return_value="live.jpg"),
        ):
            confirm_resp = client.post(f"/api/fees/{fee_id}/confirm-exit")
        self.assertEqual(confirm_resp.status_code, 200)
        self.assertFalse(vehicle_database.is_vehicle_inside("PAY-999"))
        self.assertIsNone(vehicle_database.get_assigned_slot("PAY-999"))

        # After exit, API returns current_fee=None and retains finalized total_fee
        vehicles_resp = client.get("/api/vehicles")
        rec = next(r for r in vehicles_resp.json()["data"]["records"] if r["plate_number"] == "PAY-999")
        self.assertEqual(rec["status"], "Exited")
        self.assertIsNone(rec["current_fee"])
        self.assertEqual(rec["total_fee"], 60.0)
        self.assertEqual(rec["payment_status"], "Paid")


class FrontendStructureTests(unittest.TestCase):
    def test_vehicle_records_table_and_reports_table_headers(self):
        html = (Path(PROJECT_ROOT) / "static" / "index.html").read_text(encoding="utf-8")

        records_section = re.search(
            r'data-page="records".*?<thead><tr>(.*?)</tr></thead>',
            html,
            flags=re.DOTALL,
        )
        self.assertIsNotNone(records_section)
        records_headers = re.findall(r"<th>(.*?)</th>", records_section.group(1))
        self.assertEqual(
            records_headers,
            [
                "Plate",
                "Vehicle Crop",
                "Plate Crop",
                "Province/Region",
                "Type",
                "Entry",
                "Slot",
                "Status",
                "Exit",
                "Current Fee",
                "Total Fee",
                "Payment",
                "Action",
            ],
        )

        reports_section = re.search(
            r'data-page="reports".*?<thead><tr>(.*?)</tr></thead>',
            html,
            flags=re.DOTALL,
        )
        self.assertIsNotNone(reports_section)
        reports_headers = re.findall(r"<th>(.*?)</th>", reports_section.group(1))
        self.assertNotIn("Current Fee", reports_headers)

    def test_app_js_renders_current_fee_without_client_side_formula(self):
        js = (Path(PROJECT_ROOT) / "static" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("record.current_fee", js)
        self.assertIn("addEmptyRow(body, 13,", js)
        self.assertNotIn("addEmptyRow(body, 12,", js)
        self.assertNotIn("image-vehicle-crop", js)

    def test_no_vehicle_crop_section_in_entry_or_exit_results(self):
        html = (Path(PROJECT_ROOT) / "static" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("entry-image-vehicle-crop", html)
        self.assertNotIn("exit-image-vehicle-crop", html)
        self.assertNotIn("<h2>Vehicle Crop</h2>", html)
        self.assertIn("entry-image-vehicle-detection", html)
        self.assertIn("entry-image-plate-crop", html)


if __name__ == "__main__":
    unittest.main()
