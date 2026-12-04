import AdminAiUsagePage from "./pages/AdminAiUsagePage";
import { useState, useEffect, useCallback } from "react";
import { Toaster } from "@/components/ui/toaster";
import ImageLightbox from "@/components/ImageLightbox";

import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ThemeProvider, useTheme } from "@/contexts/ThemeContext";
import { CharacterAppearanceProvider } from "@/contexts/CharacterAppearanceContext";
import { supabase } from "@/integrations/supabase/client";
import { CartProvider } from "@/contexts/CartContext";
import { RadioProvider } from "@/contexts/RadioContext";
import { PlaylistProvider } from "@/contexts/PlaylistContext";
import AppLayout from "./components/AppLayout";
import HomePage from "./pages/HomePage";
import HomeSearchPage from "./pages/HomeSearchPage";
import FeedPage from "./pages/FeedPage";
import ExplorePage from "./pages/ExplorePage";
import BooksIntroPage from "./pages/books/BooksIntroPage";
import BooksLibraryPage from "./pages/books/BooksLibraryPage";
import BooksCategoryPage from "./pages/books/BooksCategoryPage";
import BooksKidsIntroPage from "./pages/books/BooksKidsIntroPage";
import BooksKidsLibraryPage from "./pages/books/BooksKidsLibraryPage";
import BookReaderPage from "./pages/books/BookReaderPage";
import BookUploadPage from "./pages/books/BookUploadPage";
import MyBooksPage from "./pages/books/MyBooksPage";
import BooksMyListPage from "./pages/books/BooksMyListPage";
import ArtistProfilePage from "./pages/ArtistProfilePage";
import RadioPage from "./pages/RadioPage";
import RadioStationsPage from "./pages/RadioStationsPage";
import LivePodcastLobbyPage from "./pages/podcast/LivePodcastLobbyPage";
import PodcastRoomPage from "./pages/podcast/PodcastRoomPage";
import PodcastJoinPage from "./pages/podcast/PodcastJoinPage";
import StudiosPage from "./pages/StudiosPage";
import MyStudiosPage from "./pages/MyStudiosPage";
import MyBookingsPage from "./pages/MyBookingsPage";
import MyCircleRedirect from "./pages/circle/MyCircleRedirect";
import CirclePage from "./pages/circle/CirclePage";
import PersonalCircleGate from "./pages/circle/PersonalCircleGate";
import CircleSettingsPage from "./pages/circle/CircleSettingsPage";
import CircleLiveRoomPage from "./pages/circle/CircleLiveRoomPage";
import PublicLiveGate from "./pages/circle/PublicLiveGate";

import ProfilePage from "./pages/ProfilePage";
import TermsPage from "./pages/TermsPage";
import HelpPage from "./pages/HelpPage";
import LegalVaultPage from "./pages/LegalVaultPage";
import PlaylistsPage from "./pages/PlaylistsPage";
import SettingsPage from "./pages/SettingsPage";
import AuthPage from "./pages/AuthPage";
import OAuthConsent from "./pages/OAuthConsent";
import NotFound from "./pages/NotFound";
import MySongsPage from "./pages/MySongsPage";
import MyPodcastsPage from "./pages/MyPodcastsPage";
import MyVideosPage from "./pages/MyVideosPage";

