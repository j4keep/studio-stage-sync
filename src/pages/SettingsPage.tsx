import { LANGUAGES } from "@/lib/locale-preferences";
import { useI18n } from "@/i18n/I18nProvider";
import { useState, useEffect, useRef } from "react";
import { ArrowLeft, Moon, Sun, Bell, Lock, Trash2, LogOut, Info, ChevronRight, ChevronDown, Palette, Crown, XCircle, Coffee, Ban, UserRound, Shield, Sparkles, HelpCircle, Headphones, Briefcase, ShoppingBag, Wrench } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Switch } from "@/components/ui/switch";
import ThemePickerSheet from "@/components/ThemePickerSheet";
import CharacterSkinPickerSheet from "@/components/CharacterSkinPickerSheet";
import ProGateModal from "@/components/ProGateModal";
import { useProGate } from "@/hooks/use-pro-gate";
import { useAuth } from "@/contexts/AuthContext";
import MarketplaceLocationCard from "@/components/marketplace/MarketplaceLocationCard";
import MarketplaceSafetyTips from "@/components/marketplace/MarketplaceSafetyTips";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { useSafetyBalance } from "@/hooks/useSafetyBalance";
import { isDetoxActive } from "@/lib/safety-balance";
import {
  HAPPENING_BALLOON_CATEGORIES,
  getHappeningBalloonCategories,
  happeningBalloonsEnabled,
  setHappeningBalloonCategories,
  setHappeningBalloonsEnabled,
} from "@/components/feed/HappeningBalloon";
import type { HappeningKind } from "@/lib/happening-items";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

