const state = {
  page: "dashboard",
  records: [],
  summary: null,
  layouts: {},
  activeLayout: "car",
  lastResult: null,
  lastExitResult: null,
  analytics: null,
  analyticsRange: "7d",
};

const pageInfo = {
  dashboard: ["Dashboard", "Current parking activity and capacity."],
  entry: ["Vehicle Entry", "Upload incoming vehicle image to assign parking slot."],
  exit: ["Vehicle Exit", "Upload departing vehicle image to verify fee and authorize exit."],
  records: ["Vehicle Records", "Search and filter the vehicle history."],
  layout: ["Parking Layout", "Review reconciled slot status by vehicle category."],
  reports: ["Parking History / Reports", "Review completed parking sessions."],
  analytics: ["Analytics", "Vehicle entry trends and traffic patterns from stored records."],
};

const statusText = (value) => String(value || "").trim();
const el = (id) => document.getElementById(id);

function showFeedback(element, message, kind = "") {
  if (!element) return;
  element.textContent = message;
  element.className = `feedback ${kind}`.trim();
  element.hidden = !message;
}

async function apiData(url, options) {
  const method = (options?.method || "GET").toUpperCase();
  const fetchOptions = method === "GET" ? { cache: "no-store", ...options } : options;
  const response = await fetch(url, fetchOptions);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response.");
  }
  if (!response.ok || payload.ok !== true) {
    const error = new Error(payload.error?.message || `Request failed (${response.status}).`);
    error.code = payload.error?.code;
    error.data = payload.data ?? payload.error?.data ?? payload.detail?.data ?? payload.detail;
    throw error;
  }
  return payload.data;
}

function partialVehicleData(error) {
  const candidates = [
    error?.data,
    error?.data?.data,
    error?.data?.detail?.data,
  ];
  return candidates.find((data) => data && typeof data === "object" && (
    data.partial_detection === true ||
    Boolean(data.vehicle_type || data.images?.vehicle_detection)
  )) || null;
}

function setPage(page) {
  if (!pageInfo[page]) return;
  state.page = page;
  document.querySelectorAll("[data-page]").forEach((section) => {
    section.hidden = section.dataset.page !== page;
  });
  document.querySelectorAll("[data-page-nav]").forEach((button) => {
    const active = button.dataset.pageNav === page;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  el("page-title").textContent = pageInfo[page][0];
  el("page-subtitle").textContent = pageInfo[page][1];
  if (page === "records") loadRecords();
  if (page === "layout") loadLayout(state.activeLayout);
  if (page === "analytics") loadAnalytics();
}

function updateClock() {
  const clock = el("live-clock");
  const now = new Date();
  clock.dateTime = now.toISOString();
  clock.textContent = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(now);
}

function sortedByEntry(records) {
  return [...records].sort((left, right) => {
    const leftTime = Date.parse(String(left.entry_time || "").replace(" ", "T")) || 0;
    const rightTime = Date.parse(String(right.entry_time || "").replace(" ", "T")) || 0;
    return rightTime - leftTime;
  });
}

function addCell(row, value, className = "") {
  const cell = document.createElement("td");
  cell.textContent = statusText(value) || "—";
  if (className) cell.className = className;
  row.append(cell);
}

function setResponsiveLabels(row, labels) {
  [...row.children].forEach((cell, index) => {
    cell.dataset.label = labels[index] || "";
  });
}

function addEmptyRow(body, columns, message) {
  body.replaceChildren();
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "empty-cell";
  cell.colSpan = columns;
  cell.textContent = message;
  row.append(cell);
  body.append(row);
}

function openLightbox(url, alt) {
  let overlay = el("image-lightbox");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "image-lightbox";
    overlay.className = "lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Expanded image");
    overlay.addEventListener("click", () => { overlay.hidden = true; });
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "lightbox-close";
    closeButton.textContent = "×";
    closeButton.setAttribute("aria-label", "Close expanded image");
    closeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      overlay.hidden = true;
    });
    const image = document.createElement("img");
    image.id = "image-lightbox-image";
    overlay.append(closeButton, image);
    document.body.append(overlay);
  }
  const image = el("image-lightbox-image");
  image.src = url;
  image.alt = alt || "Enlarged image";
  overlay.hidden = false;
}

function addImageCell(row, path, alt) {
  const cell = document.createElement("td");
  const url = path ? projectOutputUrl(path) : "";
  if (!url) {
    cell.textContent = "—";
    row.append(cell);
    return;
  }
  const thumb = document.createElement("img");
  thumb.className = "thumb";
  thumb.src = url;
  thumb.alt = alt;
  thumb.loading = "lazy";
  thumb.addEventListener("click", () => openLightbox(url, alt));
  cell.append(thumb);
  row.append(cell);
}

function renderRecentActivity(records) {
  const body = el("recent-activity-body");
  const latest = sortedByEntry(records).slice(0, 8);
  if (!latest.length) {
    addEmptyRow(body, 6, "No parking activity is available yet.");
    return;
  }
  body.replaceChildren();
  for (const record of latest) {
    const row = document.createElement("tr");
    addCell(row, record.plate_number);
    addCell(row, record.province || "—");
    addCell(row, record.vehicle_type);
    addCell(row, record.assigned_slot);
    addCell(row, record.entry_time);
    addCell(row, record.status, `record-status status-chip ${String(record.status).toLowerCase()}`);
    setResponsiveLabels(row, ["Plate", "Province / Region", "Type", "Slot", "Entry Time", "Status"]);
    body.append(row);
  }
}

function displayExitTime(record) {
  if (!record) return "—";
  const status = String(record.status || "").toLowerCase();
  if (status === "inside") return "—";
  return record.exit_time || "—";
}

function formatFee(value) {
  return value !== null && value !== undefined && value !== "" ? `Rs. ${value}` : "-";
}

