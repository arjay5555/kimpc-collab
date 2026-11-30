import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../services/api";

const DEFAULT_DEPOT = {
  name: "KIMPC Motor Pool / Depot (Poblacion, Kalilangan)",
  address: "Poblacion, Kalilangan, Bukidnon",
  lat: 7.8211,
  lng: 124.7314,
};

const STREET_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const STREET_ATTRIBUTION = "&copy; <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\" rel=\"noreferrer\">OpenStreetMap</a> contributors";

const SATELLITE_TILE_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SATELLITE_ATTRIBUTION = "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics";

const SATELLITE_LABELS_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";

// Compact teardrop pin. The text label is shown as a Leaflet tooltip (hover / tap) instead of a
// permanent badge so the Farm Site and KIMPC Depot labels never pile on top of each other.
function createPinIcon(color) {
  return L.divIcon({
    className: "kimpc-map-pin-wrapper",
    html: `<div style="width:18px;height:18px;border-radius:50% 50% 50% 0;background:${color};transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.35);"></div>`,
    iconSize: [18, 18],
    // Anchor at the pin tip (bottom-left corner of the rotated square, i.e. bottom-centre visually).
    iconAnchor: [9, 22],
    tooltipAnchor: [0, -22],
    popupAnchor: [0, -22],
  });
}

// Farm pins far from the depot (e.g. another municipality) should not zoom the map out to show
// both points; focus on the farm instead.
const FIT_WITH_DEPOT_MAX_METERS = 12000;
const FARM_FOCUS_ZOOM = 15;
const MUNICIPALITY_ZOOM = 12;

function isValidCoord(coords) {
  return (
    coords &&
    Number.isFinite(Number(coords.lat)) &&
    Number.isFinite(Number(coords.lng)) &&
    Math.abs(Number(coords.lat)) > 0.001
  );
}

function normalizePlace(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/^(barangay|brgy\.?|municipality of|city of)\s+/, "")
    .replace(/\s+city$/, "").replace(/[^a-z0-9]/g, "");
}

function matchesSelection(result, municipality, barangay) {
  const address = result.address || {};
  const belongsToMunicipality = [address.city, address.town, address.municipality, address.city_district, address.village]
    .some((name) => normalizePlace(name) === normalizePlace(municipality));
  const matchesProvince = [address.province, address.state, address.county]
    .some((name) => normalizePlace(name) === "bukidnon");
  const matchesBarangay = !barangay ||
    [address.village, address.suburb, address.quarter, address.neighbourhood, address.hamlet, address.locality, address.city_district, address.municipality]
      .some((name) => normalizePlace(name) === normalizePlace(barangay));
  return belongsToMunicipality && matchesProvince && matchesBarangay && isValidCoord(result);
}

