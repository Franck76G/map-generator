import React, { useEffect, useRef } from "react";
import { Chart } from "../../utils/chart";

interface ElevationProfileProps {
  id: string;
  elevationData: {
    elevation: number[];
    distance: number[];
  };
  color?: string;
}

export const ElevationProfile: React.FC<ElevationProfileProps> = ({
  id,
  elevationData,
  color = "#000",
}) => {
  const chartRef = useRef<HTMLCanvasElement>(null);
  const chartInstance = useRef<Chart | null>(null);

  useEffect(() => {
    if (!chartRef.current || !elevationData) return;

    if (chartInstance.current) {
      chartInstance.current.destroy();
    }

    const ctx = chartRef.current.getContext("2d");
    if (!ctx) return;

    chartInstance.current = new Chart(ctx, {
      type: "line",
      data: {
        labels: elevationData.distance.map((d) => `${d.toFixed(1)} km`),
        datasets: [
          {
            data: elevationData.elevation,
            borderColor: color,
            borderWidth: 1.5,
            fill: false,
            tension: 0,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointBorderWidth: 0,
            pointBackgroundColor: "rgba(0,0,0,0)",
            pointBorderColor: "rgba(0,0,0,0)",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { enabled: false },
        },
        elements: {
          line: { borderJoinStyle: "round" },
        },
        scales: {
          x: { display: false, grid: { display: false } },
          y: { display: false, grid: { display: false } },
        },
        animation: false,
        backgroundColor: "rgba(0,0,0,0)",
      },
    });

    return () => {
      if (chartInstance.current) {
        chartInstance.current.destroy();
      }
    };
  }, [elevationData, color]);

  return (
    <div className="absolute bottom-0 left-1/2 transform -translate-x-1/2 h-[160px] w-[90%] pointer-events-none flex justify-center items-end">
      <canvas ref={chartRef} id={id} />
    </div>
  );
};

export const exportElevationProfile = (id: string, filename: string) => {
  const canvas = document.getElementById(id) as HTMLCanvasElement;
  if (!canvas) return;

  const link = document.createElement("a");
  link.download = filename;
  link.href = canvas.toDataURL("image/png");
  link.click();
};
