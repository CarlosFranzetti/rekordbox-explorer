import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";

// True of this build only. The viewer reads a drive, and writes to it in exactly
// two situations: automatic backups are switched on, or someone pressed Back up
// now / Restore / Delete in Backups. So this cannot say "we only read it": a
// crash may have landed mid-backup. It says what protects the drive instead.
// The editor branch makes a different promise again.
const DRIVE_PROTECTION =
  "Your music files were not touched. This app writes to a drive only when you press Back up now, " +
  "Restore or Delete in Backups, or Save the rescue to this drive, or have switched on automatic backups. " +
  "If one of those was running: a backup or a rescue only counts once it has been read back and checked, " +
  "so a half-finished one is ignored, and a restore always saves what was on the drive first. After reloading, open Backups to see " +
  "what is on the drive.";

const App = () => (
  <AppErrorBoundary reassurance={DRIVE_PROTECTION}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
      {/* Page-view counting is optional. It must never be able to crash the app. */}
      <AppErrorBoundary fallback={null}>
        <Analytics />
      </AppErrorBoundary>
    </TooltipProvider>
  </AppErrorBoundary>
);

export default App;
