const sections = [
  { id: "workspace", label: "Workspace", href: "/" },
  { id: "builder", label: "Builder", href: "/builder" },
  { id: "shop", label: "Dataset shop", href: "/shop" },
  { id: "monitor", label: "Monitor", href: "/monitor" },
  { id: "release", label: "MRI release", href: "/releases/haxby-faces" },
] as const;

export function LabNavigation({ active }: { active: (typeof sections)[number]["id"] }) {
  return <header className="labNav">
    <a className="skip" href="#lab-content">Skip to content</a>
    <a className="labBrand" href="/" aria-label="Arctic Dataset Lab home">
      <img src="/favicon.svg" width="38" height="38" alt=""/>
      <span>Arctic <strong>Dataset Lab</strong></span>
    </a>
    <nav aria-label="Main navigation">
      {sections.map(item => <a key={item.id} href={item.href} aria-current={active === item.id ? "page" : undefined}>{item.label}</a>)}
      <a className="usageNav" href="/releases/haxby-faces#usage">Build receipt</a>
    </nav>
  </header>;
}