import MyProjectsPage from "./pages/MyProjectsPage";
import MyStorePage from "./pages/MyStorePage";
import EarningsPage from "./pages/EarningsPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import StorePage from "./pages/StorePage";
import MessagesPage from "./pages/MessagesPage";
import BrowseSongsPage from "./pages/BrowseSongsPage";
import BrowseVideosPage from "./pages/BrowseVideosPage";
import PurchasesPage from "./pages/PurchasesPage";
import NewsFeedPage from "./pages/NewsFeedPage";
import ArticlePage from "./pages/ArticlePage";
import NewsCategoryPage from "./pages/NewsCategoryPage";
import MyBoostsPage from "./pages/MyBoostsPage";
import HelpDeskPage from "./pages/HelpDeskPage";
import AdminCustomerRelationsPage from "./pages/AdminCustomerRelationsPage";
import AdminTrustSafetyPage from "./pages/AdminTrustSafetyPage";
import AdminContentPage from "./pages/AdminContentPage";
import AdminDealsVerificationPage from "./pages/AdminDealsVerificationPage";
import AdminSoundLibraryPage from "./pages/AdminSoundLibraryPage";
import CommunityTimeoutPage from "./pages/CommunityTimeoutPage";
import CommunityTimeoutScreen from "./components/CommunityTimeoutScreen";
import LocationGate from "@/components/location/LocationGate";
import ModerationBanner from "./components/ModerationBanner";
import { useModerationStatus } from "./hooks/use-moderation-status";
import { SafetyBalanceProvider } from "@/contexts/SafetyBalanceContext";
import SafetyRouteShell from "@/components/safety/SafetyRouteShell";
import SafetyCenterPage from "./pages/safety/SafetyCenterPage";
import DigitalBalancePage from "./pages/safety/DigitalBalancePage";
import ParentDashboardPage from "./pages/safety/ParentDashboardPage";
import MeetHomePage from "./pages/meet/MeetHomePage";
import MeetSetupPage from "./pages/meet/MeetSetupPage";
import MeetProfilePage from "./pages/meet/MeetProfilePage";
import MeetInboxPage from "./pages/meet/MeetInboxPage";
import MeetInterviewStagePage from "./pages/meet/MeetInterviewStagePage";
import AskYajPage from "./pages/AskYajPage";
import YajAiSettingsPage from "./pages/YajAiSettingsPage";
import YajAiConversationSettingsPage from "./pages/YajAiConversationSettingsPage";
import YajAiAvatarPage from "./pages/YajAiAvatarPage";
import JobsPage from "./pages/JobsPage";
import JobDetailPage from "./pages/JobDetailPage";
import GigDetailPage from "./pages/GigDetailPage";
import MyJobsPage from "./pages/MyJobsPage";
import MyGigsPage from "./pages/MyGigsPage";
import LocalHelpHomePage from "./pages/local-help/LocalHelpHomePage";
import GigBoardPage from "./pages/local-help/GigBoardPage";
import LocalHelpCategoryPage from "./pages/local-help/LocalHelpCategoryPage";
import LocalHelpProPage from "./pages/local-help/LocalHelpProPage";
import LocalHelpBusinessPage from "./pages/local-help/LocalHelpBusinessPage";
import MarketplaceHomePage from "./pages/marketplace/MarketplaceHomePage";
import MarketplaceSearchPage from "./pages/marketplace/MarketplaceSearchPage";
import MarketplaceCategoryPage from "./pages/marketplace/MarketplaceCategoryPage";
import MarketplaceListingPage from "./pages/marketplace/MarketplaceListingPage";
import MarketplaceCreatePage from "./pages/marketplace/MarketplaceCreatePage";
import MarketplaceProfilePage from "./pages/marketplace/MarketplaceProfilePage";
import MarketplaceSavedPage from "./pages/marketplace/MarketplaceSavedPage";
import MarketplaceAccountPage from "./pages/marketplace/MarketplaceAccountPage";
import MarketplaceMessagesPage from "./pages/marketplace/MarketplaceMessagesPage";
import MarketplaceSettingsPage from "./pages/marketplace/MarketplaceSettingsPage";
import MarketplaceOffersPage from "./pages/marketplace/MarketplaceOffersPage";
import MarketplacePurchasesPage from "./pages/marketplace/MarketplacePurchasesPage";
import MarketplaceSalesPage from "./pages/marketplace/MarketplaceSalesPage";
import FiveUnderPage from "./pages/marketplace/FiveUnderPage";
import StoreProductPage from "./pages/marketplace/StoreProductPage";
import SellerStorePage from "./pages/marketplace/StorePage";