function renderRecords(records) {
  const body = el("vehicle-records-body");
  const search = el("record-search").value.trim().toLowerCase();
  const type = el("record-type-filter").value;
  const status = el("record-status-filter").value;
  const filtered = sortedByEntry(records).filter((record) => {
    const matchesPlate = String(record.plate_number || "").toLowerCase().includes(search);
    const matchesType = type === "all" || String(record.vehicle_type || "") === type;
    const matchesStatus = status === "all" || String(record.status || "") === status;
    return matchesPlate && matchesType && matchesStatus;
  });
  el("records-count").textContent = `${filtered.length} of ${records.length} records`;
  if (!filtered.length) {
    addEmptyRow(body, 13, "No records match the selected search and filters.");
    return;
  }
  body.replaceChildren();
  for (const record of filtered) {
    const row = document.createElement("tr");
    const isInside = String(record.status || "").toLowerCase() === "inside";
    addCell(row, record.plate_number);
    addImageCell(row, record.vehicle_crop_path, "Vehicle crop");
    addImageCell(row, record.plate_crop_path, "Number plate crop");
    addCell(row, record.province || "—");
    addCell(row, record.vehicle_type);
    addCell(row, record.entry_time);
    addCell(row, record.assigned_slot);
    addCell(row, record.status, `record-status status-chip ${String(record.status).toLowerCase()}`);
    addCell(row, displayExitTime(record));
    addCell(row, isInside ? formatFee(record.current_fee) : "-");
    addCell(row, isInside ? "-" : formatFee(record.total_fee));
    addCell(row, record.payment_status || "—", `record-status status-chip ${String(record.payment_status || "").toLowerCase()}`);

    const actionCell = document.createElement("td");
    if (record.fee_id && isInside) {
      if (String(record.payment_status).toLowerCase() !== "paid") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "primary-button button-small";
        btn.textContent = "Admin Settle";
        btn.onclick = async () => {
          const feeToSettle = (record.total_fee !== null && record.total_fee !== undefined && record.total_fee !== "")
            ? record.total_fee
            : (record.current_fee ?? 0);
          if (!confirm(`Settle fee of Rs. ${feeToSettle} for ${record.plate_number}?`)) return;
          try {
            await apiData(`/api/fees/${record.fee_id}/pay`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Admin-Action": "demo-admin" },
              body: JSON.stringify({ action: "demo_admin_settlement", admin_token: "demo-admin-override" }),
            });
            await loadRecords();
          } catch (err) {
            alert(err.message);
          }
        };
        actionCell.append(btn);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "primary-button button-success button-small";
        btn.textContent = "Confirm Exit";
        btn.onclick = async () => {
          try {
            await apiData(`/api/fees/${record.fee_id}/confirm-exit`, {
              method: "POST",
              headers: { "X-Admin-Action": "demo-admin" },
            });
            await loadRecords();
            await loadSummary();
            const cat = record.layout_id;
            if (cat) {
              state.layouts[cat] = null;
              if (state.page === "layout" && state.activeLayout === cat) await loadLayout(cat, true);
            }
          } catch (err) {
            alert(err.message);
          }
        };
        actionCell.append(btn);
      }
    } else {
      actionCell.textContent = record.status === "Exited" ? "Completed" : "—";
    }
    if (isInside && !record.fee_id) actionCell.replaceChildren();
    if (isInside) {
      const viewQrButton = document.createElement("button");
      viewQrButton.type = "button";
      viewQrButton.className = "primary-button button-small button-block";
      viewQrButton.textContent = "View QR";
      viewQrButton.disabled = !record.id;
      viewQrButton.addEventListener("click", async () => {
        viewQrButton.disabled = true;
        try {
          const data = await apiData(`/api/vehicles/${encodeURIComponent(record.id)}/qr`, {
            headers: { "X-Admin-Action": "demo-admin" },
          });
          if (!data.qr_code) throw new Error("No active QR is available for this vehicle.");
          openLightbox(data.qr_code, `Parking QR code for ${record.plate_number || "this vehicle"}`);
        } catch (err) {
          alert(err.message || "The vehicle QR could not be loaded.");
        } finally {
          viewQrButton.disabled = false;
        }
      });
      actionCell.append(viewQrButton);
    }
    row.append(actionCell);
    setResponsiveLabels(row, [
      "Plate",
      "Vehicle Crop",
      "Plate Crop",
      "Province / Region",
      "Type",
      "Entry",
      "Slot",
      "Status",
      "Exit",
      "Current Fee",
      "Total Fee",
      "Payment",
      "Action",
    ]);
    body.append(row);
  }
}

function updateFilterOptions(select, values, label) {
  const selected = select.value;
  const unique = [...new Set(values.map(String).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  select.replaceChildren(new Option(label, "all"));
  for (const value of unique) select.add(new Option(value, value));
  select.value = unique.includes(selected) ? selected : "all";
}

function renderReports(records) {
  const inside = records.filter((record) => String(record.status).toLowerCase() === "inside");
  const exited = records.filter((record) => String(record.status).toLowerCase() === "exited");
  el("report-entries").textContent = String(records.length);
  el("report-exits").textContent = String(exited.length);
  el("report-inside").textContent = String(inside.length);

  const body = el("completed-sessions-body");
  const completed = sortedByEntry(exited);
  if (!completed.length) {
    addEmptyRow(body, 13, "No completed parking sessions are available yet.");
    return;
  }
  body.replaceChildren();
  for (const record of completed) {
    const row = document.createElement("tr");
    addCell(row, record.plate_number);
    addImageCell(row, record.vehicle_crop_path, "Vehicle crop");
    addImageCell(row, record.plate_crop_path, "Number plate crop");
    addCell(row, record.vehicle_type);
    addCell(row, record.assigned_slot);
    addCell(row, record.entry_time);
    addCell(row, record.exit_time);
    addCell(row, durationText(record.entry_time, record.exit_time));
    addCell(row, record.base_fee ? `Rs. ${record.base_fee}` : "—");
    addCell(row, record.additional_fee ? `Rs. ${record.additional_fee}` : "—");
    addCell(row, record.total_fee ? `Rs. ${record.total_fee}` : "—");
    addCell(row, record.payment_status || "Unpaid", `record-status status-chip ${String(record.payment_status || "").toLowerCase()}`);

    const actionCell = document.createElement("td");
    if (record.fee_id && String(record.payment_status).toLowerCase() !== "paid") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary-button button-small";
      btn.textContent = "Admin Settle";
      btn.title = "Authorize administrative/demo cash settlement";
      btn.addEventListener("click", async () => {
        if (!confirm(`Settle payment for ${record.plate_number} (Rs. ${record.total_fee || 0}) as authorized admin?`)) return;
        try {
          await apiData(`/api/fees/${record.fee_id}/pay`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Admin-Action": "demo-admin",
            },
            body: JSON.stringify({ action: "demo_admin_settlement", admin_token: "demo-admin-override" }),
          });
          await loadRecords();
        } catch (err) {
          alert(`Payment update failed: ${err.message}`);
        }
      });
      actionCell.append(btn);
    } else {
      actionCell.textContent = String(record.payment_status).toLowerCase() === "paid" ? "Settled" : "—";
    }
    row.append(actionCell);
    setResponsiveLabels(row, [
      "Plate",
      "Vehicle Crop",
      "Plate Crop",
      "Type",
      "Slot",
      "Entry Time",
      "Exit Time",
      "Duration",
      "Base Fee",
      "Additional Fee",
      "Total Fee",
      "Payment",
      "Action",
    ]);
    body.append(row);
  }
}

