import React, { useRef, useState } from "react";
import { GeoJson } from "../../utils/gpx";
import mapboxgl, { Style as MapboxStyle } from "mapbox-gl";
import { MAP_STYLES } from "../inputs/ColorSelector";
import JSZip from "jszip";
import { saveAs } from "file-saver";
import { ExportFormat } from "../inputs/FormatSelector";
import Chart from "chart.js/auto";

interface GenerateMapButtonProps {
  center: [number, number];
  zoom: number;
  gpxGeoJson: GeoJson | null;
  isLoading?: boolean;
  onClick: () => void;
  exportFormat: ExportFormat;
  lineWidth: number;
  elevationData?: {
    elevation: number[];
    distance: number[];
  } | null;
}

// Délai maximum pour générer une carte (chargement du style + tuiles + tracé).
// Évite que l'export reste bloqué indéfiniment si un style ne se charge pas.
const MAP_EXPORT_TIMEOUT_MS = 60000;

// Mapbox GL v3 n'a pas d'option « pixelRatio » : la taille réelle du canvas WebGL
// vaut taille CSS × window.devicePixelRatio. Pour une carte de 3508×4961, cela donnait
// un canvas de 7016×9922 px sur un écran Retina (×2) et 10524×14883 px sur iPhone (×3),
// trop lourd pour être rendu de façon fiable. On force donc un ratio de 1 le temps de
// l'export : le canvas fait exactement 3508×4961 px, quel que soit l'appareil.
const withDevicePixelRatio = async <T,>(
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

const GenerateMapButton = ({
  center,
  zoom,
  gpxGeoJson,
  isLoading = false,
  onClick,
  exportFormat,
  lineWidth,
  elevationData,
}: GenerateMapButtonProps) => {
  // Empêche de lancer deux exports en même temps (le bouton ne restait désactivé
  // que 3 s alors que la génération dure plus longtemps).
  const [isExporting, setIsExporting] = useState(false);
  const exportInProgress = useRef(false);

  const handleGenerateMap = async () => {
    if (exportInProgress.current) return;
    exportInProgress.current = true;
    setIsExporting(true);

    // Appeler la fonction onClick pour toute logique supplémentaire
    onClick();

    // Créer un élément de chargement
    const loadingElement = document.createElement("div");
    loadingElement.innerHTML = `
      <div style="position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); 
                  background: rgba(0,0,0,0.8); color: white; padding: 20px; border-radius: 10px; z-index: 9999;">
        <p>Génération des cartes en cours...</p>
        <p>Veuillez patienter, cela peut prendre quelques instants.</p>
      </div>
    `;
    document.body.appendChild(loadingElement);

    try {
      // Créer un nouvel objet ZIP
      const zip = new JSZip();

      // Générer les cartes pour tous les styles, une par une : 4 cartes WebGL
      // géantes rendues en parallèle saturaient la mémoire graphique et le tracé
      // pouvait manquer dans les images.
      const fileContents = await withDevicePixelRatio(1, async () => {
        const results = [];
        for (const mapStyle of MAP_STYLES) {
          results.push(
            await generateMapForStyle(
              mapStyle.id,
              mapStyle.name,
              mapStyle.url || "mapbox://styles/mapbox/streets-v11"
            )
          );
        }
        return results;
      });

      // Ajouter chaque fichier au ZIP
      fileContents.forEach(({ content, fileName }) => {
        zip.file(fileName, content);
      });

      // Si des données d'élévation sont disponibles, générer les profils altimétriques pour chaque style
      if (elevationData && elevationData.elevation.length > 0) {
        // Créer un dossier pour les profils altimétriques
        const profilesFolder = zip.folder("profils-altimetriques");

        if (profilesFolder) {
          for (const mapStyle of MAP_STYLES) {
            const { content, fileName } = await generateElevationProfileImage(
              mapStyle.id,
              mapStyle.name,
              mapStyle.traceColor || "#000000"
            );
            profilesFolder.file(fileName, content);
          }
        }
      }

      // Générer le ZIP et le télécharger
      const zipContent = await zip.generateAsync({ type: "blob" });
      saveAs(
        zipContent,
        `cartes-${exportFormat}-${new Date().toISOString().split("T")[0]}.zip`
      );
    } catch (error) {
      console.error("Erreur lors de la génération des cartes:", error);
      alert(
        "Une erreur est survenue lors de la génération des cartes. Veuillez réessayer."
      );
    } finally {
      // Supprimer l'indicateur de chargement
      document.body.removeChild(loadingElement);
      exportInProgress.current = false;
      setIsExporting(false);
    }
  };

  // Fonction pour générer une image du profil altimétrique pour un style donné
  const generateElevationProfileImage = async (
    styleId: string,
    styleName: string,
    traceColor: string
  ): Promise<{ content: Blob; fileName: string }> => {
    return new Promise<{ content: Blob; fileName: string }>(
      (resolve, reject) => {
        try {
          // Créer un conteneur temporaire
          const container = document.createElement("div");
          container.style.width = "2500px";
          container.style.height = "350px";
          container.style.position = "absolute";
          container.style.left = "-9999px";
          document.body.appendChild(container);

          // Créer un canvas
          const canvas = document.createElement("canvas");
          canvas.width = 2500;
          canvas.height = 350;
          container.appendChild(canvas);

          // Obtenir le contexte du canvas
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("Impossible d'obtenir le contexte 2D du canvas");
          }

          // Créer un graphique Chart.js
          const chart = new Chart(ctx, {
            type: "line",
            data: {
              labels:
                elevationData?.distance.map((d) => (d / 1000).toFixed(1)) || [],
              datasets: [
                {
                  data: elevationData?.elevation || [],
                  borderColor: traceColor,
                  backgroundColor: traceColor
                    .replace("rgb", "rgba")
                    .replace(")", ", 0.5)"),
                  tension: 0.4,
                  pointRadius: 0,
                },
              ],
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              // Sans cela, l'image était capturée en pleine animation (500 ms
              // sur 1000 ms) et le profil exporté était écrasé.
              animation: false,
              plugins: {
                legend: {
                  display: false,
                },
                tooltip: {
                  enabled: false,
                },
              },
              scales: {
                y: {
                  display: false,
                  grid: {
                    display: false,
                  },
                },
                x: {
                  display: false,
                  grid: {
                    display: false,
                  },
                },
              },
            },
          });

          // Attendre que le graphique soit rendu
          setTimeout(() => {
            try {
              // Convertir le canvas en blob
              canvas.toBlob((blob) => {
                if (!blob) {
                  reject(
                    new Error("Impossible de convertir le canvas en blob")
                  );
                  return;
                }

                // Nettoyer
                chart.destroy();
                document.body.removeChild(container);

                // Résoudre avec le contenu
                resolve({
                  content: blob,
                  fileName: `profil-altimetrique-${styleName}-${
                    new Date().toISOString().split("T")[0]
                  }.png`,
                });
              }, "image/png");
            } catch (error) {
              reject(error);
            }
          }, 500);
        } catch (error) {
          reject(error);
        }
      }
    );
  };

  const createCustomStyle = (backgroundColor: string): MapboxStyle => {
    const version = 8 as const;
    return {
      version,
      sources: {},
      layers: [
        {
          id: "background",
          type: "background",
          paint: {
            "background-color": backgroundColor,
          },
        },
      ],
    };
  };

  const generateMapForStyle = async (
    styleId: string,
    styleName: string,
    styleUrl: string
  ): Promise<{
    content: Blob | string;
    fileName: string;
    styleName: string;
  }> => {
    return new Promise<{
      content: Blob | string;
      fileName: string;
      styleName: string;
    }>((resolve, reject) => {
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
        // Calculer l'ajustement de zoom basé sur le rapport des tailles
        // PreviewMap: 550x778px, Image générée: 3508x4961px
        const previewWidth = 550;
        const previewHeight = 778;
        const exportWidth = 3508;
        const exportHeight = 4961;
        // Hauteur du profil altimétrique : 160px (comme la preview) * ratio d'export
        // const profileExportHeight = Math.round(
        //   160 * (exportHeight / previewHeight)
        // );

        // Calculer le rapport de taille
        const widthRatio = exportWidth / previewWidth;
        const heightRatio = exportHeight / previewHeight;
        const sizeRatio = Math.max(widthRatio, heightRatio);

        // Ajuster le zoom en fonction du rapport logarithmique
        // Chaque niveau de zoom x2 = zoom+1, donc log2(ratio) donne le nombre de niveaux à ajuster
        const zoomOffset = Math.log2(sizeRatio);
        const adjustedZoom = zoom + zoomOffset;

        // Créer un conteneur pour la carte
        mapContainer = document.createElement("div");
        mapContainer.style.width = "3508px";
        mapContainer.style.height = "4961px";
        mapContainer.style.position = "absolute";
        mapContainer.style.left = "-9999px";
        document.body.appendChild(mapContainer);

        // Déterminer le style à utiliser pour la carte
        let styleToUse: string | MapboxStyle = styleUrl;
        if (styleId === "trace-only") {
          styleToUse = createCustomStyle("#FFFFFF");
        }

        // Créer la carte
        const exportMap = new mapboxgl.Map({
          container: mapContainer,
          style: styleToUse,
          center,
          zoom: adjustedZoom,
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
              `La carte "${styleName}" n'a pas pu être générée (délai dépassé).`
            )
          );
        }, MAP_EXPORT_TIMEOUT_MS);

        // Attendre que la carte soit chargée
        exportMap.once("idle", async () => {
          try {
            // Ajouter le tracé GPX
            if (gpxGeoJson) {
              exportMap.addSource("route", {
                type: "geojson",
                data: gpxGeoJson,
              });

              exportMap.addLayer({
                id: "route",
                type: "line",
                source: "route",
                layout: {
                  "line-join": "round",
                  "line-cap": "round",
                },
                paint: {
                  "line-color":
                    MAP_STYLES.find((s) => s.id === styleId)?.traceColor ||
                    "#000000",
                  "line-width": lineWidth * 4.77,
                },
              });

              // Ajouter les points de début et fin
              const lineFeature = gpxGeoJson.features.find(
                (feature) => feature.geometry.type === "LineString"
              );

              if (lineFeature && lineFeature.geometry.type === "LineString") {
                const coordinates = lineFeature.geometry.coordinates;

                // Créer une source pour les points
                exportMap.addSource("route-points", {
                  type: "geojson",
                  data: {
                    type: "FeatureCollection",
                    features: [
                      {
                        type: "Feature",
                        geometry: {
                          type: "Point",
                          coordinates: coordinates[0],
                        },
                        properties: {},
                      },
                      {
                        type: "Feature",
                        geometry: {
                          type: "Point",
                          coordinates: coordinates[coordinates.length - 1],
                        },
                        properties: {},
                      },
                    ],
                  },
                });

                // Ajouter une couche pour les cercles blancs
                exportMap.addLayer({
                  id: "route-points-bg",
                  type: "circle",
                  source: "route-points",
                  paint: {
                    "circle-radius": 13 * Math.sqrt(exportWidth / previewWidth),
                    "circle-color": "white",
                    "circle-stroke-color":
                      MAP_STYLES.find((s) => s.id === styleId)?.traceColor ||
                      "#000000",
                    "circle-stroke-width": lineWidth * 4.77 * 0.75,
                  },
                });
              }
            }

            // Attendre que le tracé soit réellement dessiné. L'ancienne attente fixe
            // d'1 s ne suffisait pas toujours : le tracé pouvait manquer à l'export.
            await new Promise<void>((resolveIdle) => {
              exportMap.once("idle", () => resolveIdle());
              exportMap.triggerRepaint();
            });

            // Créer un canvas pour la capture
            const canvas = document.createElement("canvas");
            canvas.width = exportWidth;
            canvas.height = exportHeight;
            const ctx = canvas.getContext("2d");

            if (!ctx) {
              throw new Error("Impossible de créer le contexte canvas");
            }

            // Fond blanc : évite qu'une zone transparente devienne noire en JPEG
            ctx.fillStyle = "#FFFFFF";
            ctx.fillRect(0, 0, exportWidth, exportHeight);

            // Capturer la carte
            const mapCanvas = exportMap.getCanvas();
            ctx.drawImage(
              mapCanvas,
              0,
              0,
              exportWidth,
              exportHeight // On dessine la carte sur toute la hauteur
            );

            let fileContent: Blob | string;
            let fileName: string;

            if (exportFormat === "svg") {
              const dataUrl = canvas.toDataURL("image/png");
              fileContent = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
                <svg width="3508" height="4961" xmlns="http://www.w3.org/2000/svg">
                  <image href="${dataUrl}" width="3508" height="4961"/>
                </svg>`;
              fileName = `carte-${styleName}-${
                new Date().toISOString().split("T")[0]
              }.svg`;
            } else if (exportFormat === "png") {
              const dataUrl = canvas.toDataURL("image/png");
              const binaryString = atob(dataUrl.split(",")[1]);
              const bytes = new Uint8Array(binaryString.length);
              for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
              }
              fileContent = new Blob([bytes], { type: "image/png" });
              fileName = `carte-${styleName}-${
                new Date().toISOString().split("T")[0]
              }.png`;
            } else {
              const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
              const binaryString = atob(dataUrl.split(",")[1]);
              const bytes = new Uint8Array(binaryString.length);
              for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
              }
              fileContent = new Blob([bytes], { type: "image/jpeg" });
              fileName = `carte-${styleName}-${
                new Date().toISOString().split("T")[0]
              }.jpg`;
            }

            // Nettoyer
            cleanup();

            // Retourner le contenu
            resolve({
              content: fileContent,
              fileName: fileName,
              styleName: styleName,
            });
          } catch (error) {
            fail(error);
          }
        });
      } catch (error) {
        fail(error);
      }
    });
  };

  return (
    <button
      onClick={handleGenerateMap}
      className="mb-4 w-full bg-blue-600 text-white py-3 rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:bg-blue-400 disabled:cursor-not-allowed"
      disabled={isLoading || isExporting || !gpxGeoJson}
    >
      {isLoading || isExporting ? (
        <span className="flex items-center justify-center">
          <svg
            className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            ></circle>
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            ></path>
          </svg>
          Génération en cours...
        </span>
      ) : (
        "Générer les 4 styles de carte avec profils altimétriques"
      )}
    </button>
  );
};

export default GenerateMapButton;
