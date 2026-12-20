from datetime import datetime, timedelta
import math
import re
from typing import Optional

from fastapi import APIRouter, File, Form, Header, Query, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.database import sqlite_db
from src.parking.draw_parking_layout import draw_parking_layout
from src.parking.parking_reconciliation import (
    ParkingError,
    SUPPORTED_VEHICLE_TYPES,
    get_category,
    initialize_layouts,
    reconcile_layout,
)
from src.parking.parking_service import (
    MAX_UPLOAD_BYTES,
    process_vehicle_entry,
    process_vehicle_exit,
    process_vehicle_image,
    generate_qr_code_data_uri,
)
from src.parking import parking_fee, vehicle_database


class PaymentActionRequest(BaseModel):
    action: Optional[str] = None
    admin_token: Optional[str] = None


class ClientSessionLookupRequest(BaseModel):
    qr_token: str


router = APIRouter(prefix="/api")
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
WEEKDAY_LABELS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
# SQLite strftime('%w'): 0=Sunday .. 6=Saturday -> Monday-first index
WEEKDAY_INDEX = {"1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "0": 6}


@router.on_event("startup")
def initialize_model_layouts():
    reports = initialize_layouts()
    for report in reports:
        print(
            f"{report['category']}: {report['slots_detected']} slots across "
            f"{report['rows_found']} rows; row groups={report['rows']}"
        )
        draw_parking_layout(report["category"])


def error_response(error):
    return JSONResponse(
        status_code=error.status_code,
        content={
            "ok": False,
            "error": {"code": error.code, "message": str(error)},
            "data": error.data,
        },
    )


@router.post("/process-vehicle")
async def process_vehicle(
    file: UploadFile = File(...),
    mode: Optional[str] = Form("auto"),
):
    filename = file.filename or ""
    extension = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension not in ALLOWED_EXTENSIONS:
        return error_response(
            ParkingError("invalid_upload", "Upload a JPG, JPEG, or PNG image.", 415)
        )

    contents = await file.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        return error_response(ParkingError("invalid_upload", "The uploaded file is empty.", 400))
    if len(contents) > MAX_UPLOAD_BYTES:
        return error_response(
            ParkingError("invalid_upload", "The uploaded image exceeds the 10 MB limit.", 413)
        )

    try:
        result = process_vehicle_image(contents, filename, mode=mode or "auto")
        return {"ok": True, "error": None, "data": result}
    except ParkingError as error:
        return error_response(error)


@router.post("/process-entry")
async def process_entry(file: UploadFile = File(...)):
    filename = file.filename or ""
    extension = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension not in ALLOWED_EXTENSIONS:
        return error_response(
            ParkingError("invalid_upload", "Upload a JPG, JPEG, or PNG image.", 415)
        )

    contents = await file.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        return error_response(ParkingError("invalid_upload", "The uploaded file is empty.", 400))
    if len(contents) > MAX_UPLOAD_BYTES:
        return error_response(
            ParkingError("invalid_upload", "The uploaded image exceeds the 10 MB limit.", 413)
        )

    try:
        result = process_vehicle_entry(contents, filename)
        return {"ok": True, "error": None, "data": result}
    except ParkingError as error:
        return error_response(error)


@router.post("/process-exit")
async def process_exit(file: UploadFile = File(...)):
    filename = file.filename or ""
    extension = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension not in ALLOWED_EXTENSIONS:
        return error_response(
            ParkingError("invalid_upload", "Upload a JPG, JPEG, or PNG image.", 415)
        )

    contents = await file.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        return error_response(ParkingError("invalid_upload", "The uploaded file is empty.", 400))
    if len(contents) > MAX_UPLOAD_BYTES:
        return error_response(
            ParkingError("invalid_upload", "The uploaded image exceeds the 10 MB limit.", 413)
        )

    try:
        result = process_vehicle_exit(contents, filename)
        return {"ok": True, "error": None, "data": result}
    except ParkingError as error:
        return error_response(error)


@router.get("/layouts/{vehicle_type}")
def get_layout_status(vehicle_type: str):
    try:
        category = get_category(vehicle_type)
        result = reconcile_layout(vehicle_type)
        return {
            "ok": True,
            "error": None,
            "data": {
                "vehicle_type": vehicle_type.lower(),
                "category": category,
                "selected_layout": result["layout"],
                "occupancy": result["occupancy"],
                "counts": {
                    "total": result["occupancy"]["total"],
                    "empty": result["occupancy"]["empty"],
                    "occupied": result["occupancy"]["occupied"],
                },
                "generation": result["generation"],
            },
        }
    except ParkingError as error:
        return error_response(error)


def _optional_float(value):
    if value is None or value == "":
        return None
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(numeric):
        return None
    return numeric


def _calculate_current_fee_details(
    vehicle: dict,
    fee: Optional[dict],
    current_time_str: str,
) -> dict:
    vehicle = vehicle or {}
    fee = fee or {}
    rate_base_fee = _optional_float(fee.get("rate_base_fee"))
    if rate_base_fee is None:
        rate_base_fee = _optional_float(vehicle.get("rate_base_fee"))
    rate_additional_hourly = _optional_float(fee.get("rate_additional_hourly"))
    if rate_additional_hourly is None:
        rate_additional_hourly = _optional_float(vehicle.get("rate_additional_hourly"))
    return parking_fee.calculate_fee_for_period(
        vehicle_type=vehicle.get("vehicle_type") or fee.get("vehicle_type", ""),
        entry_time_str=vehicle.get("entry_time") or fee.get("entry_time", ""),
        end_time=current_time_str,
        rate_base_fee=rate_base_fee,
        rate_additional_hourly=rate_additional_hourly,
    )


def _enrich_vehicle_record(record: dict, current_time_str: str) -> dict:
    """Attach dynamic current fee data for Inside vehicles without altering total_fee."""
    enriched = dict(record)
    enriched["total_fee"] = _optional_float(enriched.get("total_fee"))

    status = str(enriched.get("status") or "").strip().lower()
    if status == "inside":
        try:
            details = _calculate_current_fee_details(
                enriched,
                enriched,
                current_time_str,
            )
            enriched["current_fee"] = details["total_fee"]
            enriched["current_fee_details"] = details
        except (parking_fee.FeeCalculationError, ValueError):
            enriched["current_fee"] = None
            enriched["current_fee_details"] = None
    else:
        enriched["current_fee"] = None
        enriched["current_fee_details"] = None
    return enriched


@router.get("/vehicles")
def get_vehicle_records(response: Response = None):
    try:
        frame = vehicle_database.load_database()
        if not frame.empty:
            supported = frame["vehicle_type"].astype(str).str.strip().str.casefold().isin(
                SUPPORTED_VEHICLE_TYPES
            )
            frame = frame[supported]
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        records = [
            _enrich_vehicle_record(record, now_str)
            for record in frame.to_dict(orient="records")
        ]
        if response is not None:
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
        return {"ok": True, "error": None, "data": {"records": records}}
    except Exception:
        return JSONResponse(
            status_code=500,
            content={
                "ok": False,
                "error": {"code": "record_error", "message": "Vehicle records could not be loaded."},
                "data": None,
            },
        )


@router.get("/vehicles/{vehicle_record_id}/qr")
def get_active_vehicle_qr(
    vehicle_record_id: int,
    response: Response,
    x_admin_action: Optional[str] = Header(None, alias="X-Admin-Action"),
):
    """Return the existing QR image for an active vehicle to an admin."""
    cache_headers = {"Cache-Control": "no-store, no-cache, must-revalidate"}
    is_admin = bool(
        x_admin_action
        and x_admin_action.strip().lower() in ("demo-admin", "admin-override")
    )
    if not is_admin:
        return JSONResponse(
            status_code=403,
            headers=cache_headers,
            content={
                "ok": False,
                "error": {
                    "code": "unauthorized",
                    "message": "Viewing a vehicle QR requires administrative authorization.",
                },
                "data": None,
            },
        )

    token = vehicle_database.get_active_vehicle_qr_token(vehicle_record_id)
    if token is None:
        return JSONResponse(
            status_code=404,
            headers=cache_headers,
            content={
                "ok": False,
                "error": {
                    "code": "active_qr_unavailable",
                    "message": "No active QR is available for this vehicle.",
                },
                "data": None,
            },
        )

    response.headers.update(cache_headers)
    return {
        "ok": True,
        "error": None,
        "data": {"qr_code": generate_qr_code_data_uri(token)},
    }


@router.get("/layouts/{vehicle_type}/slots")
def get_layout_slots(vehicle_type: str):
    try:
        category = get_category(vehicle_type)
        result = reconcile_layout(vehicle_type)
        slots = []
        for _, source in result["slots"].iterrows():
            slots.append(
                {
                    "slot": str(source.get("slot", "")),
                    "row": str(source.get("row", "")),
                    "column": int(source.get("column", 0)),
                    "status": str(source.get("status", "")),
                    "x1": float(source.get("x1", 0)),
                    "y1": float(source.get("y1", 0)),
                    "x2": float(source.get("x2", 0)),
                    "y2": float(source.get("y2", 0)),
                }
            )
        return {
            "ok": True,
            "error": None,
            "data": {
                "vehicle_type": vehicle_type.lower(),
                "category": category,
                "selected_layout": result["layout"],
                "counts": {
                    "total": result["occupancy"]["total"],
                    "empty": result["occupancy"]["empty"],
                    "occupied": result["occupancy"]["occupied"],
                },
                "occupancy": result["occupancy"],
                "slots": slots,
            },
        }
    except ParkingError as error:
        return error_response(error)


@router.get("/summary")
def get_summary():
    try:
        records = vehicle_database.load_database()
        if not records.empty:
            supported = records["vehicle_type"].astype(str).str.strip().str.casefold().isin(
                SUPPORTED_VEHICLE_TYPES
            )
            records = records[supported]
        statuses = records["status"].astype(str).str.casefold() if not records.empty else []
        inside = records[statuses == "inside"] if not records.empty else records
        exited_count = int((statuses == "exited").sum()) if not records.empty else 0
        vehicles_inside = {"cars": 0, "buses": 0, "motorcycles": 0}
        for vehicle_type in inside.get("vehicle_type", []):
            category = get_category(str(vehicle_type))
            if category == "car":
                vehicles_inside["cars"] += 1
            elif category == "bus":
                vehicles_inside["buses"] += 1
            elif category == "motorcycle":
                vehicles_inside["motorcycles"] += 1

        counts = {"total": 0, "empty": 0, "occupied": 0}
        for vehicle_type in ("car", "bus", "motorcycle"):
            result = reconcile_layout(vehicle_type)
            occupancy = result["occupancy"]
            counts["total"] += int(occupancy["total"])
            counts["occupied"] += int(occupancy["occupied"])
            counts["empty"] += int(occupancy["empty"])

        occupancy_percent = (
            round(100 * counts["occupied"] / counts["total"], 1)
            if counts["total"]
            else 0.0
        )
        return {
            "ok": True,
            "error": None,
            "data": {
                **counts,
                "occupancy_percent": occupancy_percent,
                "total_slots": counts["total"],
                "usable_empty": counts["empty"],
                "vehicles_inside": vehicles_inside,
                "vehicle_totals": {
                    "entries": int(len(records)),
                    "exits": exited_count,
                    "inside": int(len(inside)),
                },
            },
        }
    except ParkingError as error:
        return error_response(error)
    except Exception:
        return JSONResponse(
            status_code=500,
            content={
                "ok": False,
                "error": {"code": "summary_error", "message": "Parking summary could not be loaded."},
                "data": None,
            },
        )


def _resolve_analytics_range(preset, start, end):
    """Map a preset (or custom dates) onto a [start, end] timestamp window."""
    now = datetime.now()
    preset = (preset or "7d").strip().lower()
    if preset == "custom":
        try:
            start_date = datetime.strptime((start or "").strip(), "%Y-%m-%d")
            end_date = datetime.strptime((end or "").strip(), "%Y-%m-%d")
        except (TypeError, ValueError):
            return None
        if start_date > end_date:
            start_date, end_date = end_date, start_date
        return (
            preset,
            start_date.strftime("%Y-%m-%d 00:00:00"),
            end_date.strftime("%Y-%m-%d 23:59:59"),
        )
    if preset == "today":
        days_back = 0
    elif preset == "30d":
        days_back = 29
    else:
        preset = "7d"
        days_back = 6
    start_date = now - timedelta(days=days_back)
    return (
        preset,
        start_date.strftime("%Y-%m-%d 00:00:00"),
        now.strftime("%Y-%m-%d 23:59:59"),
    )


@router.get("/analytics")
def get_analytics(
    date_range: str = Query("7d", alias="range"),
    start: Optional[str] = None,
    end: Optional[str] = None,
):
    resolved = _resolve_analytics_range(date_range, start, end)
    if resolved is None:
        return JSONResponse(
            status_code=400,
            content={
                "ok": False,
                "error": {"code": "invalid_range", "message": "Provide a valid start and end date."},
                "data": None,
            },
        )
    preset, start_ts, end_ts = resolved
    type_parameters = tuple(SUPPORTED_VEHICLE_TYPES)
    supported_type_filter = "LOWER(TRIM(vehicle_type)) IN (?, ?, ?)"
    range_parameters = (start_ts, end_ts, *type_parameters)
    try:
        connection = sqlite_db.get_connection()
        try:
            type_rows = connection.execute(
                f"""
                SELECT vehicle_type, COUNT(*) AS count
                FROM vehicle_records
                WHERE entry_time >= ? AND entry_time <= ? AND {supported_type_filter}
                GROUP BY vehicle_type
                """,
                range_parameters,
            ).fetchall()
            weekday_rows = connection.execute(
                f"""
                SELECT strftime('%w', entry_time) AS weekday, COUNT(*) AS count
                FROM vehicle_records
                WHERE entry_time >= ? AND entry_time <= ? AND {supported_type_filter}
                GROUP BY weekday
                """,
                range_parameters,
            ).fetchall()
            hour_rows = connection.execute(
                f"""
                SELECT CAST(strftime('%H', entry_time) AS INTEGER) AS hour, COUNT(*) AS count
                FROM vehicle_records
                WHERE entry_time >= ? AND entry_time <= ? AND {supported_type_filter}
                GROUP BY hour
                """,
                range_parameters,
            ).fetchall()
        finally:
            connection.close()

        vehicle_types = {"bus": 0, "car": 0, "motorcycle": 0}
        total_entries = 0
        for row in type_rows:
            count = int(row["count"])
            total_entries += count
            try:
                category = get_category(str(row["vehicle_type"]))
            except ParkingError:
                continue
            if category in vehicle_types:
                vehicle_types[category] += count

        weekday_counts = [0] * 7
        for row in weekday_rows:
            index = WEEKDAY_INDEX.get(str(row["weekday"]))
            if index is not None:
                weekday_counts[index] += int(row["count"])

        hour_counts = [0] * 24
        for row in hour_rows:
            hour = int(row["hour"] or 0)
            if 0 <= hour < 24:
                hour_counts[hour] += int(row["count"])

        return {
            "ok": True,
            "error": None,
            "data": {
                "preset": preset,
                "date_range": {"start": start_ts, "end": end_ts},
                "total_entries": total_entries,
                "vehicle_types": vehicle_types,
                "daily": [
                    {"label": WEEKDAY_LABELS[index], "count": weekday_counts[index]}
                    for index in range(7)
                ],
                "hourly": [{"hour": hour, "count": hour_counts[hour]} for hour in range(24)],
            },
        }
    except Exception:
        return JSONResponse(
            status_code=500,
            content={
                "ok": False,
                "error": {"code": "analytics_error", "message": "Analytics could not be loaded."},
                "data": None,
            },
        )


@router.get("/fees/{fee_id}")
def get_fee(fee_id: int):
    fee = parking_fee.get_fee_by_id(fee_id)
    if fee is None:
        return JSONResponse(
            status_code=404,
            content={
                "ok": False,
                "error": {"code": "fee_not_found", "message": "Fee record not found."},
                "data": None,
            },
        )
    return {"ok": True, "error": None, "data": fee}


@router.post("/client/parking-sessions/lookup")
def get_client_parking_session(
    lookup: ClientSessionLookupRequest,
    response: Response,
):
    """Look up one parking session using the session's paired QR capability.

    This project has no end-user identity system. The unguessable per-session
    QR token is therefore the access proof and resolves only its stored session.
    """
    qr_token = str(lookup.qr_token or "").strip()
    valid_qr_token = re.fullmatch(r"[A-Za-z0-9_-]{40,64}", qr_token)
    if not valid_qr_token:
        return JSONResponse(
            status_code=404,
            content={
                "ok": False,
                "error": {"code": "session_not_found", "message": "Parking session not found."},
                "data": None,
            },
        )

    session = vehicle_database.get_session_by_qr_token(qr_token)
    if session is None:
        return JSONResponse(
            status_code=404,
            content={
                "ok": False,
                "error": {"code": "session_not_found", "message": "Parking session not found."},
                "data": None,
            },
        )

    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    vehicle = dict(session.get("vehicle") or {})
    fee = session.get("fee")
    if str(vehicle.get("status") or "").strip().lower() == "inside":
        current_time_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        try:
            details = _calculate_current_fee_details(
                vehicle,
                fee,
                current_time_str,
            )
        except (parking_fee.FeeCalculationError, ValueError):
            details = None

        fee_data = dict(fee or {})
        fee_data["current_fee"] = details["total_fee"] if details else None
        fee_data["current_fee_details"] = details
        fee = fee_data

    return {
        "ok": True,
        "error": None,
        "data": {
            **session,
            "vehicle": vehicle,
            "fee": fee,
            "qr_code": generate_qr_code_data_uri(qr_token),
        },
    }


@router.post("/fees/{fee_id}/pay")
def pay_fee(
    fee_id: int,
    request_data: Optional[PaymentActionRequest] = None,
    x_admin_action: Optional[str] = Header(None, alias="X-Admin-Action"),
):
    # Enforce administrative/demo verification
    is_admin = (
        (x_admin_action and x_admin_action.strip().lower() in ("demo-admin", "admin-override"))
        or (request_data and request_data.admin_token and request_data.admin_token.strip().lower() == "demo-admin-override")
    )
    if not is_admin:
        return JSONResponse(
            status_code=403,
            content={
                "ok": False,
                "error": {
                    "code": "unauthorized",
                    "message": "Manual payment updates require verified administrative authorization.",
                },
                "data": None,
            },
        )
    try:
        updated = parking_fee.mark_fee_paid(fee_id, admin_auth=True)
        return {"ok": True, "error": None, "data": updated}
    except ValueError as exc:
        return JSONResponse(
            status_code=404,
            content={
                "ok": False,
                "error": {"code": "fee_not_found", "message": str(exc)},
                "data": None,
            },
        )
    except Exception as exc:
        return JSONResponse(
            status_code=500,
            content={
                "ok": False,
                "error": {"code": "payment_error", "message": f"Payment status could not be updated: {exc}"},
                "data": None,
            },
        )


@router.post("/fees/{fee_id}/confirm-exit")
def confirm_exit(
    fee_id: int,
    x_admin_action: Optional[str] = Header(None, alias="X-Admin-Action"),
):
    """Confirm departure of a paid vehicle and release its parking slot."""
    try:
        result = vehicle_database.finalize_exit_by_fee_id(fee_id)
        category = get_category(str(result["vehicle_type"]))
        if str(result["layout_id"]).strip().lower() != category:
            raise ParkingError("assignment_conflict", "The exited vehicle layout does not match its category.", 409)
        assigned_slot = str(result["assigned_slot"] or "")
        reconcile_layout(category)
        if assigned_slot:
            try:
                draw_parking_layout(category, assigned_slot)
            except Exception:
                pass
        return {"ok": True, "error": None, "data": result}
    except PermissionError as exc:
        return JSONResponse(
            status_code=402,
            content={
                "ok": False,
                "error": {"code": "payment_required", "message": str(exc)},
                "data": None,
            },
        )
    except ValueError as exc:
        return JSONResponse(
            status_code=404,
            content={
                "ok": False,
                "error": {"code": "not_found", "message": str(exc)},
                "data": None,
            },
        )
    except Exception as exc:
        return JSONResponse(
            status_code=500,
            content={
                "ok": False,
                "error": {"code": "exit_error", "message": f"Exit could not be confirmed: {exc}"},
                "data": None,
            },
        )
