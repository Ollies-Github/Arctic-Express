import type {Metadata} from "next";
import "./globals.css";
export const metadata:Metadata={title:"Arctic Dataset Lab",description:"Inspect imaging cohorts, test joins and check publisher evidence."};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