function durationText(entry, exit) {
  const start = Date.parse(String(entry || "").replace(" ", "T"));
  const end = Date.parse(String(exit || "").replace(" ", "T"));
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "Not available";
  let minutes = Math.max(0, Math.floor((end - start) / 60000));
  const days = Math.floor(minutes / 1440);
  minutes %= 1440;
  const hours = Math.floor(minutes / 60);
  minutes %= 60;
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

async function loadRecords() {
  try {
    const data = await apiData("/api/vehicles");
    state.records = Array.isArray(data.records) ? data.records : [];
    updateFilterOptions(el("record-type-filter"), state.records.map((record) => record.vehicle_type), "All types");
    updateFilterOptions(el("record-status-filter"), state.records.map((record) => record.status), "All statuses");
    renderRecords(state.records);
    renderRecentActivity(state.records);
    renderReports(state.records);
    showFeedback(el("records-feedback"), "");
    return state.records;
  } catch (error) {
    showFeedback(el("records-feedback"), error.message, "error");
    showFeedback(el("global-feedback"), error.message, "error");
    return null;
  }
}

async function loadSummary() {
  try {
    const summary = await apiData("/api/summary");
    state.summary = summary;
    el("summary-total").textContent = String(summary.total_slots ?? 0);
    el("summary-occupied").textContent = String(summary.occupied ?? 0);
    el("summary-available").textContent = String(summary.empty ?? 0);
    const percent = Number(summary.occupancy_percent || 0);
    el("summary-percent").textContent = `${percent.toFixed(1)}%`;
    el("summary-progress").style.width = `${Math.max(0, Math.min(100, percent))}%`;
    el("summary-progress").parentElement.setAttribute("aria-valuenow", String(percent));
    el("summary-progress-label").textContent = `${percent.toFixed(1)}% occupied`;
    const inside = summary.vehicles_inside || {};
    el("inside-cars").textContent = String(inside.cars ?? 0);
    el("inside-buses").textContent = String(inside.buses ?? 0);
    el("inside-motorcycles").textContent = String(inside.motorcycles ?? 0);
    showFeedback(el("global-feedback"), "");
    return summary;
  } catch (error) {
    showFeedback(el("global-feedback"), error.message, "error");
    return null;
  }
}

function projectOutputUrl(path) {
  if (!path) return "";
  const normalized = String(path).replaceAll("\\", "/");
  if (normalized.startsWith("/output/")) return normalized;
  if (normalized.startsWith("output/")) return `/${normalized}`;
  return `/output/${normalized.replace(/^\/+/, "")}`;
}

function releaseLocalPreview(image) {
  const previewUrl = image.dataset?.localPreviewUrl;
  if (!previewUrl) return;
  URL.revokeObjectURL(previewUrl);
  delete image.dataset.localPreviewUrl;
}

function showLocalPreview(imageId, file) {
  const image = el(imageId);
  if (!image || !file) return;
  releaseLocalPreview(image);

  const placeholder = image.nextElementSibling;
  const previewUrl = URL.createObjectURL(file);
  image.dataset.localPreviewUrl = previewUrl;
  image.onload = () => {
    image.hidden = false;
    if (placeholder) placeholder.hidden = true;
  };
  image.onerror = () => {
    image.hidden = true;
    image.removeAttribute("src");
    releaseLocalPreview(image);
    if (placeholder) {
      placeholder.textContent = "Original image is not available.";
      placeholder.hidden = false;
    }
  };
  if (placeholder) {
    placeholder.textContent = "Loading image…";
    placeholder.hidden = false;
  }
  image.hidden = true;
  image.src = previewUrl;
}

function wireFilePreview(inputId, imageId, labelId) {
  const input = el(inputId);
  const label = el(labelId);
  if (!input || !label) return;
  input.addEventListener("change", () => {
    const file = input.files[0];
    label.textContent = file ? file.name : "No file selected";
    if (file) showLocalPreview(imageId, file);
  });
}

function showMedia(imageId, url, placeholderText) {
  const image = el(imageId);
  if (!image) return;
  releaseLocalPreview(image);
  const placeholder = image.nextElementSibling;
  image.onload = () => {
    image.hidden = false;
    if (placeholder) placeholder.hidden = true;
  };
  image.onerror = () => {
    image.hidden = true;
    image.removeAttribute("src");
    if (placeholder) {
      placeholder.textContent = "Image is not available for this request.";
      placeholder.hidden = false;
    }
  };
  if (!url) {
    image.hidden = true;
    image.removeAttribute("src");
    if (placeholder) {
      placeholder.textContent = placeholderText;
      placeholder.hidden = false;
    }
    return;
  }
  if (placeholder) {
    placeholder.textContent = "Loading image…";
    placeholder.hidden = false;
  }
  image.hidden = true;
  image.src = projectOutputUrl(url);
}

/* ============================================================
   Vehicle Entry – form handler and result rendering
   ============================================================ */

function formatConfidence(value) {
  if (value === null || value === undefined || value === "") return "Not available";
  const confidence = Number(value);
  return Number.isFinite(confidence) ? confidence.toFixed(2) : "Not available";
}

function renderVehicleDetectionMedia(pagePrefix, data) {
  const images = data.images || {};
  showMedia(`${pagePrefix}-image-original`, images.original, "Not available");
  showMedia(`${pagePrefix}-image-vehicle-detection`, images.vehicle_detection, "Not available");
  el(`${pagePrefix}-detected-vehicle-type`).textContent = data.vehicle_type || "Not available";
  el(`${pagePrefix}-vehicle-confidence`).textContent = formatConfidence(data.vehicle_confidence);
}

function renderPlateDetectionMedia(pagePrefix, data) {
  const images = data.images || {};
  const plate = data.plate_result || {};
  const plateDetected = data.plate_detected === true || Boolean(images.plate_crop || plate.plate_number);
  const unavailableText = plateDetected ? "Not available" : "Not detected";

  showMedia(
    `${pagePrefix}-image-plate-detection`,
    plateDetected ? images.plate_detection : null,
    unavailableText,
  );
  showMedia(
    `${pagePrefix}-image-plate-crop`,
    plateDetected ? images.plate_crop : null,
    unavailableText,
  );
}

function renderPartialVehicleResult(pagePrefix, data) {
  const plate = data.plate_result || {};
  renderVehicleDetectionMedia(pagePrefix, data);
  renderPlateDetectionMedia(pagePrefix, data);
  el(`${pagePrefix}-detected-plate-number`).textContent = plate.plate_number || "Not available";
  el(`${pagePrefix}-ocr-confidence`).textContent = formatConfidence(data.ocr_confidence ?? plate.confidence);

  if (pagePrefix === "entry") {
    clearEntryQr();
    el("entry-detected-province").textContent = "Not available";
    el("entry-assigned-slot-display").textContent = "Not available";
    el("entry-info-plate").textContent = "Not available";
    el("entry-info-province").textContent = "Not available";
    el("entry-info-type").textContent = data.vehicle_type || "Not available";
    el("entry-info-status").textContent = "Not processed";
    el("entry-info-entry").textContent = "Not available";
    el("entry-info-slot").textContent = "Not available";
    return;
  }

  el("exit-auth-status-card").textContent = "Not processed";
  el("exit-auth-status-card").style.color = "";
  el("exit-total-fee-card").textContent = "—";
  el("exit-info-plate").textContent = "Not available";
  el("exit-info-province").textContent = "Not available";
  el("exit-info-type").textContent = data.vehicle_type || "Not available";
  el("exit-info-status").textContent = "Not processed";
  el("exit-info-entry").textContent = "Not available";
  el("exit-info-slot").textContent = "Not available";
  el("exit-info-exit").textContent = "—";
  el("exit-info-duration").textContent = "—";
  el("exit-info-base-fee").textContent = "—";
  el("exit-info-additional-fee").textContent = "—";
  el("exit-info-total-fee").textContent = "—";
  el("exit-info-payment-status").textContent = "—";
  el("exit-auth-banner").hidden = true;
  el("exit-actions").hidden = true;
  el("exit-settle-btn").hidden = true;
  el("exit-confirm-btn").hidden = true;
}

function renderEntryResult(data, record) {
  const plate = data.plate_result || {};
  const fee = data.fee || {};

  renderVehicleDetectionMedia("entry", data);
  renderPlateDetectionMedia("entry", data);

  el("entry-detected-plate-number").textContent = plate.plate_number || "Not available";
  el("entry-detected-province").textContent = plate.province || "Not available";
  el("entry-assigned-slot-display").textContent = data.assigned_slot || "Not available";
  const confidence = data.ocr_confidence ?? plate.confidence;
  el("entry-ocr-confidence").textContent = formatConfidence(confidence);

  const vehicle = record || {};
  el("entry-info-plate").textContent = vehicle.plate_number || plate.plate_number || "Not available";
  el("entry-info-province").textContent = vehicle.province || plate.province || "Not available";
  el("entry-info-type").textContent = vehicle.vehicle_type || data.vehicle_type || "Not available";
  el("entry-info-status").textContent = vehicle.status || data.status || "Inside";
  el("entry-info-entry").textContent = vehicle.entry_time || fee.entry_time || "Not available";
  el("entry-info-slot").textContent = vehicle.assigned_slot || data.assigned_slot || "Not available";

  const qrTicket = el("entry-qr-ticket");
  const qrImage = el("entry-qr-code");
  const sessionId = String(data.session_id || vehicle.session_id || "");
  if (data.qr_code && sessionId) {
    qrImage.src = data.qr_code;
    qrImage.alt = `QR code for parking session ${sessionId}`;
    el("entry-session-id").textContent = sessionId;
    qrTicket.hidden = false;
  } else {
    clearEntryQr();
  }
}

function clearEntryQr() {
  const qrTicket = el("entry-qr-ticket");
  const qrImage = el("entry-qr-code");
  qrTicket.hidden = true;
  qrImage.removeAttribute("src");
  qrImage.alt = "QR code for this parking session";
  el("entry-session-id").textContent = "";
}

el("entry-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = el("entry-vehicle-image").files[0];
  if (!file) {
    showFeedback(el("entry-detection-feedback"), "Choose a vehicle image first.", "error");
    return;
  }
  showLocalPreview("entry-image-original", file);
  const formData = new FormData();
  formData.append("file", file);
  el("entry-process-button").disabled = true;
  el("entry-process-spinner").hidden = false;
  showFeedback(el("entry-detection-feedback"), "");
  clearEntryQr();
  try {
    const result = await apiData("/api/process-entry", { method: "POST", body: formData });
    state.lastResult = result;
    const records = await loadRecords();
    const plate = result.plate_result?.plate_number;
    const matches = (records || []).filter((r) =>
      String(r.plate_number).toUpperCase() === String(plate || "").toUpperCase()
    );
    const latestMatch = matches[matches.length - 1];
    if (latestMatch) {
      const searchEl = el("record-search");
      const typeEl = el("record-type-filter");
      const statusEl = el("record-status-filter");
      const hiddenBySearch = searchEl.value.trim() && !String(latestMatch.plate_number || "").toLowerCase().includes(searchEl.value.trim().toLowerCase());
      const hiddenByType = typeEl.value !== "all" && String(latestMatch.vehicle_type || "") !== typeEl.value;
      const hiddenByStatus = statusEl.value !== "all" && String(latestMatch.status || "") !== statusEl.value;
      if (hiddenBySearch || hiddenByType || hiddenByStatus) {
        searchEl.value = "";
        typeEl.value = "all";
        statusEl.value = "all";
        renderRecords(state.records);
      }
    }
    renderEntryResult(result, latestMatch);
    await loadSummary();
    if (result.action === "entry" && result.selected_layout?.category) {
      showFeedback(el("entry-detection-feedback"), `Vehicle entry recorded. Slot assigned: ${result.assigned_slot}`, "");
      const category = result.selected_layout.category;
      state.layouts[category] = null;
      if (state.page === "layout" && state.activeLayout === category) await loadLayout(category, true);
    }
  } catch (error) {
    const partialData = partialVehicleData(error);
    if (partialData) {
      state.lastResult = null;
      renderPartialVehicleResult("entry", partialData);
    }
    showFeedback(el("entry-detection-feedback"), error.message, "error");
  } finally {
    el("entry-process-spinner").hidden = true;
    el("entry-process-button").disabled = false;
  }
});

