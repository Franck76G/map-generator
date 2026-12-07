import mapboxgl, { Style as MapboxStyle } from "mapbox-gl";
import { GeoJson } from "../utils/gpx";
import { Chart } from "../utils/chart";
import { ExportFormat } from "../components/inputs/FormatSelector";
import { MAP_STYLES, MapStyle } from "../components/inputs/ColorSelector";
import { createCustomStyle } from "../hooks/map/useMapStyle";

// Taille de l'aperçu à l'écran et des images exportées (A3 à 300 dpi)
const PREVIEW_WIDTH = 550;
const PREVIEW_HEIGHT = 778;
const EXPORT_WIDTH = 3508;
const EXPORT_HEIGHT = 4961;

// Zoom supplémentaire pour que l'export cadre exactement comme l'aperçu :
// chaque niveau de zoom double l'échelle, donc log2(rapport de taille).
const ZOOM_OFFSET = Math.log2(
  Math.max(EXPORT_WIDTH / PREVIEW_WIDTH, EXPORT_HEIGHT / PREVIEW_HEIGHT)
);

// Épaisseur du tracé à l'export par rapport à l'épaisseur choisie dans l'aperçu
const EXPORT_LINE_SCALE = 4.77;

// Délai maximum pour générer une carte (chargement du style + tuiles + tracé).
// Évite que l'export reste bloqué indéfiniment si un style ne se charge pas.
const MAP_EXPORT_TIMEOUT_MS = 60000;

const DEFAULT_STYLE_URL = "mapbox://styles/mapbox/streets-v11";

export interface ElevationData {
  elevation: number[];
  distance: number[];
}

export interface MapExportOptions {
  center: [number, number];
  zoom: number;
  gpxGeoJson: GeoJson | null;
  lineWidth: number;
  format: ExportFormat;
  elevationData?: ElevationData | null;
}

interface ExportedFile {
  content: Blob | string;
  fileName: string;
}

const today = () => new Date().toISOString().split("T")[0];

const canvasToBlob = (
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number
): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("Impossible de convertir le canvas en image")),
      type,
      quality
    );
  });

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// Mapbox GL v3 n'a pas d'option « pixelRatio » : la taille réelle du canvas WebGL
// vaut taille CSS × window.devicePixelRatio. Pour une carte de 3508×4961, cela donnait
// un canvas de 7016×9922 px sur un écran Retina (×2) et 10524×14883 px sur iPhone (×3),
// trop lourd pour être rendu de façon fiable. On force donc un ratio de 1 le temps de
// l'export : le canvas fait exactement 3508×4961 px, quel que soit l'appareil.
const withDevicePixelRatio = async <T>(
  ratio: number,
  task: () => Promise<T>
): Promise<T> => {
  const original = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  Object.defineProperty(window, "devicePixelRatio", {
    configurable: true,
    get: () => ratio,
  });
  try {
    return await task();
  } finally {
    if (original) {
      Object.defineProperty(window, "devicePixelRatio", original);
    } else {
      delete (window as unknown as Record<string, unknown>).devicePixelRatio;
    }
  }
};

// Ajoute le tracé GPX et les points de départ/arrivée par-dessus le design.
// À faire une fois le style chargé : Mapbox efface les couches ajoutées
// lorsqu'un style est (re)chargé.
const addRouteLayers = (
  map: mapboxgl.Map,
  gpxGeoJson: GeoJson,
  traceColor: string,
  lineWidth: number
) => {
  map.addSource("route", { type: "geojson", data: gpxGeoJson });
  map.addLayer({
    id: "route",
    type: "line",
    source: "route",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": traceColor,
      "line-width": lineWidth * EXPORT_LINE_SCALE,
    },
  });

  const lineFeature = gpxGeoJson.features.find(
    (feature) => feature.geometry.type === "LineString"
  );
  if (!lineFeature || lineFeature.geometry.type !== "LineString") return;

  const coordinates = lineFeature.geometry.coordinates;
  map.addSource("route-points", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: [coordinates[0], coordinates[coordinates.length - 1]].map(
        (point) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: point },
          properties: {},
        })
      ),
    },
  });
  map.addLayer({
    id: "route-points-bg",
    type: "circle",
    source: "route-points",
    paint: {
      "circle-radius": 13 * Math.sqrt(EXPORT_WIDTH / PREVIEW_WIDTH),
      "circle-color": "white",
      "circle-stroke-color": traceColor,
      "circle-stroke-width": lineWidth * EXPORT_LINE_SCALE * 0.75,
    },
  });
};

