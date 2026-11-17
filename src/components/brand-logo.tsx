import logoAsset from "@/assets/thenumberscheck-logo.png.asset.json";
import monogramAsset from "@/assets/thenumberscheck-monogram.png.asset.json";
import monogramLightAsset from "@/assets/thenumberscheck-monogram-light.png.asset.json";

export function BrandLogo({ className = "" }: { className?: string }) {
  return <img className={`brand-logo ${className}`} src={logoAsset.url} alt="TheNumbersCheck" width={925} height={403} draggable={false} />;
}

export function BrandMonogram({ className = "" }: { className?: string }) {
  return <img className={`brand-monogram ${className}`} src={monogramAsset.url} alt="" aria-hidden="true" width={558} height={245} draggable={false} />;
}

export function BrandMonogramLight({ className = "" }: { className?: string }) {
  return <img className={`brand-monogram ${className}`} src={monogramLightAsset.url} alt="" aria-hidden="true" width={558} height={245} draggable={false} />;
}