/* ============================================================
   Vehicle Exit – form handler, result rendering, action buttons
   ============================================================ */

function renderExitResult(data, record) {
  const plate = data.plate_result || {};
  const fee = data.fee || {};
  const vehicle = record || {};

  renderVehicleDetectionMedia("exit", data);
  renderPlateDetectionMedia("exit", data);

  el("exit-detected-plate-number").textContent = plate.plate_number || "Not available";
  const confidence = data.ocr_confidence ?? plate.confidence;
  el("exit-ocr-confidence").textContent = formatConfidence(confidence);

  // Authorization status card and total fee card
  const isBlocked = data.action === "exit_blocked";
  const isAuthorized = data.action === "exit" && data.exit_authorized === true;
  if (isBlocked) {
    el("exit-auth-status-card").textContent = "Payment Blocked";
    el("exit-auth-status-card").style.color = "var(--occupied, #e74c3c)";
  } else if (isAuthorized) {
    el("exit-auth-status-card").textContent = "Payment Paid — Exit Authorized";
    el("exit-auth-status-card").style.color = "var(--available, #2d704e)";
  } else {
    el("exit-auth-status-card").textContent = "—";
    el("exit-auth-status-card").style.color = "";
  }

  const totalFee = fee.total_fee ?? vehicle.total_fee;
  el("exit-total-fee-card").textContent = (totalFee !== undefined && totalFee !== null && totalFee !== "")
    ? `Rs. ${totalFee}`
    : "—";

  // Information grid
  el("exit-info-plate").textContent = vehicle.plate_number || plate.plate_number || "Not available";
  el("exit-info-province").textContent = vehicle.province || plate.province || "Not available";
  el("exit-info-type").textContent = vehicle.vehicle_type || data.vehicle_type || "Not available";

  if (isBlocked) {
    el("exit-info-status").textContent = "Inside (Exit Blocked)";
  } else if (isAuthorized) {
    el("exit-info-status").textContent = "Exited";
  } else {
    el("exit-info-status").textContent = vehicle.status || "—";
  }

  el("exit-info-entry").textContent = vehicle.entry_time || fee.entry_time || "Not available";
  el("exit-info-slot").textContent = vehicle.assigned_slot || data.assigned_slot || "Not available";

  // Exit time: show actual time only if finalized (exited), otherwise pending message
  if (isBlocked) {
    el("exit-info-exit").textContent = "Not Exited (Pending Payment)";
  } else if (isAuthorized) {
    el("exit-info-exit").textContent = vehicle.exit_time || fee.exit_time || "Just now";
  } else {
    const vehicleStatus = String(vehicle.status || "").toLowerCase();
    if (vehicleStatus === "inside") {
      el("exit-info-exit").textContent = "Not Exited (Pending Payment)";
    } else {
      el("exit-info-exit").textContent = vehicle.exit_time || "—";
    }
  }

  // Duration
  const duration = fee.duration_minutes ?? vehicle.duration_minutes;
  el("exit-info-duration").textContent = (duration !== undefined && duration !== null && duration !== "")
    ? `${duration} min`
    : "—";

  // Fee breakdown
  const baseFee = fee.base_fee ?? vehicle.base_fee;
  el("exit-info-base-fee").textContent = (baseFee !== undefined && baseFee !== null && baseFee !== "")
    ? `Rs. ${baseFee}`
    : "—";

  const additionalFee = fee.additional_fee ?? vehicle.additional_fee;
  el("exit-info-additional-fee").textContent = (additionalFee !== undefined && additionalFee !== null && additionalFee !== "")
    ? `Rs. ${additionalFee}`
    : "—";

  el("exit-info-total-fee").textContent = (totalFee !== undefined && totalFee !== null && totalFee !== "")
    ? `Rs. ${totalFee}`
    : "—";

  const paymentStatus = fee.payment_status || vehicle.payment_status || "Unpaid";
  el("exit-info-payment-status").textContent = paymentStatus;

  // Auth banner
  const banner = el("exit-auth-banner");
  const badge = el("exit-auth-badge");
  const msg = el("exit-auth-msg");

  if (isBlocked) {
    banner.hidden = false;
    banner.className = "auth-banner blocked";
    badge.textContent = "Payment Blocked";
    badge.className = "badge-blocked";
    msg.textContent = data.message || "Payment required before exit.";
  } else if (isAuthorized) {
    banner.hidden = false;
    banner.className = "auth-banner authorized";
    badge.textContent = "Exit Authorized";
    badge.className = "badge-authorized";
    msg.textContent = data.message || "Exit authorized. Parking slot released.";
  } else {
    banner.hidden = true;
  }

  // Actions panel (bottom of info grid)
  wireExitActions(data, fee, vehicle, plate);
}

