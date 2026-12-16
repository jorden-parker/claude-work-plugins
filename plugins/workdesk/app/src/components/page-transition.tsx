import { ViewTransition, type ReactNode } from 'react'

const DIRECTIONAL = { 'nav-forward': 'nav-forward', 'nav-back': 'nav-back', default: 'none' }

export const PageTransition = ({ children }: { children: ReactNode }) => (
  <ViewTransition enter={DIRECTIONAL} exit={DIRECTIONAL} default="none">
    {children}
  </ViewTransition>
)
