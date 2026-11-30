import type { ReactNode } from 'react';
import { TP } from '../assets/tailoraAssets';

interface HeroHeaderProps {
  children: ReactNode;
}

export function HeroHeader({ children }: HeroHeaderProps) {
  return (
    <header className="hero">
      <img className="hero-tp" src={TP} alt="" aria-hidden="true" />
      <div className="hero-inner">{children}</div>
    </header>
  );
}