function wireExitActions(data, fee, vehicle, plate) {
  const actionsWrap = el("exit-actions");
  const settleBtn = el("exit-settle-btn");
  const confirmBtn = el("exit-confirm-btn");
  if (!actionsWrap || !settleBtn || !confirmBtn) return;

  const feeId = fee.id || vehicle.fee_id;
  const isInside = String(vehicle.status || (data.action === "exit_blocked" ? "Inside" : "")).toLowerCase() === "inside";
  const payment = String(fee.payment_status || vehicle.payment_status || "Unpaid").toLowerCase();

  if (feeId && isInside && payment !== "paid") {
    actionsWrap.hidden = false;
    settleBtn.hidden = false;
    confirmBtn.hidden = true;
    settleBtn.onclick = async () => {
      const total = fee.total_fee || vehicle.total_fee || 0;
      if (!confirm(`Settle payment of Rs. ${total} for ${vehicle.plate_number || plate.plate_number}?`)) return;
      try {
        await apiData(`/api/fees/${feeId}/pay`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Admin-Action": "demo-admin" },
          body: JSON.stringify({ action: "demo_admin_settlement", admin_token: "demo-admin-override" }),
        });
        showFeedback(el("exit-detection-feedback"), "Payment settled (Paid). Ready for departure confirmation.", "");
        fee.payment_status = "Paid";
        if (data.fee) data.fee.payment_status = "Paid";
        const updated = await loadRecords();
        const match = (updated || []).filter((r) =>
          String(r.plate_number).toUpperCase() === String(plate.plate_number || "").toUpperCase() &&
          String(r.status).toLowerCase() === "inside"
        ).pop();
        renderExitResult(data, match || vehicle);
      } catch (err) {
        showFeedback(el("exit-detection-feedback"), err.message, "error");
      }
    };
  } else if (feeId && isInside && payment === "paid") {
    actionsWrap.hidden = false;
    settleBtn.hidden = true;
    confirmBtn.hidden = false;
    confirmBtn.onclick = async () => {
      try {
        await apiData(`/api/fees/${feeId}/confirm-exit`, {
          method: "POST",
          headers: { "X-Admin-Action": "demo-admin" },
        });
        showFeedback(el("exit-detection-feedback"), "Exit confirmed and slot released.", "");
        actionsWrap.hidden = true;
        data.action = "exit";
        data.exit_authorized = true;
        const updated = await loadRecords();
        const match = (updated || []).filter((r) =>
          String(r.plate_number).toUpperCase() === String(plate.plate_number || "").toUpperCase()
        ).pop();
        renderExitResult(data, match || vehicle);
        await loadSummary();
        const cat = data.selected_layout?.category || vehicle.layout_id;
        if (cat) {
          state.layouts[cat] = null;
          if (state.page === "layout" && state.activeLayout === cat) await loadLayout(cat, true);
        }
      } catch (err) {
        showFeedback(el("exit-detection-feedback"), err.message, "error");
      }
    };
  } else {
    actionsWrap.hidden = true;
    settleBtn.hidden = true;
    confirmBtn.hidden = true;
  }
}

el("exit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = el("exit-vehicle-image").files[0];
  if (!file) {
    showFeedback(el("exit-detection-feedback"), "Choose a vehicle image first.", "error");
    return;
  }
  showLocalPreview("exit-image-original", file);
  const formData = new FormData();
  formData.append("file", file);
  el("exit-process-button").disabled = true;
  el("exit-process-spinner").hidden = false;
  showFeedback(el("exit-detection-feedback"), "");
  try {
    const result = await apiData("/api/process-exit", { method: "POST", body: formData });
    state.lastExitResult = result;
    state.lastResult = result;
    const records = await loadRecords();
    const plate = result.plate_result?.plate_number;
    const matches = (records || []).filter((r) =>
      String(r.plate_number).toUpperCase() === String(plate || "").toUpperCase()
    );
    // For blocked exits, pick the Inside match; for authorized exits, pick latest
    let match;
    if (result.action === "exit_blocked") {
      match = matches.filter((r) => String(r.status).toLowerCase() === "inside").pop() || matches[matches.length - 1];
    } else {
      match = matches[matches.length - 1];
    }
    renderExitResult(result, match);
    await loadSummary();

    if (result.action === "exit_blocked") {
      showFeedback(el("exit-detection-feedback"), result.message || "Payment required before exit.", "error");
    } else if (result.action === "exit") {
      showFeedback(el("exit-detection-feedback"), result.message || "Exit authorized. Parking slot released.", "");
      const category = result.selected_layout?.category;
      if (category) {
        state.layouts[category] = null;
        if (state.page === "layout" && state.activeLayout === category) await loadLayout(category, true);
      }
    }
  } catch (error) {
    const partialData = partialVehicleData(error);
    if (partialData) {
      state.lastExitResult = null;
      state.lastResult = null;
      renderPartialVehicleResult("exit", partialData);
    }
    showFeedback(el("exit-detection-feedback"), error.message, "error");
  } finally {
    el("exit-process-spinner").hidden = true;
    el("exit-process-button").disabled = false;
  }
});

