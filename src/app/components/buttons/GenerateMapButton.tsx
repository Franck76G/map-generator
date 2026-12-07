import React, { useRef, useState } from "react";
import { saveAs } from "file-saver";
import { GeoJson } from "../../utils/gpx";
import { ExportFormat } from "../inputs/FormatSelector";
import { ElevationData, generateMapsZip } from "../../services/mapExport";

interface GenerateMapButtonProps {
  center: [number, number];
  zoom: number;
  gpxGeoJson: GeoJson | null;
  exportFormat: ExportFormat;
  lineWidth: number;
  elevationData?: ElevationData | null;
}

const LOADING_MESSAGE = `
  <div style="position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
              background: rgba(0,0,0,0.8); color: white; padding: 20px; border-radius: 10px; z-index: 9999;">
    <p>Génération des cartes en cours...</p>
    <p>Veuillez patienter, cela peut prendre quelques instants.</p>
  </div>
`;

const GenerateMapButton = ({
  center,
  zoom,
  gpxGeoJson,
  exportFormat,
  lineWidth,
  elevationData,
}: GenerateMapButtonProps) => {
  // Empêche de lancer deux exports en même temps
  const [isExporting, setIsExporting] = useState(false);
  const exportInProgress = useRef(false);

  const handleGenerateMap = async () => {
    if (exportInProgress.current) return;
    exportInProgress.current = true;
    setIsExporting(true);

    const loadingElement = document.createElement("div");
    loadingElement.innerHTML = LOADING_MESSAGE;
    document.body.appendChild(loadingElement);

    try {
      const { zip, fileName } = await generateMapsZip({
        center,
        zoom,
        gpxGeoJson,
        lineWidth,
        format: exportFormat,
        elevationData,
      });
      saveAs(zip, fileName);
    } catch (error) {
      console.error("Erreur lors de la génération des cartes:", error);
      alert(
        "Une erreur est survenue lors de la génération des cartes. Veuillez réessayer."
      );
    } finally {
      loadingElement.remove();
      exportInProgress.current = false;
      setIsExporting(false);
    }
  };

  return (
    <button
      onClick={handleGenerateMap}
      className="mb-4 w-full bg-blue-600 text-white py-3 rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:bg-blue-400 disabled:cursor-not-allowed"
      disabled={isExporting || !gpxGeoJson}
    >
      {isExporting ? (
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