const SettingsPage = () => {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [languageSaving, setLanguageSaving] = useState(false);
  const { language, setLanguage, autoTranslate, setAutoTranslate } = useI18n();
  const saveLanguage = async (value: string) => {
    if (!user || languageSaving) return;
    setLanguageSaving(true);
    try {
      await setLanguage(value);
      toast({ title: "Language preference saved" });
    } catch { toast({ title: "Could not save language", variant: "destructive" }); }
    finally { setLanguageSaving(false); }
  };
  const { policy, updatePolicy } = useSafetyBalance();
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [showSkinPicker, setShowSkinPicker] = useState(false);
  const { isPro, showProModal, gatedFeature, requirePro, closeProModal, deactivatePro } = useProGate();
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const deleteLock = useRef(false);
  const [notificationsEnabled,setNotificationsEnabled] = useState(()=>localStorage.getItem("wheuat_notifications")!=="false");
  const [privacySaving,setPrivacySaving]=useState(false);
  const privacyLock=useRef(false);
  const deleteConfirmed = deleteConfirmText.trim().toUpperCase() === "DELETE";
  const [happeningBalloons, setHappeningBalloons] = useState(happeningBalloonsEnabled);
  const [happeningCategories, setHappeningCategories] = useState<HappeningKind[]>(getHappeningBalloonCategories);
  const [happeningCategoriesOpen, setHappeningCategoriesOpen] = useState(false);

  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("wheuat_theme") !== "light");
  const [privateProfile, setPrivateProfile] = useState(() => {
    if (typeof window === "undefined") return false;
    const youthPrivate = localStorage.getItem("wheuat_private") === "true";
    return youthPrivate;
  });

  const detoxOn = policy ? isDetoxActive(policy) : localStorage.getItem("wheuat_take_a_break") === "true";
  const youthLockedPrivate = Boolean(policy?.youth_mode);

  useEffect(() => {
    if (policy?.profile_privacy === "private") setPrivateProfile(true);
    else if (policy && !policy.youth_mode) setPrivateProfile(false);
  }, [policy?.profile_privacy, policy?.youth_mode]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) { root.classList.remove("light"); root.classList.add("dark"); localStorage.setItem("wheuat_theme", "dark"); }
    else { root.classList.remove("dark"); root.classList.add("light"); localStorage.setItem("wheuat_theme", "light"); }
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem("wheuat_private", String(privateProfile || youthLockedPrivate));
  }, [privateProfile, youthLockedPrivate]);

  const onPrivateToggle = async (v: boolean) => {
    if(!user || privacyLock.current || !policy)return;
    if (youthLockedPrivate && !v) {
      toast({ title: "Youth accounts stay private", description: "A connected parent can review profile visibility later." });
      return;
    }
    privacyLock.current=true;setPrivacySaving(true);
    try {
      const saved=await updatePolicy({profile_privacy:v?"private":"public"});
      if(!saved || saved.profile_privacy!==(v?"private":"public")) throw new Error("Preference was not confirmed.");
      setPrivateProfile(v);
    } catch(e:any){toast({title:"Could not save privacy preference",description:e.message,variant:"destructive"});}
    finally{privacyLock.current=false;setPrivacySaving(false);}
  };

  const onDetoxToggle = (v: boolean) => {
    if (v) {
      const until = new Date();
      until.setDate(until.getDate() + 1);
      until.setHours(6, 0, 0, 0);
      void updatePolicy({ detox_until: until.toISOString() });
    } else {
      void updatePolicy({ detox_until: null });
    }
  };

  return (
    <div className="px-4 pt-6 pb-24">
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => navigate(-1)} className="w-8 h-8 rounded-full bg-card border border-border flex items-center justify-center text-muted-foreground">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <h1 className="text-xl font-display font-bold text-foreground">Settings</h1>
      </div>

      {/* PRO Upgrade Banner */}
      {!isPro && (
        <button onClick={() => requirePro("PRO Subscription")} className="w-full mb-5 p-3.5 rounded-xl gradient-primary flex items-center gap-3 glow-primary">
          <Crown className="w-5 h-5 text-primary-foreground" />
          <div className="flex-1 text-left">
            <p className="text-sm font-bold text-primary-foreground">Upgrade to PRO</p>
            <p className="text-[10px] text-primary-foreground/80">Unlock all features · $10/mo</p>
          </div>
          <ChevronRight className="w-4 h-4 text-primary-foreground" />
        </button>
      )}

      {user && <Section title="Language & Region">
        <div className="rounded-xl border border-border bg-card p-3">
          <label htmlFor="yaj-app-language" className="block text-sm font-semibold">Preferred language</label>
          <select id="yaj-app-language" translate="no" value={language} disabled={languageSaving} onChange={e => void saveLanguage(e.target.value)} className="mt-2 w-full rounded-lg border border-border bg-background p-3 text-sm">
            {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.native} ({l.label})</option>)}
          </select>
          <p className="mt-2 text-xs text-muted-foreground">Saved to your account, so it follows you on every device. The app switches right away.</p>
          <label className="mt-4 flex items-center justify-between gap-4 text-sm font-semibold">
            <span>Translate posts and listings into my language</span>
            <input type="checkbox" className="h-5 w-5 accent-primary" checked={autoTranslate} onChange={(e) => setAutoTranslate(e.target.checked)} />
          </label>
          <p className="mt-1 text-xs text-muted-foreground">Shows a "Translated by YAJ" note with a way to see the original.</p>
        </div>
      </Section>}
      {/* Appearance */}
      <Section title="Appearance">
        <SettingRow icon={darkMode ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />} label="Dark Mode" description="Switch between dark and light theme">
          <Switch checked={darkMode} onCheckedChange={setDarkMode} />
        </SettingRow>
        <ActionRow icon={<Palette className="w-4 h-4" />} label="Theme & Colors" onClick={() => setShowThemePicker(!showThemePicker)} />
        {showThemePicker && (
          <div className="mt-1.5 p-4 rounded-xl bg-card border border-border">
            <ThemePickerSheet onComplete={() => setShowThemePicker(false)} />
          </div>
        )}
        <ActionRow icon={<UserRound className="w-4 h-4" />} label="Character Skin Tone" onClick={() => setShowSkinPicker(!showSkinPicker)} />
        {showSkinPicker && (
          <div className="mt-1.5 p-4 rounded-xl bg-card border border-border">
            <CharacterSkinPickerSheet />
          </div>
        )}
      </Section>

      <Section title="Family & Youth Safety">
        <ActionRow
          icon={<Shield className="w-4 h-4" />}
          label="Parent & Guardian Controls"
          onClick={() => navigate("/safety/parent")}
        />
        <ActionRow
          icon={<Coffee className="w-4 h-4" />}
          label="Youth Screen Time & Daily Limits"
          onClick={() => navigate("/settings/balance")}
        />
        <p className="px-3 pb-2 text-[11px] text-muted-foreground">
          Teens start with a two-hour daily social limit. Linked parents can shorten it or approve more time.
        </p>
      </Section>

      <Section title="YAJ AI & Support">
        <ActionRow
          icon={<Sparkles className="w-4 h-4" />}
          label="YAJ AI Settings"
          onClick={() => navigate("/ask-yaj/settings")}
        />
        <ActionRow
          icon={<HelpCircle className="w-4 h-4" />}
          label="Help Center"
          onClick={() => navigate("/help")}
        />
        <ActionRow
          icon={<Headphones className="w-4 h-4" />}
          label="Contact Support"
          onClick={() => navigate("/helpdesk")}
        />
      </Section>

      <Section title="Business & Professional Tools">
        <ActionRow
          icon={<Briefcase className="w-4 h-4" />}
          label="Professional Dashboard"
          onClick={() => navigate("/pro")}
        />
        <ActionRow
          icon={<ShoppingBag className="w-4 h-4" />}
          label="Marketplace Seller Dashboard"
          onClick={() => navigate("/marketplace/store-dashboard")}
        />
        <ActionRow
          icon={<Wrench className="w-4 h-4" />}
          label="Local Help Business"
          onClick={() => navigate("/local-help/business")}
        />
      </Section>

      {/* Shared local discovery area */}
      {user && (
        <Section title="Local Discovery">
          <div className="px-1 pb-1">
            <MarketplaceLocationCard userId={user.id} title="YAJ Local Area" compact />
            <p className="mt-2 px-1 text-[10.5px] leading-relaxed text-muted-foreground">
              Set this once. Nearby-only mode applies to Marketplace, Deals, Opportunities, Events, Find Local Help and Gigs.
              Switch it off to browse any area. Change your saved area here in Settings anytime.
            </p>
          </div>
        </Section>
      )}

      <Section title="Feed Preferences">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center gap-3 p-3.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">Happening balloons</p>
              <p className="text-[10px] text-muted-foreground">Show useful activity while viewing Feed posts</p>
            </div>
            <Switch
              checked={happeningBalloons}
              onCheckedChange={(enabled) => {
                setHappeningBalloons(enabled);
                setHappeningBalloonsEnabled(enabled);
                if (!enabled) setHappeningCategoriesOpen(false);
              }}
            />
          </div>
          {happeningBalloons && (
            <>
              <button
                type="button"
                onClick={() => setHappeningCategoriesOpen((open) => !open)}
                className="flex w-full items-center justify-between border-t border-border px-3.5 py-3 text-left"
              >
                <div>
                  <p className="text-[12px] font-semibold text-foreground">Happening categories</p>
                  <p className="text-[10px] text-muted-foreground">
                    {happeningCategories.length === HAPPENING_BALLOON_CATEGORIES.length
                      ? "All categories"
                      : happeningCategories.length === 0
                        ? "None selected"
                        : `${happeningCategories.length} selected`}
                  </p>
                </div>
                <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${happeningCategoriesOpen ? "rotate-180" : ""}`} />
              </button>
              {happeningCategoriesOpen && (
                <div className="grid gap-2 border-t border-border p-3">
                  {HAPPENING_BALLOON_CATEGORIES.map(({ kind, label }) => {
                    const checked = happeningCategories.includes(kind);
                    return (
                      <div key={kind} className="flex items-center justify-between rounded-lg bg-muted/45 px-3 py-2">
                        <span className="text-[12px] font-medium text-foreground">{label}</span>
                        <Switch
                          checked={checked}
                          onCheckedChange={(enabled) => {
                            const next = enabled
                              ? Array.from(new Set([...happeningCategories, kind]))
                              : happeningCategories.filter((value) => value !== kind);
                            setHappeningCategories(next);
                            setHappeningBalloonCategories(next);
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </Section>

      <Section title="Notifications">
        <SettingRow icon={<Bell className="w-4 h-4" />} label="In-app notifications" description="Show the notification bell and alerts in YAJ on this device.">
          <Switch checked={notificationsEnabled} onCheckedChange={enabled=>{setNotificationsEnabled(enabled);localStorage.setItem("wheuat_notifications",String(enabled));window.dispatchEvent(new Event("yaj-notifications-changed"));}} />
        </SettingRow>
      </Section>

      {/* Privacy & Visibility */}
      <Section title="Privacy & Visibility">
        <SettingRow
          icon={<Lock className="w-4 h-4" />}
          label="Private Profile"
          description={youthLockedPrivate ? "Required for YAJ Youth accounts" : "Only followers can see your content"}
        >
          <Switch checked={privateProfile || youthLockedPrivate} disabled={privacySaving || !policy || youthLockedPrivate} onCheckedChange={onPrivateToggle} />
        </SettingRow>
        <ActionRow icon={<Ban className="w-4 h-4" />} label="Blocking" onClick={() => navigate("/settings/blocking")} />
        <div className="px-1 pb-2 pt-1">
          <MarketplaceSafetyTips variant="panel" />
        </div>
      </Section>

      {/* Safety & Balance */}
      <Section title="Safety & Balance">
        <ActionRow
          icon={<Shield className="w-4 h-4" />}
          label="YAJ Safety Center"
          onClick={() => navigate("/safety")}
        />
        <ActionRow
          icon={<Coffee className="w-4 h-4" />}
          label={policy?.youth_mode ? "Youth Balance" : "Digital Balance"}
          onClick={() => navigate("/safety/balance")}
        />
        <SettingRow
          icon={<Coffee className="w-4 h-4" />}
          label="Social Detox"
          description="Pause Feed and social discovery. Marketplace, Jobs and Profile stay available."
        >
          <Switch checked={detoxOn} onCheckedChange={onDetoxToggle} />
        </SettingRow>
      </Section>

      <Section title="Advanced Tools">
        <ProActionRow isPro={isPro} icon={<Crown className="w-4 h-4" />} label="Analytics" onClick={() => isPro ? navigate("/analytics") : requirePro("Analytics")} />
        <ProActionRow isPro={isPro} icon={<Crown className="w-4 h-4" />} label="Earnings Dashboard" onClick={() => isPro ? navigate("/earnings") : requirePro("Earnings")} />
      </Section>

      {/* Account */}
      <Section title="Account">
        {isPro && (
          <ActionRow icon={<XCircle className="w-4 h-4" />} label="Cancel Subscription" onClick={() => setShowCancelDialog(true)} destructive />
        )}
        <ActionRow icon={<LogOut className="w-4 h-4" />} label="Log Out" onClick={async () => { await signOut(); navigate("/auth"); }} destructive />
        <ActionRow icon={<Trash2 className="w-4 h-4" />} label="Delete Account" onClick={() => setShowDeleteDialog(true)} destructive />
      </Section>

      {/* About */}
      <Section title="About">
        <ActionRow icon={<Info className="w-4 h-4" />} label="Terms & Conditions" onClick={() => navigate("/terms")} />
        <ActionRow icon={<Info className="w-4 h-4" />} label="Help Center" onClick={() => navigate("/help")} />
        <ActionRow icon={<Headphones className="w-4 h-4" />} label="Help Desk" onClick={() => navigate("/helpdesk")} />
      </Section>

      <p className="text-center text-[10px] text-muted-foreground mt-6">YAJ v1.0.0</p>

      <ProGateModal open={showProModal} onClose={closeProModal} featureName={gatedFeature} />

      {/* Cancel Subscription Dialog */}
      <Dialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
        <DialogContent className="max-w-sm rounded-xl">
          <DialogHeader>
            <DialogTitle>Cancel PRO Subscription?</DialogTitle>
            <DialogDescription>You'll lose access to paid PRO tools such as advanced analytics and earnings features at the end of your current access period.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2">
            <button onClick={() => setShowCancelDialog(false)} className="flex-1 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm font-semibold">Keep PRO</button>
            <button onClick={() => { deactivatePro(); setShowCancelDialog(false); toast({ title: "Subscription cancelled" }); }} className="flex-1 py-2.5 rounded-xl bg-destructive text-destructive-foreground text-sm font-semibold">Cancel</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Account Dialog */}
      <Dialog open={showDeleteDialog} onOpenChange={open=>{if(!deleteLock.current){setShowDeleteDialog(open);if(!open)setDeleteConfirmText("");}}}>
        <DialogContent className="max-w-sm rounded-xl">
          <DialogHeader>
            <DialogTitle>Delete Account?</DialogTitle>
            <DialogDescription>This permanently deletes your YAJ account and account data. This cannot be undone. Type "DELETE" to confirm.</DialogDescription>
          </DialogHeader>
          <input
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder='Type "DELETE" to confirm'
            className="w-full px-3 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm"
          />
          <DialogFooter className="flex gap-2">
            <button disabled={deletingAccount} onClick={() => { if(deleteLock.current)return;setShowDeleteDialog(false); setDeleteConfirmText(""); }} className="flex-1 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm font-semibold">Cancel</button>
            <button
              disabled={!deleteConfirmed || deletingAccount}
              onClick={async () => {
                if (deletingAccount || deleteLock.current || !deleteConfirmed) return;
                deleteLock.current=true;
                setDeletingAccount(true);
                try {
                  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
                  if (sessionError) throw sessionError;
                  const token = sessionData.session?.access_token;
                  if (!token) throw new Error("Your session expired. Please log in again and retry.");

                  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
                  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
                  const response = await fetch(`${supabaseUrl}/functions/v1/delete-account`, {
                    method: "POST",
                    headers: {
                      Authorization: `Bearer ${token}`,
                      apikey: anonKey,
                      "Content-Type": "application/json",
                    },
                    body: "{}",
                  });

                  const result = await response.json().catch(() => null);
                  if (!response.ok || !result?.ok) {
                    throw new Error(result?.error || `Account deletion failed (${response.status})`);
                  }

                  toast({ title: "Account deleted", description: "Your YAJ account has been permanently deleted." });
                  setShowDeleteDialog(false);
                  setDeleteConfirmText("");
                  await signOut();
                  navigate("/auth", { replace: true });
                } catch (e: any) {
                  toast({
                    title: "Could not delete account",
                    description: e?.message || "Please try again or contact the Help Desk.",
                    variant: "destructive",
                  });
                } finally {
                  deleteLock.current=false;
                  setDeletingAccount(false);
                }
              }}
              className="flex-1 py-2.5 rounded-xl bg-destructive text-destructive-foreground text-sm font-semibold disabled:opacity-40"
            >{deletingAccount ? "Deleting…" : "Delete"}</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mb-4">
    <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.13em] text-muted-foreground">{title}</p>
    <div className="flex flex-col gap-1.5">{children}</div>
  </div>
);

const SettingRow = ({ icon, label, description, children }: { icon: React.ReactNode; label: string; description: string; children: React.ReactNode }) => (
  <div className="flex items-center gap-3 p-3.5 rounded-xl bg-card border border-border">
    <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">{icon}</div>
    <div className="flex-1">
      <p className="text-sm font-medium text-foreground">{label}</p>
      <p className="text-[10px] text-muted-foreground">{description}</p>
    </div>
    {children}
  </div>
);

const ActionRow = ({ icon, label, onClick, destructive }: { icon: React.ReactNode; label: string; onClick?: () => void; destructive?: boolean }) => (
  <button onClick={onClick} className="flex items-center gap-3 p-3.5 rounded-xl bg-card border border-border hover:border-primary/30 transition-all">
    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${destructive ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}>{icon}</div>
    <span className={`flex-1 text-sm font-medium text-left ${destructive ? "text-destructive" : "text-foreground"}`}>{label}</span>
    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
  </button>
);

const ProActionRow = ({ isPro, icon, label, onClick }: { isPro: boolean; icon: React.ReactNode; label: string; onClick: () => void }) => (
  <button onClick={onClick} className="flex items-center gap-3 p-3.5 rounded-xl bg-card border border-border hover:border-primary/30 transition-all">
    <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">{icon}</div>
    <span className="flex-1 text-sm font-medium text-left text-foreground">{label}</span>
    {!isPro && <span className="text-[9px] bg-primary/10 text-primary px-2 py-0.5 rounded-full font-bold">PRO</span>}
    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
  </button>
);

export default SettingsPage;