/* ============================================================
   Parking Layout
   ============================================================ */

function showLayoutImage(path) {
  const image = el("layout-image");
  const placeholder = el("layout-image-placeholder");
  image.onload = () => {
    image.hidden = false;
    placeholder.hidden = true;
  };
  image.onerror = () => {
    image.hidden = true;
    image.removeAttribute("src");
    placeholder.textContent = "Layout image is not available.";
    placeholder.hidden = false;
  };
  if (!path) {
    image.hidden = true;
    image.removeAttribute("src");
    placeholder.textContent = "Layout image will appear when the layout loads.";
    placeholder.hidden = false;
    return;
  }
  placeholder.textContent = "Loading layout image…";
  placeholder.hidden = false;
  image.hidden = true;
  const url = projectOutputUrl(path);
  image.src = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
}

function renderSlots(data) {
  const slots = Array.isArray(data.slots) ? data.slots : [];
  const available = slots.filter((slot) => String(slot.status).toLowerCase() === "empty").length;
  const occupied = slots.filter((slot) => String(slot.status).toLowerCase() === "occupied").length;
  if (available + occupied !== slots.length) {
    showFeedback(el("layout-feedback"), "The layout returned a slot with an unsupported status.", "error");
    return;
  }
  el("layout-total").textContent = String(slots.length);
  el("layout-occupied").textContent = String(occupied);
  el("layout-available").textContent = String(available);
  showLayoutImage(data.selected_layout?.path);

  const groups = new Map();
  const orderedSlots = [...slots].sort((left, right) => {
    const rowOrder = String(left.row).localeCompare(String(right.row), undefined, { numeric: true });
    if (rowOrder) return rowOrder;
    return String(left.column).localeCompare(String(right.column), undefined, { numeric: true });
  });
  for (const slot of orderedSlots) {
    const rowName = String(slot.row || "—");
    if (!groups.has(rowName)) groups.set(rowName, []);
    groups.get(rowName).push(slot);
  }

  const container = el("slot-grid");
  container.replaceChildren();
  for (const [rowName, rowSlots] of groups) {
    const section = document.createElement("section");
    section.className = "slot-row";
    const heading = document.createElement("h3");
    heading.textContent = `Row ${rowName}`;
    const grid = document.createElement("div");
    grid.className = "slot-grid";
    for (const slot of rowSlots) {
      const status = String(slot.status).toLowerCase() === "empty" ? "available" : "occupied";
      const chip = document.createElement("div");
      chip.className = `slot-chip ${status}`;
      if (
        state.lastResult?.action === "entry" &&
        state.lastResult.selected_layout?.category === data.category &&
        String(state.lastResult.assigned_slot) === String(slot.slot)
      ) chip.classList.add("assigned");
      const name = document.createElement("strong");
      name.textContent = String(slot.slot || "—");
      const label = document.createElement("span");
      label.textContent = status === "available" ? "Available" : "Occupied";
      chip.append(name, label);
      grid.append(chip);
    }
    section.append(heading, grid);
    container.append(section);
  }
}

async function loadLayout(category, force = false) {
  state.activeLayout = category;
  document.querySelectorAll("[data-layout-tab]").forEach((tab) => {
    const selected = tab.dataset.layoutTab === category;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  });
  if (!force && state.layouts[category]) {
    renderSlots(state.layouts[category]);
    return;
  }
  showFeedback(el("layout-feedback"), "Loading reconciled slot status…");
  try {
    const data = await apiData(`/api/layouts/${encodeURIComponent(category)}/slots`);
    state.layouts[category] = data;
    renderSlots(data);
    showFeedback(el("layout-feedback"), "");
  } catch (error) {
    showFeedback(el("layout-feedback"), error.message, "error");
  }
}

/* ============================================================
   Analytics – charts and date filters
   ============================================================ */

const VEHICLE_TYPE_META = [
  { key: "bus", label: "Bus", color: "#152b3d" },
  { key: "car", label: "Car", color: "#557b98" },
  { key: "motorcycle", label: "Motorcycle", color: "#8fabbd" },
];
const SVG_NS = "http://www.w3.org/2000/svg";

function chartState(container, message, stateName) {
  container.replaceChildren();
  const note = document.createElement("p");
  note.className = `chart-state ${stateName}`.trim();
  note.textContent = message;
  container.append(note);
}

function chartEmpty(container, message) {
  chartState(container, message, "chart-empty");
}

function chartLoading(container) {
  chartState(container, "Loading analytics…", "chart-loading");
}

function chartError(container) {
  chartState(container, "Analytics could not be loaded.", "chart-error");
}

function isFiniteCount(value) {
  return value !== null && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
}

function hasVehicleTypeData(data) {
  if (!data || !isFiniteCount(data.total_entries)) return false;
  const types = data.vehicle_types;
  if (!types || typeof types !== "object") return false;
  return ["bus", "car", "motorcycle"].every(
    (key) => Object.prototype.hasOwnProperty.call(types, key) && isFiniteCount(types[key]),
  );
}

function hasDailyData(data) {
  if (!Array.isArray(data?.daily)) return false;
  if (data.daily.length === 0) return true;
  if (data.daily.length !== 7) return false;
  return data.daily.every(
    (item) => item && typeof item.label === "string" && item.label.trim() && isFiniteCount(item.count),
  );
}

function hasHourlyData(data) {
  if (!Array.isArray(data?.hourly)) return false;
  if (data.hourly.length === 0) return true;
  if (data.hourly.length !== 24) return false;
  return data.hourly.every(
    (item, index) => item && Number(item.hour) === index && isFiniteCount(item.count),
  );
}

function setChartVisibility(container, visible) {
  const panel = container?.closest(".chart-panel");
  if (panel) panel.hidden = !visible;
}

function hideChartTooltip(container) {
  const tooltip = container.querySelector(".chart-tooltip");
  if (tooltip) tooltip.hidden = true;
}

function showChartTooltip(container, target, text, event) {
  let tooltip = container.querySelector(".chart-tooltip");
  if (!tooltip) {
    tooltip = document.createElement("div");
    tooltip.className = "chart-tooltip";
    tooltip.setAttribute("role", "tooltip");
    container.append(tooltip);
  }
  tooltip.textContent = text;
  tooltip.hidden = false;

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const hasPointer = event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY);
  const left = hasPointer
    ? event.clientX - containerRect.left + container.scrollLeft
    : targetRect.left - containerRect.left + container.scrollLeft + targetRect.width / 2;
  const top = hasPointer
    ? event.clientY - containerRect.top + container.scrollTop
    : targetRect.top - containerRect.top + container.scrollTop;
  const halfWidth = tooltip.offsetWidth / 2;
  const minLeft = halfWidth + 8;
  const maxLeft = Math.max(minLeft, container.scrollWidth - halfWidth - 8);
  tooltip.style.left = `${Math.min(Math.max(left, minLeft), maxLeft)}px`;
  tooltip.style.top = `${Math.max(top, tooltip.offsetHeight + 8)}px`;
}

