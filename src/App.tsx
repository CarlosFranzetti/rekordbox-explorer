import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";

// True of this build only: the viewer opens drives read-only and has no code
// that writes to one. The editor branch cannot make this promise.
const DRIVE_IS_UNTOUCHED =
  "Your drive is fine. This app only reads it, so nothing on it has been changed.";

const App = () => (
  <AppErrorBoundary reassurance={DRIVE_IS_UNTOUCHED}>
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
