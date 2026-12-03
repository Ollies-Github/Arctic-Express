import type {Metadata} from "next";
import "./globals.css";
import "./platform.css";
export const metadata:Metadata={title:"Arctic Dataset Lab",icons:{icon:"/favicon.svg"},description:"Request a dataset, review its publisher sources, inspect the labels and export the selected rows."};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