function attachChartTooltip(target, container, text) {
  target.setAttribute("tabindex", "0");
  target.setAttribute("role", "img");
  target.setAttribute("aria-label", text);
  target.addEventListener("pointerenter", (event) => showChartTooltip(container, target, text, event));
  target.addEventListener("pointerleave", () => hideChartTooltip(container));
  target.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    showChartTooltip(container, target, text, event);
  });
  target.addEventListener("focus", () => showChartTooltip(container, target, text));
  target.addEventListener("blur", () => hideChartTooltip(container));
  target.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideChartTooltip(container);
  });
}

function formatDay(value) {
  const day = String(value || "").slice(0, 10);
  const parsed = Date.parse(`${day}T00:00:00`);
  if (!Number.isFinite(parsed)) return day || "—";
  return new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short", year: "numeric" }).format(parsed);
}

function analyticsQuery() {
  const preset = state.analyticsRange;
  const params = new URLSearchParams({ range: preset });
  if (preset === "custom") {
    const start = el("analytics-start").value;
    const end = el("analytics-end").value;
    if (start) params.set("start", start);
    if (end) params.set("end", end);
  }
  return params.toString();
}

async function loadAnalytics() {
  const preset = state.analyticsRange;
  if (preset === "custom" && (!el("analytics-start").value || !el("analytics-end").value)) {
    showFeedback(el("analytics-feedback"), "Choose both a start and end date to apply the custom range.");
    return;
  }
  showFeedback(el("analytics-feedback"), "Loading analytics…");
  setChartVisibility(el("vehicle-type-chart"), true);
  setChartVisibility(el("daily-chart"), true);
  setChartVisibility(el("hourly-chart"), true);
  chartLoading(el("vehicle-type-chart"));
  chartLoading(el("daily-chart"));
  chartLoading(el("hourly-chart"));
  try {
    const data = await apiData(`/api/analytics?${analyticsQuery()}`);
    state.analytics = data;
    renderAnalytics(data);
    showFeedback(el("analytics-feedback"), "");
  } catch (error) {
    chartError(el("vehicle-type-chart"));
    chartError(el("daily-chart"));
    chartError(el("hourly-chart"));
    showFeedback(el("analytics-feedback"), error.message, "error");
  }
}

function renderAnalytics(data) {
  if (!data) {
    setChartVisibility(el("vehicle-type-chart"), true);
    setChartVisibility(el("daily-chart"), true);
    setChartVisibility(el("hourly-chart"), true);
    chartEmpty(el("vehicle-type-chart"), "No analytics data available.");
    chartEmpty(el("daily-chart"), "No analytics data available.");
    chartEmpty(el("hourly-chart"), "No analytics data available.");
    el("analytics-range-label").textContent = "";
    return;
  }
  const range = data.date_range || {};
  el("analytics-range-label").textContent = `${formatDay(range.start)} — ${formatDay(range.end)}`;

  const vehicleChart = el("vehicle-type-chart");
  const vehicleDataAvailable = hasVehicleTypeData(data);
  setChartVisibility(vehicleChart, vehicleDataAvailable);
  if (vehicleDataAvailable) {
    renderDoughnut(vehicleChart, data.vehicle_types, Number(data.total_entries));
  }

  const dailyChart = el("daily-chart");
  const dailyDataAvailable = hasDailyData(data);
  setChartVisibility(dailyChart, dailyDataAvailable);
  if (dailyDataAvailable) {
    const dailyItems = data.daily.map((day) => ({
      label: String(day.label),
      fullLabel: day.label,
      value: Number(day.count),
    }));
    renderBarChart(dailyChart, dailyItems, {
      unit: "entries",
      labelEvery: 1,
      ariaLabel: "Vehicle entries by weekday",
    });
  }

  const hourlyChart = el("hourly-chart");
  const hourlyDataAvailable = hasHourlyData(data);
  setChartVisibility(hourlyChart, hourlyDataAvailable);
  if (hourlyDataAvailable) {
    const hourlyItems = data.hourly.map((item) => {
      const hour = String(item.hour).padStart(2, "0");
      return { label: hour, fullLabel: `${hour}:00`, value: Number(item.count) };
    });
    renderBarChart(hourlyChart, hourlyItems, {
      unit: "entries",
      labelEvery: 3,
      ariaLabel: "Vehicle entries by hour",
    });
  }
}

