import { DatasetBuilder } from "../../components/dataset-builder";
import "./builder.css";
export const metadata = {
  title: "Dataset builder | Arctic Dataset Lab",
  description:
    "Join publisher datasets, review individual observations and order the exact edition you inspected.",
};
export default function Page() {
  return <DatasetBuilder />;
}
