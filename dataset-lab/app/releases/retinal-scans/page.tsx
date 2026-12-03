import { LabNavigation } from "../../../components/lab-navigation";
import { RetinaExplorer } from "../../../components/retina-explorer";
import "./retina.css";

export const metadata = {
  title: "Retinal scans | Arctic Dataset Lab",
  description:
    "Explore original RetinaMNIST fundus images by grade and split, then download the publisher archive.",
};

export default function Page() {
  return (
    <main className="lab retinaPage">
      <LabNavigation active="retina" />
      <div id="lab-content" tabIndex={-1}>
        <RetinaExplorer />
      </div>
    </main>
  );
}