// Dessine une carte (design + tracé) dans un canvas de 3508×4961 px
const renderMapCanvas = (
  style: MapStyle,
  { center, zoom, gpxGeoJson, lineWidth }: MapExportOptions
): Promise<HTMLCanvasElement> =>
  new Promise((resolve, reject) => {
    let map: mapboxgl.Map | null = null;
    let mapContainer: HTMLDivElement | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    // Libère toujours la carte WebGL et son conteneur, même en cas d'erreur
    const cleanup = () => {
      clearTimeout(timeoutId);
      map?.remove();
      map = null;
      mapContainer?.remove();
      mapContainer = null;
    };

    const fail = (error: unknown) => {
      cleanup();
      reject(error);
    };

    try {
      // Conteneur hors écran à la taille finale de l'image
      mapContainer = document.createElement("div");
      mapContainer.style.width = `${EXPORT_WIDTH}px`;
      mapContainer.style.height = `${EXPORT_HEIGHT}px`;
      mapContainer.style.position = "absolute";
      mapContainer.style.left = "-9999px";
      document.body.appendChild(mapContainer);

      const mapStyle: string | MapboxStyle =
        style.id === "trace-only"
          ? createCustomStyle("#FFFFFF")
          : style.url || DEFAULT_STYLE_URL;

      const exportMap = new mapboxgl.Map({
        container: mapContainer,
        style: mapStyle,
        center,
        zoom: zoom + ZOOM_OFFSET,
        bearing: 0,
        pitch: 0,
        interactive: false,
        // Indispensable pour pouvoir relire l'image de la carte : sans cette option,
        // le navigateur vide le canvas WebGL après l'avoir affiché et l'export
        // produisait une image entièrement blanche (vérifié sur Safari/WebKit).
        preserveDrawingBuffer: true,
      });
      map = exportMap;

      timeoutId = setTimeout(() => {
        fail(
          new Error(
            `La carte "${style.name}" n'a pas pu être générée (délai dépassé).`
          )
        );
      }, MAP_EXPORT_TIMEOUT_MS);

      // Attendre que le design soit chargé avant d'ajouter le tracé
      exportMap.once("idle", async () => {
        try {
          if (gpxGeoJson) {
            addRouteLayers(
              exportMap,
              gpxGeoJson,
              style.traceColor || "#000000",
              lineWidth
            );
          }

          // Attendre que le tracé soit réellement dessiné. Une attente fixe
          // d'1 s ne suffisait pas toujours : le tracé pouvait manquer à l'export.
          await new Promise<void>((resolveIdle) => {
            exportMap.once("idle", () => resolveIdle());
            exportMap.triggerRepaint();
          });

          const canvas = document.createElement("canvas");
          canvas.width = EXPORT_WIDTH;
          canvas.height = EXPORT_HEIGHT;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("Impossible de créer le contexte canvas");
          }

          // Fond blanc : évite qu'une zone transparente devienne noire en JPEG
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);
          ctx.drawImage(exportMap.getCanvas(), 0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

          cleanup();
          resolve(canvas);
        } catch (error) {
          fail(error);
        }
      });
    } catch (error) {
      fail(error);
    }
  });

// Convertit le canvas dans le format demandé
const encodeMap = async (
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  styleName: string
): Promise<ExportedFile> => {
  const baseName = `carte-${styleName}-${today()}`;

  if (format === "svg") {
    const dataUrl = await blobToDataUrl(await canvasToBlob(canvas, "image/png"));
    return {
      content: `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
                <svg width="3508" height="4961" xmlns="http://www.w3.org/2000/svg">
                  <image href="${dataUrl}" width="3508" height="4961"/>
                </svg>`,
      fileName: `${baseName}.svg`,
    };
  }

  if (format === "png") {
    return {
      content: await canvasToBlob(canvas, "image/png"),
      fileName: `${baseName}.png`,
    };
  }

  return {
    content: await canvasToBlob(canvas, "image/jpeg", 0.85),
    fileName: `${baseName}.jpg`,
  };
};

// Image PNG du profil altimétrique dans la couleur du tracé d'un style
const generateElevationProfileImage = async (
  style: MapStyle,
  elevationData: ElevationData
): Promise<ExportedFile> => {
  const container = document.createElement("div");
  container.style.width = "2500px";
  container.style.height = "350px";
  container.style.position = "absolute";
  container.style.left = "-9999px";
  document.body.appendChild(container);

  const canvas = document.createElement("canvas");
  canvas.width = 2500;
  canvas.height = 350;
  container.appendChild(canvas);

  const traceColor = style.traceColor || "#000000";
  let chart: Chart | null = null;

  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Impossible d'obtenir le contexte 2D du canvas");
    }

    chart = new Chart(ctx, {
      type: "line",
      data: {
        labels: elevationData.distance.map((d) => (d / 1000).toFixed(1)),
        datasets: [
          {
            data: elevationData.elevation,
            borderColor: traceColor,
            backgroundColor: traceColor,
            tension: 0.4,
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        // Sans cela, l'image était capturée en pleine animation et le profil
        // exporté était écrasé.
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: { enabled: false },
        },
        scales: {
          x: { display: false, grid: { display: false } },
          y: { display: false, grid: { display: false } },
        },
      },
    });

    // Laisser le temps au graphique de s'adapter à son conteneur
    await new Promise((resolve) => setTimeout(resolve, 500));

    return {
      content: await canvasToBlob(canvas, "image/png"),
      fileName: `profil-altimetrique-${style.name}-${today()}.png`,
    };
  } finally {
    chart?.destroy();
    container.remove();
  }
};

// Génère le ZIP complet : une carte par style, plus les profils altimétriques
export const generateMapsZip = async (
  options: MapExportOptions
): Promise<{ zip: Blob; fileName: string }> => {
  // Chargée seulement au moment de l'export, pas à l'ouverture de la page
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();

  // Les cartes sont générées une par une : 4 cartes WebGL géantes rendues en
  // parallèle saturaient la mémoire graphique et le tracé pouvait manquer.
  await withDevicePixelRatio(1, async () => {
    for (const style of MAP_STYLES) {
      const canvas = await renderMapCanvas(style, options);
      const { content, fileName } = await encodeMap(
        canvas,
        options.format,
        style.name
      );
      zip.file(fileName, content);
    }
  });

  const { elevationData } = options;
  if (elevationData && elevationData.elevation.length > 0) {
    const profilesFolder = zip.folder("profils-altimetriques");
    if (profilesFolder) {
      for (const style of MAP_STYLES) {
        const { content, fileName } = await generateElevationProfileImage(
          style,
          elevationData
        );
        profilesFolder.file(fileName, content);
      }
    }
  }

  return {
    zip: await zip.generateAsync({ type: "blob" }),
    fileName: `cartes-${options.format}-${today()}.zip`,
  };
};