import MarketplaceCartPage from "./pages/marketplace/MarketplaceCartPage";
import MarketplaceOrdersPage from "./pages/marketplace/MarketplaceOrdersPage";
import StoreDashboardPage from "./pages/marketplace/StoreDashboardPage";
import MarketplaceReceiptsPage from "./pages/marketplace/MarketplaceReceiptsPage";

import WellnessHomePage from "./pages/wellness/WellnessHomePage";
import WellnessSleepPage from "./pages/wellness/WellnessSleepPage";
import WellnessMovePage from "./pages/wellness/WellnessMovePage";
import WellnessRelaxPage from "./pages/wellness/WellnessRelaxPage";
import WellnessHabitsPage from "./pages/wellness/WellnessHabitsPage";
import WellnessFoodPage from "./pages/wellness/WellnessFoodPage";
import BlockingSettingsPage from "./pages/BlockingSettingsPage";
import ResumeBuilderPage from "./pages/ResumeBuilderPage";
import JobPreferencesPage from "./pages/JobPreferencesPage";
import EmployerDashboardPage from "./pages/EmployerDashboardPage";
import ProDashboardPage from "./pages/pro/ProDashboardPage";
import ProOpportunitiesDashboardPage from "./pages/pro/ProOpportunitiesDashboardPage";
import ProEventsDashboardPage from "./pages/pro/ProEventsDashboardPage";
import JobInterviewPage from "./pages/JobInterviewPage";
import ChatCallPage from "./pages/ChatCallPage";
import IncomingCallListener from "./components/call/IncomingCallListener";

import ServicesPage from "./pages/ServicesPage";
import ServiceDetailPage from "./pages/ServiceDetailPage";
import EventsPage from "./pages/EventsPage";
import GamesHubPage from "./pages/games/GamesHubPage";
import TicTacToePage from "./pages/games/TicTacToePage";
import ConnectFourPage from "./pages/games/ConnectFourPage";
import CheckersPage from "./pages/games/CheckersPage";
import DominoesPage from "./pages/games/DominoesPage";
import TriviaPage from "./pages/games/TriviaPage";
import YajDashPage from "./pages/games/YajDashPage";
import PoolPage from "./pages/games/PoolPage";
import BoxingPage from "./pages/games/BoxingPage";
import BattleshipPage from "./pages/games/BattleshipPage";
import PokerPage from "./pages/games/PokerPage";
import PopShotPage from "./pages/games/PopShotPage";
import KnockHockeyPage from "./pages/games/KnockHockeyPage";
import BingoPage from "./pages/games/BingoPage";
import MiniGolfPage from "./pages/games/MiniGolfPage";
import SnakeRoyalePage from "./pages/games/SnakeRoyalePage";
import SugarRushPage from "./pages/games/SugarRushPage";
import ObbyPage from "./pages/games/ObbyPage";
import CityRunPage from "./pages/games/CityRunPage";
import TreasureRushPage from "./pages/games/TreasureRushPage";
import TowerEscapePage from "./pages/games/TowerEscapePage";
import SurvivalIslandPage from "./pages/games/SurvivalIslandPage";
import NeighborhoodPage from "./pages/games/NeighborhoodPage";
import EventDetailPage from "./pages/EventDetailPage";
import DealsHomePage from "./pages/deals/DealsHomePage";
import DealDetailPage from "./pages/deals/DealDetailPage";
import MyDealsPage from "./pages/deals/MyDealsPage";
import DealCreatePage from "./pages/deals/DealCreatePage";
import DealBusinessDashboardPage from "./pages/deals/DealBusinessDashboardPage";
import DealNotificationsPage from "./pages/deals/DealNotificationsPage";
import DealPublishingPolicyPage from "./pages/deals/DealPublishingPolicyPage";
import DealBecomeBusinessPage from "./pages/deals/DealBecomeBusinessPage";



import TermsAgreementGate from "./components/TermsAgreementGate";
import { toast } from "sonner";
import { unlockFeedAudioSession } from "@/lib/feed-video-playback";


const queryClient = new QueryClient();


