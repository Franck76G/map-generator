// Chart.js limité aux modules réellement utilisés (courbe d'altitude),
// au lieu de "chart.js/auto" qui embarque tous les types de graphiques.
import {
  CategoryScale,
  Chart,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
} from "chart.js";

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale
);

export { Chart };
