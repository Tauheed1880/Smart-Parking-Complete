SUPPORTED_VEHICLE_TYPES = ("car", "motorcycle", "bus")


def normalize_supported_vehicle_type(vehicle_type):
    normalized = str(vehicle_type or "").strip().lower()
    if normalized not in SUPPORTED_VEHICLE_TYPES:
        raise ValueError(f"Unsupported Vehicle: {vehicle_type}")
    return normalized