function renderDoughnut(container, types, total) {
  container.replaceChildren();
  const typeTotal = VEHICLE_TYPE_META.reduce(
    (sum, meta) => sum + Number(types[meta.key]),
    0,
  );
  const difference = total - typeTotal;

  if (!total) {
    chartEmpty(container, "No vehicle entries were recorded in this range.");
    if (typeTotal > 0) {
      appendDoughnutDifference(container, difference);
    }
    return;
  }
  const radius = 62;
  const stroke = 26;
  const circumference = 2 * Math.PI * radius;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 220 220");
  svg.setAttribute("class", "chart-svg doughnut-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Vehicle type distribution. Total entries: ${total}`);

  let offset = 0;
  for (const meta of VEHICLE_TYPE_META) {
    const value = Number(types[meta.key]) || 0;
    if (value <= 0) continue;
    const length = (value / total) * circumference;
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", "110");
    circle.setAttribute("cy", "110");
    circle.setAttribute("r", String(radius));
    circle.setAttribute("fill", "none");
    circle.setAttribute("stroke", meta.color);
    circle.setAttribute("stroke-width", String(stroke));
    circle.setAttribute("stroke-dasharray", `${length} ${circumference - length}`);
    circle.setAttribute("stroke-dashoffset", String(-offset));
    circle.setAttribute("transform", "rotate(-90 110 110)");
    circle.setAttribute("class", "doughnut-segment");
    const title = document.createElementNS(SVG_NS, "title");
    const tooltipText = `${meta.label}: ${value} (${((value / total) * 100).toFixed(1)}%)`;
    title.textContent = tooltipText;
    circle.append(title);
    attachChartTooltip(circle, container, tooltipText);
    svg.append(circle);
    offset += length;
  }

  const totalText = document.createElementNS(SVG_NS, "text");
  totalText.setAttribute("x", "110");
  totalText.setAttribute("y", "106");
  totalText.setAttribute("text-anchor", "middle");
  totalText.setAttribute("class", "doughnut-total");
  totalText.textContent = String(total);
  const caption = document.createElementNS(SVG_NS, "text");
  caption.setAttribute("x", "110");
  caption.setAttribute("y", "126");
  caption.setAttribute("text-anchor", "middle");
  caption.setAttribute("class", "doughnut-caption");
  caption.textContent = "entries";
  svg.append(totalText, caption);

  const wrap = document.createElement("div");
  wrap.className = "doughnut-wrap";
  wrap.append(svg);

  const legend = document.createElement("ul");
  legend.className = "chart-legend";
  for (const meta of VEHICLE_TYPE_META) {
    const value = Number(types[meta.key]) || 0;
    const percent = total ? ((value / total) * 100).toFixed(1) : "0.0";
    const item = document.createElement("li");
    const swatch = document.createElement("i");
    swatch.className = "legend-swatch";
    swatch.style.background = meta.color;
    const label = document.createElement("span");
    label.className = "legend-label";
    label.textContent = meta.label;
    const count = document.createElement("strong");
    count.textContent = String(value);
    const pct = document.createElement("span");
    pct.className = "legend-percent";
    pct.textContent = `${percent}%`;
    item.append(swatch, label, count, pct);
    legend.append(item);
  }
  wrap.append(legend);
  container.append(wrap);
  if (difference !== 0) appendDoughnutDifference(container, difference);
}

function appendDoughnutDifference(container, difference) {
  const note = document.createElement("p");
  note.className = "doughnut-mismatch";
  if (difference > 0) {
    note.textContent = `Vehicle type counts do not add up to total_entries: ${difference} entries unaccounted.`;
  } else {
    note.textContent = `Vehicle type counts exceed total_entries by ${Math.abs(difference)} entries.`;
  }
  container.append(note);
}

function renderBarChart(container, items, options = {}) {
  container.replaceChildren();
  const max = items.length ? Math.max(...items.map((item) => item.value)) : 0;
  if (!items.length || max <= 0) {
    chartEmpty(container, "No vehicle entries were recorded in this range.");
    return;
  }
  const width = 760;
  const height = 320;
  const pad = { top: 26, right: 18, bottom: 42, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "chart-svg bar-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", options.ariaLabel || "Vehicle entries bar chart");

  const ticks = 4;
  for (let i = 0; i <= ticks; i += 1) {
    const value = Math.round((max / ticks) * i);
    const y = pad.top + plotH - plotH * (value / max);
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(pad.left));
    line.setAttribute("x2", String(width - pad.right));
    line.setAttribute("y1", String(y));
    line.setAttribute("y2", String(y));
    line.setAttribute("class", "chart-grid");
    svg.append(line);
    const tickLabel = document.createElementNS(SVG_NS, "text");
    tickLabel.setAttribute("x", String(pad.left - 8));
    tickLabel.setAttribute("y", String(y + 4));
    tickLabel.setAttribute("text-anchor", "end");
    tickLabel.setAttribute("class", "chart-axis-label");
    tickLabel.textContent = String(value);
    svg.append(tickLabel);
  }

  const slot = plotW / items.length;
  const barW = Math.min(56, slot * 0.62);
  const step = options.labelEvery || 1;

  items.forEach((item, index) => {
    const isBusiest = item.value === max;
    const barH = (item.value / max) * plotH;
    const x = pad.left + slot * index + (slot - barW) / 2;
    const y = pad.top + plotH - barH;
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", String(x));
    rect.setAttribute("y", String(y));
    rect.setAttribute("width", String(barW));
    rect.setAttribute("height", String(Math.max(barH, item.value > 0 ? 1 : 0)));
    rect.setAttribute("rx", "3");
    rect.setAttribute("class", isBusiest ? "chart-bar busiest" : "chart-bar");
    const title = document.createElementNS(SVG_NS, "title");
    const tooltipText = `${item.fullLabel || item.label}: ${item.value} ${options.unit || ""}`.trim();
    title.textContent = tooltipText;
    rect.append(title);
    attachChartTooltip(rect, container, tooltipText);
    svg.append(rect);

    if (item.value === 0) {
      const hitArea = document.createElementNS(SVG_NS, "rect");
      hitArea.setAttribute("x", String(x));
      hitArea.setAttribute("y", String(pad.top + plotH - 12));
      hitArea.setAttribute("width", String(barW));
      hitArea.setAttribute("height", "12");
      hitArea.setAttribute("fill", "transparent");
      hitArea.setAttribute("class", "chart-hit-area");
      const hitTitle = document.createElementNS(SVG_NS, "title");
      hitTitle.textContent = tooltipText;
      hitArea.append(hitTitle);
      attachChartTooltip(hitArea, container, tooltipText);
      svg.append(hitArea);
    }

    if (item.value > 0) {
      const valueLabel = document.createElementNS(SVG_NS, "text");
      valueLabel.setAttribute("x", String(x + barW / 2));
      valueLabel.setAttribute("y", String(y - 6));
      valueLabel.setAttribute("text-anchor", "middle");
      valueLabel.setAttribute("class", "chart-value-label");
      valueLabel.textContent = String(item.value);
      svg.append(valueLabel);
    }

    if (index % step === 0) {
      const xLabel = document.createElementNS(SVG_NS, "text");
      xLabel.setAttribute("x", String(x + barW / 2));
      xLabel.setAttribute("y", String(pad.top + plotH + 20));
      xLabel.setAttribute("text-anchor", "middle");
      xLabel.setAttribute("class", "chart-axis-label");
      xLabel.textContent = item.label;
      svg.append(xLabel);
    }
  });

  container.append(svg);
}

function syncAnalyticsDateInputs() {
  const custom = state.analyticsRange === "custom";
  el("analytics-start").disabled = !custom;
  el("analytics-end").disabled = !custom;
}

function wireAnalyticsFilters() {
  const rangeSelect = el("analytics-range");
  const startInput = el("analytics-start");
  const endInput = el("analytics-end");
  if (!rangeSelect || !startInput || !endInput) return;
  const today = new Date().toISOString().slice(0, 10);
  startInput.max = today;
  endInput.max = today;
  const applyDates = () => {
    if (state.analyticsRange !== "custom") return;
    if (!startInput.value || !endInput.value) {
      showFeedback(el("analytics-feedback"), "Choose both a start and end date to apply the custom range.");
      return;
    }
    loadAnalytics();
  };
  rangeSelect.addEventListener("change", () => {
    state.analyticsRange = rangeSelect.value;
    syncAnalyticsDateInputs();
    if (state.analyticsRange === "custom") {
      applyDates();
    } else {
      loadAnalytics();
    }
  });
  startInput.addEventListener("change", applyDates);
  endInput.addEventListener("change", applyDates);
}

/* ============================================================
   Initialization and event wiring
   ============================================================ */

document.querySelectorAll("[data-page-nav]").forEach((button) => {
  button.addEventListener("click", () => setPage(button.dataset.pageNav));
});
document.querySelectorAll("[data-layout-tab]").forEach((tab) => {
  tab.addEventListener("click", () => loadLayout(tab.dataset.layoutTab));
});
wireFilePreview("entry-vehicle-image", "entry-image-original", "entry-file-name");
wireFilePreview("exit-vehicle-image", "exit-image-original", "exit-file-name");
el("record-search").addEventListener("input", () => renderRecords(state.records));
el("record-type-filter").addEventListener("change", () => renderRecords(state.records));
el("record-status-filter").addEventListener("change", () => renderRecords(state.records));

wireAnalyticsFilters();
syncAnalyticsDateInputs();
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const overlay = el("image-lightbox");
  if (overlay) overlay.hidden = true;
});

updateClock();
window.setInterval(updateClock, 1000);
loadRecords();
loadSummary();
