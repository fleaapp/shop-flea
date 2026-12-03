import { lazy, Suspense, useEffect, useLayoutEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation, useNavigate, Navigate } from "react-router-dom";
import { AuthProvider } from "@/context/AuthContext";
import { useNavBadgesSync } from "@/hooks/useNavBadges";
import ProtectedRoute from "@/components/ProtectedRoute";
import ErrorBoundary from "./components/ErrorBoundary";
import PageSkeleton from "./components/PageSkeleton";
import { forceRestoreRouteAppChrome } from "@/lib/appChrome";
import { getRouteFromNativeAuthUrl } from "@/lib/authRedirects";
import { PushNotificationSubscriber } from "@/components/PushNotificationSubscriber";
import OfflineBanner from "@/components/OfflineBanner";
import useKeyboardInputScroll from "@/hooks/useKeyboardInputScroll";


// Critical path – auth is loaded eagerly; app/feed routes are lazy so /auth paints first.
import Auth from "./pages/Auth";

const loadIndex = () => import("./pages/Index");
const loadListingDetails = () => import("./pages/ListingDetails");
const loadFavorites = () => import("./pages/Favorites");
const loadCart = () => import("./pages/Cart");
const loadCheckout = () => import("./pages/Checkout");
const loadCheckoutSuccess = () => import("./pages/CheckoutSuccess");
const loadProfile = () => import("./pages/Profile");
const loadCreateListing = () => import("./pages/CreateListing");
const loadEditListing = () => import("./pages/EditListing");
const loadEditProfile = () => import("./pages/EditProfile");
const loadNotifications = () => import("./pages/Notifications");
const loadSettings = () => import("./pages/Settings");
const loadContactSupport = () => import("./pages/ContactSupport");
const loadChatConversation = () => import("./pages/ChatConversation");
const loadSellerProfile = () => import("./pages/SellerProfile");
const loadFAQ = () => import("./pages/FAQ");
const loadOrderChat = () => import("./pages/OrderChat");
const loadSales = () => import("./pages/Sales");
const loadOffers = () => import("./pages/Offers");
const loadSellerDashboard = () => import("./pages/SellerDashboard");

const loadInstall = () => import("./pages/Install");
const loadSuggestionBox = () => import("./pages/SuggestionBox");
const loadForgotPassword = () => import("./pages/ForgotPassword");
const loadResetPassword = () => import("./pages/ResetPassword");
const loadVerifyEmail = () => import("./pages/VerifyEmail");
const loadAuthCallback = () => import("./pages/AuthCallback");
const loadUnsubscribe = () => import("./pages/Unsubscribe");
const loadNotFound = () => import("./pages/NotFound");
const loadTerms = () => import("./pages/Terms");
const loadPrivacyPolicy = () => import("./pages/PrivacyPolicy");
const loadAdminDashboard = () => import("./pages/admin/AdminDashboard");
const loadAdminTransactions = () => import("./pages/admin/AdminTransactions");
const loadAdminUsers = () => import("./pages/admin/AdminUsers");
const loadAdminListings = () => import("./pages/admin/AdminListings");
const loadAdminErrors = () => import("./pages/admin/AdminErrors");
const loadAdminErrorLogs = () => import("./pages/admin/AdminErrorLogs");
const loadAdminBrands = () => import("./pages/admin/AdminBrands");
const loadAdminRefunds = () => import("./pages/admin/AdminRefunds");
const loadAdminPayoutReviews = () => import("./pages/admin/AdminPayoutReviews");
const loadAdminApprovals = () => import("./pages/admin/AdminApprovals");
const loadAuthenticatedProviders = () => import("./components/AuthenticatedProviders");

const Index = lazy(loadIndex);
const ListingDetails = lazy(loadListingDetails);
const Favorites = lazy(loadFavorites);
const Cart = lazy(loadCart);
const Checkout = lazy(loadCheckout);
const CheckoutSuccess = lazy(loadCheckoutSuccess);
const Profile = lazy(loadProfile);
const CreateListing = lazy(loadCreateListing);
const EditListing = lazy(loadEditListing);
const EditProfile = lazy(loadEditProfile);
const Notifications = lazy(loadNotifications);
const Settings = lazy(loadSettings);
const ContactSupport = lazy(loadContactSupport);
const ChatConversation = lazy(loadChatConversation);
const SellerProfile = lazy(loadSellerProfile);
const FAQ = lazy(loadFAQ);
const OrderChat = lazy(loadOrderChat);
const Sales = lazy(loadSales);
const Offers = lazy(loadOffers);
const SellerDashboard = lazy(loadSellerDashboard);

