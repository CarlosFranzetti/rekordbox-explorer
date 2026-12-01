import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import Index from './pages/Index';
import NotFound from './pages/NotFound';

// This build can write to a drive, so it cannot promise the drive is untouched
// the way the viewer does. What it can say truthfully is what protects a save.
const WHAT_PROTECTS_A_SAVE =
  'Nothing is being written to your drive now. If you were saving a playlist when this happened, ' +
  'open the drive again: every save backs the library up first, and Backups can restore it.';

const App = () => (
  <AppErrorBoundary reassurance={WHAT_PROTECTS_A_SAVE}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Index />} />
          {/* Add custom routes above the catch-all. */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
      {/* Page-view only; your library never leaves the browser. See PRIVACY.md.
          Optional, so it must never be able to crash the app. */}
      <AppErrorBoundary fallback={null}>
        <Analytics />
      </AppErrorBoundary>
    </TooltipProvider>
  </AppErrorBoundary>
);

export default App;
