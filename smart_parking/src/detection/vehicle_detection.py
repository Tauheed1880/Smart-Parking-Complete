import os
import cv2
from ultralytics import YOLO

# Load YOLO model only once
model = YOLO("models/yolo11n.pt")

VEHICLE_CLASS_NAMES = {
    2: "car",
    3: "motorcycle",
    5: "bus",
}
VEHICLE_CLASS_IDS = tuple(VEHICLE_CLASS_NAMES)

def detect_vehicle(
    image,
    image_name="uploaded_image.jpg",
    vehicle_folder="output/vehicle_crops",
    bounding_box_folder="output/vehicle_bounding_boxes",
    return_confidences=False,
):
    """
    Detect vehicles from an image.

    Returns:
        annotated_image_path
        vehicle_image_paths (list)
        vehicle_types (list)
        vehicle_confidences (list, when return_confidences is True)
    """

    os.makedirs(vehicle_folder, exist_ok=True)
    os.makedirs(bounding_box_folder, exist_ok=True)

    if image is None:
        raise Exception("Unable to decode uploaded image.")

    frame = image
    filename = os.path.basename(image_name)

    print(f"\nProcessing: {filename}")

    results = model(frame, classes=list(VEHICLE_CLASS_IDS))

    vehicle_count = 0
    vehicle_image_paths = []
    vehicle_types = []
    vehicle_confidences = []

    # ----------------------------
    # Crop Vehicles
    # ----------------------------

    for result in results:

        for box in result.boxes:

            class_id = int(box.cls[0])
            if class_id not in VEHICLE_CLASS_NAMES:
                continue

            confidence = float(box.conf[0])

            if confidence < 0.5:
                continue

            vehicle_type = VEHICLE_CLASS_NAMES[class_id]

            vehicle_count += 1


            x1, y1, x2, y2 = map(int, box.xyxy[0])

            cropped_vehicle = frame[y1:y2, x1:x2]

            if cropped_vehicle.size == 0:
                continue

            original_name = os.path.splitext(filename)[0]
            extension = os.path.splitext(filename)[1]

            vehicle_filename = (
                f"{original_name}_vehicle_{vehicle_count}{extension}"
            )

            vehicle_path = os.path.join(
                vehicle_folder,
                vehicle_filename
            )

            cv2.imwrite(vehicle_path, cropped_vehicle)

            vehicle_image_paths.append(vehicle_path)
            vehicle_types.append(vehicle_type)
            vehicle_confidences.append(confidence)

            print(f"Saved Vehicle: {vehicle_path}, {vehicle_type}")

    # ----------------------------
    # Bounding Boxes
    # ----------------------------

    annotated_image = frame.copy()

    for result in results:
        annotated_image = result.plot()

    annotated_image_path = os.path.join(
        bounding_box_folder,
        filename
    )

    cv2.imwrite(
        annotated_image_path,
        annotated_image
    )

    print(f"Saved Bounding Box Image: {annotated_image_path}")

    if return_confidences:
        return annotated_image_path, vehicle_image_paths, vehicle_types, vehicle_confidences
    return annotated_image_path, vehicle_image_paths, vehicle_types
