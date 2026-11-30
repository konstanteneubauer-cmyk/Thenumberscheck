import logoAsset from "@/assets/thenumberscheck-logo.png";
import monogramAsset from "@/assets/thenumberscheck-monogram.png";
import monogramLightAsset from "@/assets/thenumberscheck-monogram-light.png";

export function BrandLogo({ className = "" }: { className?: string }) {
  return <img className={`brand-logo ${className}`} src={logoAsset} alt="TheNumbersCheck" width={925} height={403} draggable={false} />;
}

export function BrandMonogram({ className = "" }: { className?: string }) {
  return <img className={`brand-monogram ${className}`} src={monogramAsset} alt="" aria-hidden="true" width={558} height={245} draggable={false} />;
}

export function BrandMonogramLight({ className = "" }: { className?: string }) {
  return <img className={`brand-monogram ${className}`} src={monogramLightAsset} alt="" aria-hidden="true" width={558} height={245} draggable={false} />;
}
