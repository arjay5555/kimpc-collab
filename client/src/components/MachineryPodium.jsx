import { useEffect, useMemo, useState } from "react";
import PremiumIcon from "./PremiumIcon";

function getPodiumPhoto(unit) {
  const photos = [unit.imageUrl, ...(Array.isArray(unit.photos) ? unit.photos : [])];
  for (const source of photos) {
    if (typeof source !== "string") continue;
    if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(source)) {
      return source.replace("/image/upload/", "/image/upload/e_background_removal/e_trim/c_limit,w_640/f_png/");
    }
    if (/^\/uploads\/[^?#]+\.(png|webp)(?:[?#]|$)|^data:image\/(png|webp);base64,/i.test(source)) {
      return source;
    }
  }
  return "";
}

function hasTransparentBackground(image) {
  if (image.src.startsWith("https://res.cloudinary.com/")) return true;
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  try {
    ctx.drawImage(image, 0, 0, 48, 48);
    const { data } = ctx.getImageData(0, 0, 48, 48);
    let transparent = 0;
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] < 32) transparent += 1;
    }
    return transparent >= 48 && transparent < 48 * 48;
  } catch {
    return false;
  }
}

function PodiumMachine({ photo }) {
  const [showPhoto, setShowPhoto] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // A newly requested Cloudinary cutout may still be processing.
    if (!failed || attempt >= 2 || !photo.startsWith("https://res.cloudinary.com/")) return;
    const timer = window.setTimeout(() => {
      setFailed(false);
      setAttempt((current) => current + 1);
    }, attempt === 0 ? 750 : 1500);
    return () => window.clearTimeout(timer);
  }, [attempt, failed, photo]);

  return (
    <div className={`wz-podium-machine${showPhoto ? " has-photo" : ""}`}>
      <PremiumIcon name="fleet" size={100} />
      {photo && (
        <img
          key={attempt}
          src={photo}
          alt=""
          onLoad={(event) => setShowPhoto(hasTransparentBackground(event.currentTarget))}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

// The showcase only features machinery that is Operational and has a photo.
function isOperational(unit) {
  const condition = unit.operatingCondition || (String(unit.status || "").toLowerCase() === "available" ? "Operational" : "");
  return String(condition).toLowerCase() === "operational";
}

function hasPhoto(unit) {
  return [unit.imageUrl, ...(Array.isArray(unit.photos) ? unit.photos : [])]
    .some((source) => typeof source === "string" && source.trim() !== "");
}

export default function MachineryPodium({ units: allUnits }) {
  const units = useMemo(() => (Array.isArray(allUnits) ? allUnits : []).filter((unit) => isOperational(unit) && hasPhoto(unit)), [allUnits]);
  const [position, setPosition] = useState(0);
  const [rotating] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const count = units.length;
  const unit = count > 0 ? units[position % count] : undefined;

  useEffect(() => {
    if (!rotating || count < 2) return;
    const timer = window.setTimeout(() => setPosition((current) => current + 1), 2000);
    return () => window.clearTimeout(timer);
  }, [count, position, rotating]);

  if (!unit) return null;
  const slides = count > 1 ? [position - 1, position, position + 1] : [position];

  return (
    <div className="wz-machinery-podium" role="group" aria-label="Machinery showcase">
      <div className="wz-podium-stage" aria-hidden="true">
        <div className="wz-podium-base" />
        {slides.filter((slide) => slide >= 0).map((slide) => {
          const photo = getPodiumPhoto(units[slide % count]);
          const state = slide < position ? "previous" : slide > position ? "next" : "current";
          return (
            <div className="wz-podium-slide" data-state={state} key={slide}>
              <PodiumMachine key={photo} photo={photo} />
            </div>
          );
        })}
      </div>
      <div className="wz-podium-caption">
        <div className="wz-podium-name" aria-live={rotating ? "off" : "polite"}>
          <div className="wz-podium-label" key={position}>
            <strong>{unit.name || "Machinery unit"}</strong>
            {unit.unitId && <span>{unit.unitId}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
