import { Link, useLocation } from "@tanstack/react-router";
import { House, MapPin, Layers, ChartNoAxesColumnIncreasing, Users, ArrowLeft, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BrandLogo, BrandMonogramLight } from "./brand-logo";
import type { ReactNode } from "react";

const navigation = [{ name: "Dashboard", to: "/dashboard", icon: House }, { name: "Filialen", to: "/filialen", icon: MapPin }, { name: "Übersichten", to: "/uebersichten", icon: Layers }, { name: "Kennzahlen", to: "/kennzahlen", icon: ChartNoAxesColumnIncreasing }, { name: "Einladungen", to: "/einladungen", icon: Users }] as const;
export function AppShell({ children, setup = false }: { children: ReactNode; setup?: boolean }) {
  const location = useLocation();
  return <div className="app-shell"><aside className="sidebar"><Link to="/" className="brand" aria-label="TheNumbersCheck – Einrichtung"><span className="brand-plate"><BrandLogo/></span></Link>{!setup && <nav aria-label="Hauptnavigation">{navigation.map(item => <Button key={item.to} variant="nav" asChild className={location.pathname === item.to ? "active" : ""}><Link to={item.to}><item.icon/><span>{item.name}</span>{item.to !== "/dashboard" && <span className="nav-later">Später</span>}</Link></Button>)}</nav>}<div className="sidebar-bottom"><span className="sidebar-seal"><BrandMonogramLight/></span><span>Mit Überblick. Mit Weitblick.</span></div><svg className="sidebar-wave" viewBox="0 0 240 160" preserveAspectRatio="none" aria-hidden="true"><path d="M0 35C100-35 112 110 240 45V160H0Z" className="wave-back"/><path d="M0 105C95 75 150 35 240 45V160H0Z" className="wave-front"/><path d="M0 35C100-35 112 110 240 45" className="wave-line"/></svg></aside><main className={setup ? "main-content setup-content" : "main-content"}>{children}</main></div>;
}
export function ComingSoon({ title }: { title: string }) {
  return <AppShell><div className="page-heading"><h1>{title}</h1><p>Dieser Bereich folgt in einer späteren Phase.</p></div><section className="coming-soon"><Info/><h2>Noch nicht verfügbar</h2><p>Im Prototyp sind die Einrichtung und die Startseite verfügbar.</p><Button variant="branch" asChild><Link to="/dashboard"><ArrowLeft/>Zur Startseite</Link></Button></section><DemoNote/></AppShell>;
}
export function DemoNote() { return <div className="demo-note"><Info size={15}/>Demonstrationsmodus · ausschließlich fiktive Daten</div>; }