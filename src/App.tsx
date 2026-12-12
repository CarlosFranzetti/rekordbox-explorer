import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import Index from './pages/Index';
import NotFound from './pages/NotFound';

// True of this build only (the editor, `for-later`). It writes to a drive when a
// playlist edit is saved, as well as for backups and restores, so it cannot say
// "we only read it": a crash may have landed mid-write. It says what protects the
// drive instead. The viewer on `main` makes a narrower promise.
const DRIVE_PROTECTION =
  'Your music files were not touched. This app writes to a drive only when you save a playlist edit, ' +
  'press Back up now, Restore or Delete in Backups, or Save the rescue to this drive, or have switched on ' +
  'automatic backups. If one of those was running: every playlist save backs the library up first and puts ' +
  'it back if the write does not verify, a backup or a rescue only counts once it has been read back and ' +
  'checked, so a half-finished one is ignored, and a restore always saves what was on the drive first. ' +
  'After reloading, open Backups to see what is on the drive.';

const App = () => (
  <AppErrorBoundary reassurance={DRIVE_PROTECTION}>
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
