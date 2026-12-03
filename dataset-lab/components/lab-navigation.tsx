const sections = [
  { id: "workspace", label: "Workspace", href: "/" },
  { id: "builder", label: "Builder", href: "/builder" },
  { id: "shop", label: "Datasets", href: "/shop" },
  { id: "monitor", label: "Monitor", href: "/monitor" },
] as const;

const datasets = [
  { id: "shop", label: "Dataset shop", href: "/shop" },
  { id: "retina", label: "Retinal scans", href: "/releases/retinal-scans" },
  { id: "release", label: "fMRI windows", href: "/releases/haxby-faces" },
] as const;

type Section = (typeof sections)[number]["id"] | (typeof datasets)[number]["id"] | "mcp";

export function LabNavigation({ active }: { active: Section }) {
  const withinDatasets = datasets.some(({ id }) => active === id);
  return (
    <header className="platformHeader">
      <a className="skip" href="#lab-content">
        Skip to content
      </a>
      <div className="platformBar">
        <a className="labBrand" href="/" aria-label="Arctic Dataset Lab home">
          <img src="/favicon.svg" width="38" height="38" alt="" />
          <span>
            Arctic <strong>Dataset Lab</strong>
          </span>
        </a>
        <nav className="platformPrimary" aria-label="Main navigation">
          {sections.map((item) => (
            <a
              key={item.id}
              href={item.href}
              data-current={active === item.id || (item.id === "shop" && withinDatasets)}
              aria-current={active === item.id ? "page" : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <a
          className="platformConnect"
          href="/integrations"
          aria-current={active === "mcp" ? "page" : undefined}
        >
          <span aria-hidden="true" className="platformConnectDot" />
          <span>Connect MCP</span>
        </a>
      </div>
      {withinDatasets && (
        <nav className="platformDatasets" aria-label="Dataset navigation">
          {datasets.map((item) => (
            <a
              key={item.id}
              href={item.href}
              aria-current={active === item.id ? "page" : undefined}
            >
              {item.label}
            </a>
          ))}
          {active === "release" && (
            <a className="platformReceipt" href="/releases/haxby-faces#usage">
              Build receipt
            </a>
          )}
        </nav>
      )}
    </header>
  );
}
