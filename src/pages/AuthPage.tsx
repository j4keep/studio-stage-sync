import { useState, useEffect } from "react";
import { Mail, Lock, Eye, EyeOff, User, Calendar, ArrowLeft } from "lucide-react";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { ageBandFromDob, ageFromDob } from "@/lib/safety-balance";
import { signupAgeDecision, SUPPORTED_SIGNUP_COUNTRIES } from "@/lib/youth-jurisdiction";
import { formatAuthError, isAuthNetworkError, probeSupabaseAuthReachable } from "@/lib/auth-errors";
import { defaultLanguage, LANGUAGES } from "@/lib/locale-preferences";
import { useI18n } from "@/i18n/I18nProvider";
import yajLogo from "@/assets/yaj-logo.png";

type AuthView = "splash" | "welcome" | "login" | "signup" | "forgot";

// Kept in memory only, so the form survives the redraw that follows a language change.
const EMPTY_DRAFT = { view: "splash" as AuthView, email: "", password: "", fullName: "", dob: "", country: "" };
let authDraft = EMPTY_DRAFT;

const AuthPage = () => {
  const i18n = useI18n();
  const [view, setView] = useState<AuthView>(authDraft.view);
  const [email, setEmail] = useState(authDraft.email);
  const [password, setPassword] = useState(authDraft.password);
  const [fullName, setFullName] = useState(authDraft.fullName);
  const [dob, setDob] = useState(authDraft.dob);
  const [country, setCountry] = useState(authDraft.country);
  const [language, setLanguageChoice] = useState(i18n.language);
  // Picking a language redraws the app in it straight away; the draft above keeps the form filled in.
  const setLanguage = (code: string) => {
    setLanguageChoice(code);
    void i18n.setLanguage(code).catch(() => {});
  };
  const { user } = useAuth();
  useEffect(() => {
    authDraft = user ? EMPTY_DRAFT : { view, email, password, fullName, dob, country };
  }, [user, view, email, password, fullName, dob, country]);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [backendDown, setBackendDown] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  // Only same-origin relative paths are allowed as a post-login destination.
  const rawNext = searchParams.get("next");
  const nextPath = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;

  // Redirect if already logged in
  useEffect(() => {
    if (!user) return;
    if (nextPath) {
      window.location.href = `${window.location.origin}${nextPath}`;
      return;
    }
    navigate("/", { replace: true });
  }, [user, navigate, nextPath]);

  // Splash animation → welcome
  useEffect(() => {
    if (view === "splash") {
      const timer = setTimeout(() => setView("welcome"), 2400);
      return () => clearTimeout(timer);
    }
  }, [view]);

  // Detect unreachable Cloud/Supabase so "Load failed" isn't cryptic.
  useEffect(() => {
    let cancelled = false;
    void probeSupabaseAuthReachable().then((ok) => {
      if (!cancelled) setBackendDown(!ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Play pop sound on splash
  useEffect(() => {
    if (view === "splash") {
      const audio = new Audio("data:audio/wav;base64,UklGRl4AAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YToAAAA/P0BAQUJDREVGRkdHR0dHRkZFRENCQUA/Pj08Ozo5ODc2NTQzMjEwLy4tLCsqKSgnJiUkIyIhIA==");
      audio.volume = 0.3;
      audio.play().catch(() => {});
    }
  }, [view]);

  const handleLogin = async () => {
    if (!email || !password) return;
    setIsSubmitting(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setIsSubmitting(false);
    if (error) {
      const formatted = formatAuthError(error.message, "login");
      if (isAuthNetworkError(error.message)) setBackendDown(true);
      toast({ title: formatted.title, description: formatted.description, variant: "destructive" });
    }
  };

  const handleSignup = async () => {
    if (!email || !password || !fullName || !dob || !country) {
      toast({ title: "All fields required", description: "Please fill in all fields.", variant: "destructive" });
      return;
    }
    const decision = signupAgeDecision(ageFromDob(dob), country);
    if (!decision.allowed) {
      toast({ title: "Age or location requirement", description: decision.message, variant: "destructive" });
      return;
    }
    const band = ageBandFromDob(dob);
    if (band === "under_13") {
      toast({
        title: "Age requirement",
        description: "YAJ social accounts are currently available for users 13 and older.",
        variant: "destructive",
      });
      return;
    }
    if (band === "unknown") {
      toast({ title: "Invalid date of birth", description: "Please enter a valid date of birth.", variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: nextPath
          ? `${window.location.origin}/#/auth?next=${encodeURIComponent(nextPath)}`
          : `${window.location.origin}/auth`,
        data: {
          full_name: fullName,
          display_name: fullName,
          date_of_birth: dob,
          country_code: country,
          preferred_language: language,
          age_band: band,
        },
      },
    });
    setIsSubmitting(false);
    if (error) {
      const formatted = formatAuthError(error.message, "signup");
      if (isAuthNetworkError(error.message)) setBackendDown(true);
      toast({ title: formatted.title, description: formatted.description, variant: "destructive" });
    } else {
      toast({
        title: band === "teen" ? "Youth account created" : "Check your email",
        description:
          band === "teen"
            ? "We sent a confirmation link. YAJ Youth protections will apply automatically after you verify."
            : "We sent you a confirmation link to verify your account.",
      });
      setView("login");
    }
  };

  const handleForgotPassword = async () => {
    if (!email) {
      toast({ title: "Enter your email", description: "Please enter your email address.", variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    setIsSubmitting(false);
    if (error) {
      const formatted = formatAuthError(error.message, "reset");
      if (isAuthNetworkError(error.message)) setBackendDown(true);
      toast({ title: formatted.title, description: formatted.description, variant: "destructive" });
    } else {
      toast({ title: "Email sent", description: "Check your inbox for a password reset link." });
      setView("login");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center px-6 max-w-lg mx-auto relative overflow-hidden">
      {backendDown && view !== "splash" && (
        <div className="absolute left-4 right-4 top-[max(0.75rem,env(safe-area-inset-top))] z-20 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-left">
          <p className="text-xs font-bold text-destructive">Can't reach YAJ servers</p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            Backend host is unreachable. In Lovable open <span className="font-semibold text-foreground">Cloud</span> and
            confirm your project is active (not paused) and connected, then refresh.
          </p>
        </div>
      )}

      {/* SPLASH */}
      {view === "splash" && (
        <div className="flex flex-col items-center justify-center">
          <img
            src={yajLogo}
            alt="YAJ"
            className="w-40 h-40 object-contain"
          />
          <div className="w-40 h-1 rounded-full gradient-primary mt-6" />
        </div>
      )}

      {/* WELCOME */}
      {view === "welcome" && (
        <div className="w-full flex flex-col items-center">
          <img
            src={yajLogo}
            alt="YAJ"
            className="w-24 h-24 object-contain mb-6"
          />
          <h1 className="text-3xl font-display font-bold text-foreground mb-2">
            Welcome to YAJ
          </h1>
          <p className="text-sm text-muted-foreground text-center mb-10">
            Your space. Your people. Your vibe.
          </p>
          <button
            onClick={() => setView("login")}
            className="w-full py-3.5 rounded-xl gradient-primary text-primary-foreground text-sm font-display font-bold glow-primary mb-3"
          >
            Log In
          </button>
          <button
            onClick={() => setView("signup")}
            className="w-full py-3.5 rounded-xl bg-card border border-border text-foreground text-sm font-display font-bold"
          >
            Create Account
          </button>
        </div>
      )}

      {/* LOGIN */}
      {view === "login" && (
        <div className="w-full flex flex-col">
            <button onClick={() => setView("welcome")} className="mb-6 text-muted-foreground self-start">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-2xl font-display font-bold text-foreground mb-1">Welcome back</h2>
            <p className="text-sm text-muted-foreground mb-8">Sign in to your account</p>

            <div className="flex flex-col gap-4">
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type="email"
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10 bg-card border-border"
                />
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type={showPassword ? "text" : "password"}
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 pr-10 bg-card border-border"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              onClick={() => setView("forgot")}
              className="text-xs text-primary mt-3 self-end"
            >
              Forgot password?
            </button>

            <button
              onClick={handleLogin}
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-xl gradient-primary text-primary-foreground text-sm font-display font-bold glow-primary mt-6 disabled:opacity-50"
            >
              {isSubmitting ? "Signing in..." : "Sign In"}
            </button>

            <p className="text-xs text-muted-foreground text-center mt-6">
              Don't have an account?{" "}
              <button onClick={() => setView("signup")} className="text-primary font-semibold">
                Sign up
              </button>
            </p>
          </div>
      )}

      {/* SIGNUP */}
      {view === "signup" && (
        <div className="w-full flex flex-col">
            <button onClick={() => setView("welcome")} className="mb-6 text-muted-foreground self-start">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-2xl font-display font-bold text-foreground mb-1">Create account</h2>
            <p className="text-sm text-muted-foreground mb-8">Join the YAJ community</p>

            <div className="flex flex-col gap-4">
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="pl-10 bg-card border-border"
                />
              </div>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type="email"
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10 bg-card border-border"
                />
              </div>
              {/* iOS Safari gives native date inputs an intrinsic width that can
                  overflow their container. Render a normal-sized field and let
                  the transparent native control handle opening the picker. */}
              <div className="relative h-10 w-full min-w-0 max-w-full overflow-hidden rounded-md border border-border bg-card">
                <Calendar aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 left-10 right-3 flex items-center truncate text-sm ${dob ? "text-foreground" : "text-muted-foreground"}`}>
                  {dob
                    ? new Date(`${dob}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                    : "Date of birth"}
                </span>
                <input
                  id="yaj-signup-dob"
                  type="date"
                  aria-label="Date of birth"
                  value={dob}
                  max={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setDob(e.target.value)}
                  className="absolute inset-0 h-full w-full min-w-0 max-w-full cursor-pointer opacity-0"
                />
              </div>
              <label className="text-xs text-muted-foreground" htmlFor="yaj-signup-country">Country or territory of residence</label>
              <select id="yaj-signup-country" value={country} onChange={(e) => { setCountry(e.target.value); setLanguage(defaultLanguage(e.target.value)); }} required className="w-full rounded-md border border-border bg-card px-3 py-3 text-sm text-foreground">
                <option value="">Select your country</option>
                {SUPPORTED_SIGNUP_COUNTRIES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select>
              <label className="text-xs text-muted-foreground" htmlFor="yaj-signup-language">Preferred language</label>
              <select id="yaj-signup-language" value={language} onChange={e => setLanguage(e.target.value)} className="w-full rounded-md border border-border bg-card px-3 py-3 text-sm text-foreground">
                {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.native} ({l.label})</option>)}
              </select>
              <p className="text-[10px] text-muted-foreground -mt-2">
                Minimum signup age depends on where you live. Teens receive YAJ Youth protections and parental time controls.
              </p>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type={showPassword ? "text" : "password"}
                  placeholder="Password (min 6 characters)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 pr-10 bg-card border-border"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              onClick={handleSignup}
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-xl gradient-primary text-primary-foreground text-sm font-display font-bold glow-primary mt-6 disabled:opacity-50"
            >
              {isSubmitting ? "Creating account..." : "Create Account"}
            </button>

            <p className="text-xs text-muted-foreground text-center mt-6">
              Already have an account?{" "}
              <button onClick={() => setView("login")} className="text-primary font-semibold">
                Sign in
              </button>
            </p>
          </div>
      )}

      {/* FORGOT PASSWORD */}
      {view === "forgot" && (
        <div className="w-full flex flex-col">
            <button onClick={() => setView("login")} className="mb-6 text-muted-foreground self-start">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-2xl font-display font-bold text-foreground mb-1">Reset password</h2>
            <p className="text-sm text-muted-foreground mb-8">
              Enter your email and we'll send you a reset link
            </p>

            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                type="email"
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 bg-card border-border"
              />
            </div>

            <button
              onClick={handleForgotPassword}
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-xl gradient-primary text-primary-foreground text-sm font-display font-bold glow-primary mt-6 disabled:opacity-50"
            >
              {isSubmitting ? "Sending..." : "Send Reset Link"}
            </button>
          </div>
      )}
    </div>
  );
};

export default AuthPage;