export default function FarmLocationPicker({
  value,
  onChange,
  readOnly = false,
  height = 240,
  placeholder = "e.g. Purok 4, Ninoy Aquino, Kalilangan, Bukidnon",
}) {
  const currentLocation = typeof value === "string" ? value : (value?.location || "");
  const currentFormatted = typeof value === "object" ? (value?.formattedAddress || "") : "";
  const rawLat = typeof value === "object" ? value?.coordinates?.lat : null;
  const rawLng = typeof value === "object" ? value?.coordinates?.lng : null;
  const currentCoords = useMemo(() => {
    const coords = { lat: rawLat, lng: rawLng };
    return isValidCoord(coords) ? { lat: Number(rawLat), lng: Number(rawLng) } : null;
  }, [rawLat, rawLng]);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const depotMarkerRef = useRef(null);
  const farmMarkerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const streetLayerRef = useRef(null);
  const satelliteLayerRef = useRef(null);
  const satelliteLabelsLayerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [mapType, setMapType] = useState(() => {
    try {
      return localStorage.getItem("kimpc_map_type") || "normal";
    } catch {
      return "normal";
    }
  });

  const [depot, setDepot] = useState(DEFAULT_DEPOT);
  const [municipalities, setMunicipalities] = useState([]);
  const [municipalityCode, setMunicipalityCode] = useState("101307000");
  const [barangays, setBarangays] = useState([]);
  const locationRequestRef = useRef(0);
  const [selectedBarangay, setSelectedBarangay] = useState("");
  const [searchText, setSearchText] = useState(currentLocation);
  const [candidates, setCandidates] = useState([]);
  const [routeInfo, setRouteInfo] = useState(() => ({
    distanceKm: value?.distanceKm ?? null,
    durationMinutes: value?.durationMinutes ?? null,
    isRoadRoute: false,
    source: "",
  }));
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  useEffect(() => {
    setSearchText(currentLocation);
  }, [currentLocation]);

  const emitChange = useCallback((patch) => {
    if (!onChangeRef.current) return;
    onChangeRef.current({
      location: patch.location ?? currentLocation,
      formattedAddress: patch.formattedAddress ?? currentFormatted ?? patch.location ?? currentLocation,
      coordinates: patch.coordinates !== undefined ? patch.coordinates : currentCoords,
      distanceKm: patch.distanceKm !== undefined ? patch.distanceKm : routeInfo.distanceKm,
      durationMinutes: patch.durationMinutes !== undefined ? patch.durationMinutes : routeInfo.durationMinutes,
    });
  }, [currentLocation, currentFormatted, currentCoords, routeInfo.distanceKm, routeInfo.durationMinutes]);

  const drawRouteOnMap = useCallback((routeLatLngs, farmPos, depotPos) => {
    const map = mapRef.current;
    if (!map) return;

    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }

    if (farmMarkerRef.current) {
      farmMarkerRef.current.remove();
      farmMarkerRef.current = null;
    }

    if (isValidCoord(farmPos)) {
      const marker = L.marker([farmPos.lat, farmPos.lng], {
        icon: createPinIcon("#15803d"),
        draggable: !readOnly,
        zIndexOffset: 500,
      }).addTo(map);
      marker.bindTooltip("Farm Site", { direction: "top", offset: [0, -2] });
      if (!readOnly) {
        marker.on("dragend", async (ev) => {
          const pos = ev.target.getLatLng();
          await handleCoordinatePicked(pos.lat, pos.lng, true);
        });
      }
      farmMarkerRef.current = marker;
    }

    if (Array.isArray(routeLatLngs) && routeLatLngs.length >= 2) {
      routeLayerRef.current = L.polyline(routeLatLngs, {
        color: mapType === "satellite" ? "#38bdf8" : "#2563eb",
        weight: 5,
        opacity: 0.9,
        dashArray: routeInfo.isRoadRoute ? undefined : "6, 6",
      }).addTo(map);
    }

    if (isValidCoord(farmPos)) {
      map.invalidateSize();
      const farmLatLng = L.latLng(farmPos.lat, farmPos.lng);
      const depotLatLng = isValidCoord(depotPos) ? L.latLng(depotPos.lat, depotPos.lng) : null;
      try {
        if (depotLatLng && farmLatLng.distanceTo(depotLatLng) <= FIT_WITH_DEPOT_MAX_METERS) {
          // Nearby farm: show farm, depot and the route together.
          const bounds = routeLayerRef.current
            ? routeLayerRef.current.getBounds().extend(farmLatLng).extend(depotLatLng)
            : L.latLngBounds([depotLatLng, farmLatLng]);
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: FARM_FOCUS_ZOOM });
        } else {
          // Distant farm (other municipality): zoom to the selected barangay / pin.
          map.setView(farmLatLng, FARM_FOCUS_ZOOM - 1);
        }
      } catch {
        map.setView(farmLatLng, FARM_FOCUS_ZOOM - 1);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, routeInfo.isRoadRoute]);

  const fetchRouteAndNotify = useCallback(async (lat, lng, nextLocation, nextFormatted, request = locationRequestRef.current) => {
    const res = await api("/geo/route", {
      method: "POST",
      body: { lat, lng },
    });

    if (request !== locationRequestRef.current) return null;

    if (res.ok && res.data?.ok) {
      const info = {
        distanceKm: res.data.distanceKm ?? null,
        durationMinutes: res.data.durationMinutes ?? null,
        isRoadRoute: Boolean(res.data.isRoadRoute),
        source: res.data.source || "",
      };
      setRouteInfo(info);
      drawRouteOnMap(res.data.routeLatLngs, { lat, lng }, res.data.depot || depot);
      if (!readOnly) {
        emitChange({
          location: nextLocation,
          formattedAddress: nextFormatted || nextLocation,
          coordinates: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
          distanceKm: info.distanceKm,
          durationMinutes: info.durationMinutes,
        });
      }
      return info;
    }
    const coordinates = { lat, lng };
    drawRouteOnMap(null, coordinates, depot);
    setRouteInfo({ distanceKm: null, durationMinutes: null, isRoadRoute: false, source: "" });
    if (!readOnly) emitChange({
      location: nextLocation, formattedAddress: nextFormatted || nextLocation,
      coordinates, distanceKm: null, durationMinutes: null,
    });
    return null;
  }, [depot, drawRouteOnMap, emitChange, readOnly]);

  const handleCoordinatePicked = useCallback(async (lat, lng, shouldReverse = true) => {
    if (readOnly) return;
    const request = ++locationRequestRef.current;
    setBusy(true);
    setStatusMsg("Resolving farm address & driving route...");
    const cleanLat = Number(Number(lat).toFixed(6));
    const cleanLng = Number(Number(lng).toFixed(6));

    let label = currentLocation;
    let formatted = currentFormatted;

    if (shouldReverse) {
      const rev = await api(`/geo/reverse?lat=${cleanLat}&lng=${cleanLng}`);
      if (request !== locationRequestRef.current) return;
      if (rev.ok && rev.data?.result?.formattedAddress) {
        formatted = rev.data.result.formattedAddress;
        const shortParts = [
          rev.data.result.barangay,
          rev.data.result.municipality,
          rev.data.result.province || "Bukidnon",
        ].filter(Boolean);
        label = shortParts.length >= 2 ? shortParts.join(", ") : formatted;
        setSearchText(label);
      }
    }

    await fetchRouteAndNotify(cleanLat, cleanLng, label, formatted, request);
    if (request !== locationRequestRef.current) return;
    setBusy(false);
    setStatusMsg("");
  }, [currentLocation, currentFormatted, fetchRouteAndNotify, readOnly]);

  // Load depot & PSGC dropdowns once (edit mode) or depot only (readOnly mode)
  useEffect(() => {
    let active = true;
    api("/geo/depot").then((res) => {
      if (active && res.ok && res.data?.depot) {
        const d = res.data.depot;
        setDepot(d);
        if (depotMarkerRef.current && isValidCoord(d)) {
          depotMarkerRef.current.setLatLng([d.lat, d.lng]);
          depotMarkerRef.current.bindPopup(
            `<b>${d.name || "KIMPC Depot"}</b><br/><span style="font-size:11px;color:#64748b;">${d.address || "Poblacion, Kalilangan"}</span>`
          );
        }
      }
    });

    if (!readOnly) {
      api("/geo/psgc/municipalities?provinceCode=101300000").then((res) => {
        if (active && res.ok && Array.isArray(res.data?.municipalities)) {
          setMunicipalities(res.data.municipalities);
        }
      });
    }
    return () => { active = false; };
  }, [readOnly]);

  useEffect(() => {
    if (readOnly) return;
    let active = true;
    api(`/geo/psgc/barangays?municipalityCode=${encodeURIComponent(municipalityCode)}`).then((res) => {
      if (active && res.ok && Array.isArray(res.data?.barangays)) {
        setBarangays(res.data.barangays);
      }
    });
    return () => { active = false; };
  }, [municipalityCode, readOnly]);

  // Handle map type layer switching
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !streetLayerRef.current || !satelliteLayerRef.current) return;
    try {
      localStorage.setItem("kimpc_map_type", mapType);
    } catch {}

    if (mapType === "satellite") {
      if (map.hasLayer(streetLayerRef.current)) {
        map.removeLayer(streetLayerRef.current);
      }
      if (!map.hasLayer(satelliteLayerRef.current)) {
        satelliteLayerRef.current.addTo(map);
      }
      if (satelliteLabelsLayerRef.current && !map.hasLayer(satelliteLabelsLayerRef.current)) {
        satelliteLabelsLayerRef.current.addTo(map);
      }
    } else {
      if (map.hasLayer(satelliteLayerRef.current)) {
        map.removeLayer(satelliteLayerRef.current);
      }
      if (satelliteLabelsLayerRef.current && map.hasLayer(satelliteLabelsLayerRef.current)) {
        map.removeLayer(satelliteLabelsLayerRef.current);
      }
      if (!map.hasLayer(streetLayerRef.current)) {
        streetLayerRef.current.addTo(map);
      }
    }

    if (routeLayerRef.current) {
      routeLayerRef.current.setStyle({
        color: mapType === "satellite" ? "#38bdf8" : "#2563eb",
      });
    }
  }, [mapType]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialCenter = currentCoords
      ? [currentCoords.lat, currentCoords.lng]
      : [depot.lat, depot.lng];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: currentCoords ? 14 : 13,
      scrollWheelZoom: true,
    });

    const streetLayer = L.tileLayer(STREET_TILE_URL, {
      attribution: STREET_ATTRIBUTION,
      maxZoom: 19,
    });
    streetLayerRef.current = streetLayer;

    const satLayer = L.tileLayer(SATELLITE_TILE_URL, {
      attribution: SATELLITE_ATTRIBUTION,
      maxZoom: 19,
    });
    satelliteLayerRef.current = satLayer;

    const satLabelsLayer = L.tileLayer(SATELLITE_LABELS_URL, {
      maxZoom: 19,
    });
    satelliteLabelsLayerRef.current = satLabelsLayer;

    if (mapType === "satellite") {
      satLayer.addTo(map);
      satLabelsLayer.addTo(map);
    } else {
      streetLayer.addTo(map);
    }

    const depotMarker = L.marker([depot.lat, depot.lng], {
      icon: createPinIcon("#1d4ed8"),
      draggable: false,
    }).addTo(map);
    depotMarker.bindTooltip("KIMPC Depot", { direction: "top", offset: [0, -2] });
    depotMarker.bindPopup(`<b>${depot.name || "KIMPC Depot"}</b><br/><span style="font-size:11px;color:#64748b;">${depot.address || "Poblacion, Kalilangan"}</span>`);
    depotMarkerRef.current = depotMarker;

    if (!readOnly) {
      map.on("click", (e) => {
        handleCoordinatePicked(e.latlng.lat, e.latlng.lng, true);
      });
    }

    mapRef.current = map;
    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 180);

    // Keep Leaflet in sync when the container is resized (tab switches, modals, responsive layout).
    let resizeObserver = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        if (mapRef.current) mapRef.current.invalidateSize();
      });
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      clearTimeout(resizeTimer);
      if (resizeObserver) resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      streetLayerRef.current = null;
      satelliteLayerRef.current = null;
      satelliteLabelsLayerRef.current = null;
      farmMarkerRef.current = null;
      routeLayerRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  // Sync map marker & route when existing coordinates exist (initial mount or modal open)
  const lastLoadedCoordKeyRef = useRef("");
  useEffect(() => {
    if (!mapRef.current || !currentCoords) return;
    const key = `${currentCoords.lat.toFixed(5)},${currentCoords.lng.toFixed(5)}`;
    if (lastLoadedCoordKeyRef.current === key) return;
    lastLoadedCoordKeyRef.current = key;
    fetchRouteAndNotify(currentCoords.lat, currentCoords.lng, currentLocation, currentFormatted);
  }, [currentCoords, currentLocation, currentFormatted, fetchRouteAndNotify]);

  const handleSearchAddress = async (queryOverride) => {
    const q = String(queryOverride ?? searchText).trim();
    if (q.length < 2) {
      setStatusMsg("Enter a barangay, purok, or street in Bukidnon to search.");
      return;
    }
    const request = ++locationRequestRef.current;
    setBusy(true);
    setCandidates([]);
    setStatusMsg("Searching OpenStreetMap...");
    const res = await api(`/geo/geocode?q=${encodeURIComponent(q)}`);
    if (request !== locationRequestRef.current) return;
    setBusy(false);

    if (!res.ok || !Array.isArray(res.data?.results) || res.data.results.length === 0) {
      setStatusMsg("No exact match found. Try clicking directly on your farm in the map below.");
      return;
    }

    const list = selectedBarangay
      ? res.data.results.filter((result) => matchesSelection(result, municipalityName(municipalityCode), selectedBarangay))
      : res.data.results;
    if (list.length === 0) {
      setStatusMsg("No match in the selected barangay. Click the exact farm location to place a pin.");
      return;
    }
    setCandidates(list);
    setStatusMsg("");
    // Auto-select top match
    const top = list[0];
    await fetchRouteAndNotify(top.lat, top.lng, q, top.formattedAddress, request);
  };

  const municipalityName = (code) =>
    code === "101307000" ? "Kalilangan" : municipalities.find((item) => item.code === code)?.name;

  const clearSelectionPin = (location) => {
    setCandidates([]);
    setSearchText(location);
    drawRouteOnMap(null, null, depot);
    setRouteInfo({ distanceKm: null, durationMinutes: null, isRoadRoute: false, source: "" });
    lastLoadedCoordKeyRef.current = "";
    emitChange({ location, formattedAddress: location, coordinates: null, distanceKm: null, durationMinutes: null });
  };

  const focusMunicipality = async (code) => {
    const name = municipalityName(code);
    const request = ++locationRequestRef.current;
    clearSelectionPin("");
    setBusy(false);
    setStatusMsg("");
    if (!name) return;
    const res = await api("/geo/geocode?q=" + encodeURIComponent(name + ", Bukidnon"));
    if (request !== locationRequestRef.current) return;
    const match = res.data?.results?.find((result) => matchesSelection(result, name));
    if (match && mapRef.current) {
      mapRef.current.invalidateSize();
      mapRef.current.setView([match.lat, match.lng], MUNICIPALITY_ZOOM);
    }
  };

  const handleBarangaySelect = async (name) => {
    const request = ++locationRequestRef.current;
    setSelectedBarangay(name);
    const municipality = municipalityName(municipalityCode);
    const location = name && municipality ? [name, municipality, "Bukidnon"].join(", ") : "";
    clearSelectionPin(location);
    setBusy(Boolean(location));
    setStatusMsg(location ? "Finding barangay on the map…" : "");
    if (!location) return;

    const res = await api("/geo/geocode?q=" + encodeURIComponent(location));
    if (request !== locationRequestRef.current) return;
    const match = res.data?.results?.find((result) => matchesSelection(result, municipality, name));
    if (match) await fetchRouteAndNotify(match.lat, match.lng, location, match.formattedAddress, request);
    if (request !== locationRequestRef.current) return;
    setBusy(false);
    setStatusMsg(match
      ? "Barangay located. Move the pin to the exact farm site."
      : "This barangay could not be confirmed on the map. Click the exact farm location to place a pin.");
  };

  const handleUseMyGps = () => {
    if (!navigator.geolocation) {
      setStatusMsg("GPS geolocation is not supported in this browser.");
      return;
    }
    setBusy(true);
    setStatusMsg("Getting current GPS coordinates...");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await handleCoordinatePicked(pos.coords.latitude, pos.coords.longitude, true);
      },
      () => {
        setBusy(false);
        setStatusMsg("Location permission was denied. You can click directly on the map instead.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div style={{ display: "grid", gap: "10px", width: "100%", minWidth: 0 }}>
      {!readOnly && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            <label style={{ display: "grid", gap: "4px", fontSize: "0.78rem", fontWeight: 700, color: "#475569" }}>
              Municipality / City (PSGC)
              <select
                value={municipalityCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setMunicipalityCode(code);
                  setSelectedBarangay("");
                  setBarangays([]);
                  focusMunicipality(code);
                }}
                style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.85rem", background: "#fff" }}
              >
                <option value="101307000">Kalilangan (Bukidnon)</option>
                {municipalities
                  .filter((m) => m.code !== "101307000")
                  .map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: "4px", fontSize: "0.78rem", fontWeight: 700, color: "#475569" }}>
              Barangay (PSGC)
              <select
                value={selectedBarangay}
                onChange={(e) => handleBarangaySelect(e.target.value)}
                style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.85rem", background: "#fff" }}
              >
                <option value="">-- Select Barangay --</option>
                {barangays.map((b) => (
                  <option key={b.code} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <input
              type="text"
              value={searchText}
              onChange={(e) => {
                const next = e.target.value;
                setSearchText(next);
                emitChange({ location: next, formattedAddress: next });
              }}
              placeholder={placeholder}
              style={{
                flex: "1 1 240px",
                padding: "9px 12px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                fontSize: "0.88rem",
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSearchAddress()}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#0f172a",
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
              }}
            >
              Locate on Map
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleUseMyGps}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                border: "1px solid #bfdbfe",
                background: "#eff6ff",
                color: "#1d4ed8",
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
              }}
            >
              Use My GPS
            </button>
          </div>

          {candidates.length > 1 && (
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {candidates.slice(0, 3).map((c, idx) => (
                <button
                  key={`${c.lat}-${c.lng}-${idx}`}
                  type="button"
                  onClick={() => fetchRouteAndNotify(c.lat, c.lng, searchText || c.formattedAddress, c.formattedAddress)}
                  style={{
                    fontSize: "0.75rem",
                    padding: "4px 9px",
                    borderRadius: "999px",
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                    cursor: "pointer",
                    color: "#334155",
                  }}
                >
                  {c.formattedAddress.split(",").slice(0, 3).join(",")}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <div
        style={{
          position: "relative",
          width: "100%",
          borderRadius: "10px",
          overflow: "hidden",
          border: "1px solid #cbd5e1",
          background: "#f1f5f9",
        }}
      >
        <div
          ref={mapContainerRef}
          style={{
            width: "100%",
            height: typeof height === "number" ? `${height}px` : height,
            zIndex: 1,
          }}
        />

        {/* Floating Normal / Satellite Map Switcher */}
        <div
          style={{
            position: "absolute",
            top: "10px",
            right: "10px",
            zIndex: 1000,
            display: "inline-flex",
            alignItems: "center",
            background: "rgba(255, 255, 255, 0.96)",
            backdropFilter: "blur(6px)",
            padding: "3px",
            borderRadius: "8px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.22)",
            border: "1px solid rgba(203, 213, 225, 0.9)",
            gap: "2px",
          }}
        >
          <button
            type="button"
            onClick={() => setMapType("normal")}
            title="Switch to standard street road map"
            style={{
              padding: "5px 10px",
              fontSize: "0.74rem",
              fontWeight: 700,
              borderRadius: "6px",
              border: "none",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              background: mapType === "normal" ? "#0f172a" : "transparent",
              color: mapType === "normal" ? "#ffffff" : "#475569",
              transition: "all 0.15s ease",
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
              <line x1="8" y1="2" x2="8" y2="18"></line>
              <line x1="16" y1="6" x2="16" y2="22"></line>
            </svg>
            <span>Normal</span>
          </button>
          <button
            type="button"
            onClick={() => setMapType("satellite")}
            title="Switch to high-resolution satellite imagery with road overlays"
            style={{
              padding: "5px 10px",
              fontSize: "0.74rem",
              fontWeight: 700,
              borderRadius: "6px",
              border: "none",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              background: mapType === "satellite" ? "#15803d" : "transparent",
              color: mapType === "satellite" ? "#ffffff" : "#475569",
              transition: "all 0.15s ease",
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="2" y1="12" x2="22" y2="12"></line>
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
            </svg>
            <span>Satellite</span>
          </button>
        </div>

        {/* Small badge for satellite mode */}
        {mapType === "satellite" && (
          <div
            style={{
              position: "absolute",
              bottom: "6px",
              left: "8px",
              zIndex: 1000,
              background: "rgba(15, 23, 42, 0.8)",
              color: "#f8fafc",
              fontSize: "0.68rem",
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: "5px",
              pointerEvents: "none",
              letterSpacing: "0.2px",
            }}
          >
            🛰️ High-Res Satellite + Road Overlays
          </div>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", fontSize: "0.8rem" }}>
        <div style={{ color: "#475569" }}>
          {statusMsg ? (
            <span>{statusMsg}</span>
          ) : currentCoords ? (
            <span>
              <strong>Pinned:</strong> {currentCoords.lat.toFixed(5)}, {currentCoords.lng.toFixed(5)}
              {!readOnly && " (click map or drag green pin to refine)"}
            </span>
          ) : (
            <span>{readOnly ? "No farm map coordinates saved." : "Click anywhere on the map or select a Barangay above to pin the farm."}</span>
          )}
        </div>

        {routeInfo.distanceKm !== null && (
          <span
            style={{
              background: "#dcfce7",
              color: "#166534",
              border: "1px solid #86efac",
              padding: "3px 10px",
              borderRadius: "999px",
              fontWeight: 800,
              fontSize: "0.78rem",
            }}
          >
            {routeInfo.distanceKm} km from Depot {routeInfo.durationMinutes ? `• ~${routeInfo.durationMinutes} min drive` : ""}
            {!routeInfo.isRoadRoute ? " (Est.)" : ""}
          </span>
        )}
      </div>
    </div>
  );
}
