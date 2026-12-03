import { EditionOffer } from "../../components/edition-offer";
import "../builder/builder.css";
export const metadata = {
  title: "Dataset edition | Arctic Dataset Lab",
  description: "Inspect a made-to-order dataset and buy the version shown.",
};
export default function Page() {
  return <EditionOffer />;
}