const Install = lazy(loadInstall);
const SuggestionBox = lazy(loadSuggestionBox);
const ForgotPassword = lazy(loadForgotPassword);
const ResetPassword = lazy(loadResetPassword);
const VerifyEmail = lazy(loadVerifyEmail);
const AuthCallback = lazy(loadAuthCallback);
const Unsubscribe = lazy(loadUnsubscribe);
const NotFound = lazy(loadNotFound);
const Terms = lazy(loadTerms);
const PrivacyPolicy = lazy(loadPrivacyPolicy);
const AdminDashboard = lazy(loadAdminDashboard);
const AdminTransactions = lazy(loadAdminTransactions);
const AdminUsers = lazy(loadAdminUsers);
const AdminListings = lazy(loadAdminListings);
const AdminErrors = lazy(loadAdminErrors);
const AdminErrorLogs = lazy(loadAdminErrorLogs);
const AdminBrands = lazy(loadAdminBrands);
const AdminRefunds = lazy(loadAdminRefunds);
const AdminPayoutReviews = lazy(loadAdminPayoutReviews);
const AdminApprovals = lazy(loadAdminApprovals);
const AuthenticatedProviders = lazy(loadAuthenticatedProviders);
import AdminHome from "@/components/admin/AdminHome";
import AdminRoute from "@/components/admin/AdminRoute";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      // Avoid 3x exponential-backoff retries on missing RPCs / columns which add seconds of latency
      retry: (failureCount, error: unknown) => {
        const queryError = error as { code?: string | number; status?: string | number } | null;
        const code = queryError?.code ?? queryError?.status;
        if (code === 'PGRST202' || code === 'PGRST204' || code === '42703' || code === 404 || code === 400) {
          return false;
        }
        return failureCount < 1;
      },
    },
  },
});

const PageLoader = () => <PageSkeleton />;

const AuthRouteFallback = () => <div className="fixed inset-0 bg-primary" />;

const NativeDeepLinkHandler = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (!cap?.isNativePlatform?.()) return;

    let removeListener: (() => void) | undefined;
    let cancelled = false;

    void import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('appUrlOpen', ({ url }) => {
          const route = getRouteFromNativeAuthUrl(url);
          if (route) {
            // Close the in-app browser sheet (SFSafariViewController) that was
            // opened for Google/Stripe/etc. so we return to the app UI before
            // navigating to the callback route.
            void import('@capacitor/browser')
              .then(({ Browser }) => Browser.close())
              .catch(() => undefined);
            navigate(route, { replace: false });
          }
        }),
      )
      .then((handle) => {
        if (cancelled) {
          void handle.remove();
          return;
        }
        removeListener = () => void handle.remove();
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      removeListener?.();
    };
  }, [navigate]);

  return null;
};

// Bridges push-tap events (native `pushNotificationActionPerformed` and web
// service-worker `notificationclick` postMessage) into React Router
// navigation. Kept inside <BrowserRouter> so it has access to `navigate`.
const PushOpenHandler = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === 'string' && detail.startsWith('/')) {
        navigate(detail);
      }
    };
    window.addEventListener('flea-open-notification', handler);
    return () => window.removeEventListener('flea-open-notification', handler);
  }, [navigate]);

  return null;
};