const ProtectedRoutes = () => {
  const { user, loading } = useAuth();
  const location = useLocation();
  const publicYajAi = location.pathname === "/ask-yaj" || location.pathname.startsWith("/ask-yaj/");
  const { themeSetupDone } = useTheme();
  const { status: moderation, loading: moderationLoading, refresh: refreshModeration, isLockedOut } =
    useModerationStatus();
  const [termsAccepted, setTermsAccepted] = useState<boolean | null>(null);
  const [termsLoading, setTermsLoading] = useState(true);
  const [termsCheckError, setTermsCheckError] = useState(false);
  const [termsCheckAttempt, setTermsCheckAttempt] = useState(0);
  const [showThemePicker, setShowThemePicker] = useState(false);

  // Initialize theme – default to light mode
  useEffect(() => {
    const theme = localStorage.getItem("wheuat_theme");
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.remove("light");
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
      root.classList.add("light");
      localStorage.setItem("wheuat_theme", "light");
    }
  }, []);

  // Terms acceptance is stored on the profile. A network failure / timeout is
  // NOT evidence that consent is missing and must never reopen the agreement.
  useEffect(() => {
    if (!user) {
      setTermsAccepted(null);
      setTermsCheckError(false);
      setTermsLoading(false);
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setTermsLoading(true);
    setTermsCheckError(false);
    setTermsAccepted(null);

    const check = async () => {
      try {
        const result = await Promise.race([
          supabase
            .from("profiles")
            .select("terms_accepted_at")
            .eq("user_id", user.id)
            .maybeSingle(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Terms lookup timed out")), 10000);
          }),
        ]);
        if (!active) return;
        if (result.error) throw result.error;
        // Only a successful DB response can establish a missing acceptance.
        setTermsAccepted(Boolean(result.data?.terms_accepted_at));
      } catch (error) {
        if (!active) return;
        console.error("[terms] Could not load acceptance status", error);
        setTermsCheckError(true);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (active) setTermsLoading(false);
      }
    };
    void check();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [user?.id, termsCheckAttempt]);

  // Show theme picker after terms accepted if not set up
  useEffect(() => {
    if (termsAccepted && themeSetupDone === false) {
      setShowThemePicker(true);
    }
  }, [termsAccepted, themeSetupDone]);

  const handleAcceptTerms = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from("profiles")
      .update({ terms_accepted_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .select("terms_accepted_at")
      .maybeSingle();
    if (error || !data?.terms_accepted_at) {
      console.error("[terms] Acceptance could not be saved", error);
      toast.error("Could not save your acceptance. Please try again.");
      throw error || new Error("Terms acceptance was not saved");
    }
    setTermsAccepted(true);
  }, [user?.id]);

  if (loading || termsLoading || (user && moderationLoading)) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user && publicYajAi) {
    return (
      <AppLayout>
        <Routes>
          <Route path="/ask-yaj" element={<AskYajPage />} />
          <Route path="/ask-yaj/settings" element={<YajAiSettingsPage />} />
          <Route path="/ask-yaj/conversation-settings" element={<YajAiConversationSettingsPage />} />
          <Route path="/ask-yaj/avatar" element={<YajAiAvatarPage />} />
          <Route path="*" element={<Navigate to="/ask-yaj" replace />} />
        </Routes>
      </AppLayout>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  if (termsCheckError) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-lg font-bold">Could not verify your account settings</h1>
        <p className="text-sm text-muted-foreground">
          Your previous Terms acceptance may already be saved. Check your connection and retry;
          you don't need to accept the agreement again.
        </p>
        <button type="button" onClick={() => setTermsCheckAttempt((n) => n + 1)}
          className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">
          Retry
        </button>
      </div>
    );
  }

  if (!termsAccepted) {
    return (
      <div className="min-h-screen bg-background text-foreground max-w-lg mx-auto relative">
        <Routes>
          <Route path="/terms" element={<TermsPage />} />
          <Route path="*" element={<TermsAgreementGate onAccept={handleAcceptTerms} />} />
        </Routes>
      </div>
    );
  }

  // Suspended / permanently closed — calm Community Timeout (not a “jail”).
  if (isLockedOut) {
    return (
      <CommunityTimeoutScreen
        status={moderation}
        mode="full"
        onRestored={() => void refreshModeration()}
      />
    );
  }

  return (
    <SafetyBalanceProvider>
    <SafetyRouteShell
      showThemePicker={showThemePicker}
      onThemeComplete={() => setShowThemePicker(false)}
    >
    <AppLayout>
      <ModerationBanner />
      <LocationGate />
      <Routes>

        <Route path="/" element={<HomePage />} />
        <Route path="/search" element={<HomeSearchPage />} />
        <Route path="/safety" element={<SafetyCenterPage />} />
        <Route path="/safety/balance" element={<DigitalBalancePage />} />
        <Route path="/safety/parent" element={<ParentDashboardPage />} />
        <Route path="/radio" element={<RadioPage />} />
        <Route path="/radio/stations" element={<RadioStationsPage />} />
        <Route path="/podcast/live" element={<LivePodcastLobbyPage />} />
        <Route path="/podcast/room/:sessionId" element={<PodcastRoomPage />} />
        <Route path="/podcast/join/:code" element={<PodcastJoinPage />} />
        <Route path="/projects" element={<Navigate to="/my-projects" replace />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/legal-vault" element={<LegalVaultPage />} />
        <Route path="/library" element={<PlaylistsPage />} />
        <Route path="/playlists" element={<PlaylistsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/settings/balance" element={<DigitalBalancePage />} />
        <Route path="/my-songs" element={<MySongsPage />} />
        <Route path="/my-podcasts" element={<MyPodcastsPage />} />
        <Route path="/my-videos" element={<MyVideosPage />} />

        <Route path="/my-projects" element={<MyProjectsPage />} />
        <Route path="/my-store" element={<MyStorePage />} />
        <Route path="/earnings" element={<EarningsPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/store" element={<StorePage />} />
        <Route path="/messages" element={<MessagesPage />} />
        <Route path="/browse-songs" element={<BrowseSongsPage />} />
        <Route path="/browse-videos" element={<BrowseVideosPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/news-feed" element={<NewsFeedPage />} />
        <Route path="/article/:id" element={<ArticlePage />} />
        <Route path="/news/:category" element={<NewsCategoryPage />} />
        <Route path="/my-boosts" element={<MyBoostsPage />} />
        <Route path="/helpdesk" element={<HelpDeskPage />} />
        <Route path="/ask-yaj" element={<AskYajPage />} />
        <Route path="/ask-yaj/settings" element={<YajAiSettingsPage />} />
        <Route path="/ask-yaj/conversation-settings" element={<YajAiConversationSettingsPage />} />
        <Route path="/ask-yaj/avatar" element={<YajAiAvatarPage />} />
        <Route path="/explore" element={<ExplorePage />} />
        <Route path="/books" element={<BooksIntroPage />} />
        <Route path="/books/library" element={<BooksLibraryPage />} />
        <Route path="/books/category/:slug" element={<BooksCategoryPage />} />
        <Route path="/books/kids" element={<BooksKidsIntroPage />} />
        <Route path="/books/kids/library" element={<BooksKidsLibraryPage />} />
        <Route path="/books/read/:id" element={<BookReaderPage />} />
        <Route path="/books/create" element={<BookUploadPage />} />
        <Route path="/books/upload" element={<Navigate to="/books/create" replace />} />
        <Route path="/books/edit/:id" element={<BookUploadPage />} />
        <Route path="/books/my-books" element={<MyBooksPage />} />
        <Route path="/books/my-list" element={<BooksMyListPage />} />
        <Route path="/meet" element={<MeetHomePage />} />
        <Route path="/meet/setup" element={<MeetSetupPage />} />
        <Route path="/meet/inbox" element={<MeetInboxPage />} />
        <Route path="/meet/stage/:hostUserId" element={<MeetInterviewStagePage />} />
        <Route path="/meet/u/:userId" element={<MeetProfilePage />} />
        <Route path="/local-help" element={<Navigate to="/gigs" replace />} />
        <Route path="/local-help/services" element={<LocalHelpHomePage />} />
        <Route path="/local-help/business" element={<LocalHelpBusinessPage />} />
        <Route path="/local-help/pro/:userId" element={<LocalHelpProPage />} />
        <Route path="/local-help/:categoryId" element={<LocalHelpCategoryPage />} />
        <Route path="/marketplace" element={<MarketplaceHomePage />} />
        <Route path="/marketplace/search" element={<MarketplaceSearchPage />} />
        <Route path="/marketplace/category/:slug" element={<MarketplaceCategoryPage />} />
        <Route path="/marketplace/five-under" element={<FiveUnderPage />} />
        <Route path="/marketplace/product/:id" element={<StoreProductPage />} />
        <Route path="/marketplace/store/:sellerId" element={<SellerStorePage />} />

        <Route path="/marketplace/cart" element={<MarketplaceCartPage />} />
        <Route path="/marketplace/orders" element={<MarketplaceOrdersPage />} />
        <Route path="/marketplace/store-dashboard" element={<StoreDashboardPage />} />
        <Route path="/marketplace/receipts" element={<MarketplaceReceiptsPage />} />
        <Route path="/marketplace/listing/:id" element={<MarketplaceListingPage />} />

        <Route path="/marketplace/create" element={<MarketplaceCreatePage />} />
        <Route path="/marketplace/edit/:id" element={<MarketplaceCreatePage />} />
        <Route path="/marketplace/profile/:userId" element={<MarketplaceProfilePage />} />
        <Route path="/marketplace/saved" element={<MarketplaceSavedPage />} />
        <Route path="/marketplace/purchases" element={<MarketplacePurchasesPage />} />
        <Route path="/marketplace/sales" element={<MarketplaceSalesPage />} />
        <Route path="/marketplace/offers" element={<MarketplaceOffersPage />} />
        <Route path="/marketplace/messages" element={<MarketplaceMessagesPage />} />
        <Route path="/marketplace/settings" element={<MarketplaceSettingsPage />} />
        <Route path="/marketplace/account" element={<MarketplaceAccountPage />} />
        <Route path="/wellness" element={<WellnessHomePage />} />
        <Route path="/wellness/sleep" element={<WellnessSleepPage />} />
        <Route path="/wellness/move" element={<WellnessMovePage />} />
        <Route path="/wellness/relax" element={<WellnessRelaxPage />} />
        <Route path="/wellness/habits" element={<WellnessHabitsPage />} />
        <Route path="/wellness/food" element={<WellnessFoodPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/jobs/interview/:applicationId" element={<JobInterviewPage />} />
        <Route path="/call/:conversationId" element={<ChatCallPage />} />
        <Route path="/jobs/:id" element={<JobDetailPage />} />
        <Route path="/gigs" element={<GigBoardPage />} />
        <Route path="/gigs/:id" element={<GigDetailPage />} />
        <Route path="/my-jobs" element={<MyJobsPage />} />
        <Route path="/my-gigs" element={<MyGigsPage />} />
        <Route path="/settings/blocking" element={<BlockingSettingsPage />} />
        <Route path="/resume-builder" element={<ResumeBuilderPage />} />
        <Route path="/job-preferences" element={<JobPreferencesPage />} />
        <Route path="/employer-dashboard" element={<EmployerDashboardPage />} />
        <Route path="/pro" element={<ProDashboardPage />} />
        <Route path="/pro/opportunities" element={<ProOpportunitiesDashboardPage />} />
        <Route path="/pro/events" element={<ProEventsDashboardPage />} />
        <Route path="/communities" element={<Navigate to="/circle" replace />} />
        <Route path="/tv" element={<Navigate to="/explore" replace />} />
        <Route path="/tv/*" element={<Navigate to="/explore" replace />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/services/:id" element={<ServiceDetailPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/events/:id" element={<EventDetailPage />} />
        <Route path="/connections" element={<Navigate to="/circle" replace />} />
        <Route path="/games" element={<GamesHubPage />} />
        <Route path="/games/tic-tac-toe/:id" element={<TicTacToePage />} />
        <Route path="/games/connect-four/:id" element={<ConnectFourPage />} />
        <Route path="/games/checkers/:id" element={<CheckersPage />} />
        <Route path="/games/dominoes/:id" element={<DominoesPage />} />
        <Route path="/games/trivia/:id" element={<TriviaPage />} />
        <Route path="/games/dash" element={<YajDashPage />} />
        <Route path="/games/pool/:id" element={<PoolPage />} />
        <Route path="/games/boxing/:id" element={<BoxingPage />} />
        <Route path="/games/battleship/:id" element={<BattleshipPage />} />
        <Route path="/games/driving/:id" element={<Navigate to="/games" replace />} />
        <Route path="/games/poker/:id" element={<PokerPage />} />
        <Route path="/games/pop-shot/:id" element={<PopShotPage />} />
        <Route path="/games/knock-hockey/:id" element={<KnockHockeyPage />} />
        <Route path="/games/bingo/:id" element={<BingoPage />} />
        <Route path="/games/word-link/:id" element={<Navigate to="/games" replace />} />
        <Route path="/games/mini-golf/:id" element={<MiniGolfPage />} />
        <Route path="/games/snake-royale/:id" element={<SnakeRoyalePage />} />
        <Route path="/games/sugar-rush/:id" element={<SugarRushPage />} />
        <Route path="/games/obby/:id" element={<ObbyPage />} />
        <Route path="/games/city-run/:id" element={<CityRunPage />} />
        <Route path="/games/treasure-rush/:id" element={<TreasureRushPage />} />
        <Route path="/games/tower-escape/:id" element={<TowerEscapePage />} />
        <Route path="/games/survival-island/:id" element={<SurvivalIslandPage />} />
        <Route path="/games/neighborhood/:id" element={<NeighborhoodPage />} />

        <Route path="/deals" element={<DealsHomePage />} />
        <Route path="/deals/my" element={<MyDealsPage />} />
        <Route path="/deals/create" element={<DealCreatePage />} />
        <Route path="/deals/business" element={<DealBusinessDashboardPage />} />
        <Route path="/deals/become-business" element={<DealBecomeBusinessPage />} />
        <Route path="/deals/notifications" element={<DealNotificationsPage />} />
        <Route path="/deals/publishing-policy" element={<DealPublishingPolicyPage />} />
        <Route path="/deals/:id" element={<DealDetailPage />} />
        <Route path="/podcast/*" element={<Navigate to="/" replace />} />
        <Route path="/wstudio/*" element={<Navigate to="/" replace />} />
        <Route path="/ai-studio" element={<Navigate to="/" replace />} />
        <Route path="/circle" element={<MyCircleRedirect />} />
        <Route path="/circle/c/:id" element={<CirclePage />} />
        <Route path="/circle/c/:id/settings" element={<CircleSettingsPage />} />
        <Route path="/circle/c/:id/live" element={<CircleLiveRoomPage />} />
        <Route path="/live/u/:userId" element={<PublicLiveGate />} />
        <Route path="/live/:sessionId" element={<CircleLiveRoomPage />} />
        <Route path="/circle/u/:userId" element={<PersonalCircleGate />} />
        <Route path="/m/*" element={<Navigate to="/" replace />} />
        <Route path="/studios" element={<StudiosPage />} />
        <Route path="/my-studios" element={<MyStudiosPage />} />
        <Route path="/my-bookings" element={<MyBookingsPage />} />

        <Route path="/admin/tickets" element={<AdminCustomerRelationsPage />} />
        <Route path="/admin/customer-relations" element={<AdminCustomerRelationsPage />} />
        <Route path="/admin/trust-safety" element={<AdminTrustSafetyPage />} />
        <Route path="/admin/content" element={<AdminContentPage />} />
        <Route path="/admin/deals-verification" element={<AdminDealsVerificationPage />} />
        <Route path="/community-timeout" element={<CommunityTimeoutPage />} />
        <Route path="/admin/ai-usage" element={<AdminAiUsagePage />} />
        <Route path="/admin/sounds" element={<AdminSoundLibraryPage />} />
        <Route path="/battles" element={<Navigate to="/explore" replace />} />
        <Route path="/battle/:battleId" element={<Navigate to="/explore" replace />} />
        <Route path="/feed" element={<FeedPage />} />
        <Route path="/artist/:userId" element={<ArtistProfilePage />} />
        <Route path="/dollar-club" element={<Navigate to="/marketplace" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AppLayout>
    </SafetyRouteShell>
    </SafetyBalanceProvider>
  );
};

const App = () => {
  useEffect(() => {
    // Silent WAV data URI — playing this INSIDE the first user gesture
    // unlocks audible <video>/<audio> playback for the rest of the session
    // (required on iOS Safari and mobile Chrome — a flag alone won't do it).
    const SILENT_WAV =
      "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
    let primer: HTMLAudioElement | null = new Audio(SILENT_WAV);
    primer.muted = false;
    primer.volume = 1;
    primer.setAttribute("playsinline", "true");

    const unlock = () => {
      try {
        if (primer) {
          const p = primer.play();
          if (p && typeof p.then === "function") {
            p.then(() => {
              try { primer?.pause(); } catch { /* ignore */ }
              primer = null;
            }).catch(() => { primer = null; });
          }
        }
        // Also nudge an AudioContext (helps WebKit).
        const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (AC) {
          const ctx = new AC();
          if (ctx.state === "suspended") ctx.resume().catch(() => {});
          window.setTimeout(() => ctx.close().catch(() => {}), 200);
        }
      } catch { /* ignore */ }
      unlockFeedAudioSession();
    };

    const options = { once: true, capture: true } as AddEventListenerOptions;
    window.addEventListener("pointerdown", unlock, options);
    window.addEventListener("touchstart", unlock, options);
    window.addEventListener("keydown", unlock, options);
    window.addEventListener("click", unlock, options);
    return () => {
      window.removeEventListener("pointerdown", unlock, options);
      window.removeEventListener("touchstart", unlock, options);
      window.removeEventListener("keydown", unlock, options);
      window.removeEventListener("click", unlock, options);
    };
  }, []);

  if (window.location.pathname.startsWith("/.lovable/oauth/consent")) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <OAuthConsent />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }

/** Clear stale full-screen scroll locks whenever the route changes.
 * Explore used to own a fixed/locked viewport, but it is now a normal scrollable page
 * on both mobile and desktop. Leaving the old exception here trapped desktop Explore.
 */
const ScrollLockGuard = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    html.style.overflow = "";
    html.style.overflowY = "";
    html.style.overscrollBehavior = "";
    body.style.overflow = "";
    body.style.overflowY = "";
    body.style.position = "";
    body.style.inset = "";
    body.style.width = "";
    body.style.height = "";
    body.style.maxHeight = "";
  }, [pathname]);
  return null;
};

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <ImageLightbox />

        <HashRouter>
          <AuthProvider>
            <I18nProvider>
            <ThemeProvider>
              <CharacterAppearanceProvider>
                <CartProvider>
                  <PlaylistProvider>
                    <RadioProvider>
                      <div id="app-bg-layer" className="min-h-screen bg-background text-foreground">
                        <ScrollLockGuard />
                        <IncomingCallListener />

                        <Routes>
                          <Route path="/auth" element={<AuthPage />} />

                          <Route path="/index" element={<Navigate to="/" replace />} />
                          <Route path="/*" element={<ProtectedRoutes />} />
                        </Routes>
                      </div>
                    </RadioProvider>
                  </PlaylistProvider>
                </CartProvider>
              </CharacterAppearanceProvider>
            </ThemeProvider>
            </I18nProvider>
          </AuthProvider>
        </HashRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