const AppContent = () => {
  const location = useLocation();
  const isStandaloneSite = false;
  const isAuthRoute = /^\/(auth|forgot-password|reset-password|verify-email)(\/|$)/.test(location.pathname);

  // Keeps focused inputs visible above the on-screen keyboard (sheets/drawers included).
  useKeyboardInputScroll();


  useEffect(() => {
    const currentRoute = `${location.pathname}${location.search}${location.hash}`;
    if (!location.pathname.startsWith("/listing/")) {
      sessionStorage.setItem("flea_last_non_listing_route", currentRoute);
    }
  }, [location.pathname, location.search, location.hash]);

  // Sync iOS/PWA safe-area strip with the current route background before paint.
  // Native resume/appStateChange listeners are registered ONCE inside
  // src/lib/appChrome.ts — do NOT register them here too (caused duplicate
  // App.addListener calls in Xcode and raced the Capacitor bridge during boot).
  useLayoutEffect(() => {
    // Use the force variant so the internal `lastAppliedColor` guard cannot
    // skip clearing a stale `.boot-auth` chrome state after leaving /auth.
    forceRestoreRouteAppChrome();
    const onVisibility = () => {
      if (!document.hidden) forceRestoreRouteAppChrome();
    };
    window.addEventListener("pageshow", forceRestoreRouteAppChrome);
    window.addEventListener("focus", forceRestoreRouteAppChrome);
    window.addEventListener("popstate", forceRestoreRouteAppChrome);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pageshow", forceRestoreRouteAppChrome);
      window.removeEventListener("focus", forceRestoreRouteAppChrome);
      window.removeEventListener("popstate", forceRestoreRouteAppChrome);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [location.pathname]);


  useEffect(() => {
    if (isAuthRoute) return;

    const prefetchCoreRoutes = () => {
      void loadFavorites();
      void loadCart();
      void loadProfile();
      void loadNotifications();
      void loadSettings();
      // Heavy/common destinations users tap from buttons — preload so navigation is instant
      void loadListingDetails();
      void loadCheckout();
      void loadCreateListing();
      void loadEditListing();
      void loadSellerProfile();
      void loadChatConversation();
      void loadOrderChat();
      void loadSales();
    };

    if (typeof requestIdleCallback !== 'undefined') {
      requestIdleCallback(prefetchCoreRoutes, { timeout: 2000 });
      return;
    }

    const timeoutId = window.setTimeout(prefetchCoreRoutes, 1200);
    return () => window.clearTimeout(timeoutId);
  }, [isAuthRoute]);

  const routes = (
    <Routes>
          <Route path="/" element={<ProtectedRoute mode="guest-or-auth"><AdminHome><Index /></AdminHome></ProtectedRoute>} />
          <Route path="/about" element={<Navigate to="/" replace />} />
          <Route path="/install" element={<Install />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/app" element={<Navigate to="/" replace />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="/listing/:id" element={<ProtectedRoute mode="public"><ListingDetails /></ProtectedRoute>} />
          <Route path="/favorites" element={<ProtectedRoute mode="public"><Favorites /></ProtectedRoute>} />
          <Route path="/cart" element={<ProtectedRoute mode="public"><Cart /></ProtectedRoute>} />
          <Route path="/checkout" element={<ProtectedRoute><Checkout /></ProtectedRoute>} />
          <Route path="/checkout/success" element={<CheckoutSuccess />} />
          <Route path="/profile" element={<ProtectedRoute mode="public"><Profile /></ProtectedRoute>} />
          <Route path="/create" element={<ProtectedRoute><CreateListing /></ProtectedRoute>} />
          <Route path="/listing/:id/edit" element={<ProtectedRoute><EditListing /></ProtectedRoute>} />
          <Route path="/notifications" element={<ProtectedRoute mode="public"><Notifications /></ProtectedRoute>} />

          <Route path="/settings" element={<ProtectedRoute mode="public"><Settings /></ProtectedRoute>} />
          <Route path="/settings/profile" element={<ProtectedRoute><EditProfile /></ProtectedRoute>} />
          <Route path="/suggestion-box" element={<ProtectedRoute><SuggestionBox /></ProtectedRoute>} />
          <Route path="/faq" element={<ProtectedRoute mode="public"><FAQ /></ProtectedRoute>} />
          <Route path="/contact-support" element={<ProtectedRoute><ContactSupport /></ProtectedRoute>} />
          <Route path="/contact-support/:threadId" element={<ProtectedRoute><ChatConversation /></ProtectedRoute>} />
          <Route path="/seller/:sellerId" element={<ProtectedRoute mode="public"><SellerProfile /></ProtectedRoute>} />
          <Route path="/sales" element={<ProtectedRoute mode="public"><Sales /></ProtectedRoute>} />
          <Route path="/offers" element={<ProtectedRoute><Offers /></ProtectedRoute>} />
          <Route path="/seller-dashboard" element={<ProtectedRoute><SellerDashboard /></ProtectedRoute>} />
          <Route path="/order-chat/:orderId" element={<ProtectedRoute><OrderChat /></ProtectedRoute>} />
          <Route path="/admin/login" element={<Navigate to="/auth?redirect=/admin" replace />} />
          <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
          <Route path="/admin/transactions" element={<AdminRoute><AdminTransactions /></AdminRoute>} />
          <Route path="/admin/users" element={<AdminRoute><AdminUsers /></AdminRoute>} />
          <Route path="/admin/listings" element={<AdminRoute><AdminListings /></AdminRoute>} />
          <Route path="/admin/errors" element={<AdminRoute><AdminErrors /></AdminRoute>} />
          <Route path="/admin/error-logs" element={<AdminRoute><AdminErrorLogs /></AdminRoute>} />
          <Route path="/admin/brands" element={<AdminRoute><AdminBrands /></AdminRoute>} />
          <Route path="/admin/refunds" element={<AdminRoute><AdminRefunds /></AdminRoute>} />
          <Route path="/admin/payout-reviews" element={<AdminRoute><AdminPayoutReviews /></AdminRoute>} />
          <Route path="/admin/approvals" element={<AdminRoute><AdminApprovals /></AdminRoute>} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="*" element={<NotFound />} />
    </Routes>
  );

  return (
    <>
      <OfflineBanner />
      <Toaster />
      <Sonner />
      {isAuthRoute ? (
        <Suspense fallback={<AuthRouteFallback />}>{routes}</Suspense>
      ) : (
        <Suspense fallback={<PageLoader />}>
          <AuthenticatedProviders enabled={!isStandaloneSite}>{routes}</AuthenticatedProviders>
        </Suspense>
      )}
    </>
  );
};

// Keeps unread counts + Home Screen icon badge live on every screen.
const NavBadgesSync = () => {
  useNavBadgesSync();
  return null;
};

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <NativeDeepLinkHandler />
        <PushOpenHandler />
        <AuthProvider>
          <TooltipProvider>
            <PushNotificationSubscriber />
            <NavBadgesSync />
            <AppContent />
          </TooltipProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;