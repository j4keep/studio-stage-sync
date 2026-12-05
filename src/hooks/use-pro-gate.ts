import { useState, useCallback } from "react";
import { useMembership } from "./use-membership";

/**
 * When false, all Pro checks pass and subscription UI stays off. Flip to true when billing gates return.
 */
export const PRO_GATES_ENABLED = false;

export const useProGate = () => {
  const [showProModal, setShowProModal] = useState(false);
  const [gatedFeature, setGatedFeature] = useState<string | undefined>();
  const membership = useMembership();
  const isPro = PRO_GATES_ENABLED ? membership.verified && membership.tier === "pro" : true;

  const requirePro = useCallback(
    (featureName: string, onAllowed?: () => void) => {
      if (isPro) {
        onAllowed?.();
        return true;
      }
      setGatedFeature(featureName);
      setShowProModal(true);
      return false;
    },
    [isPro],
  );

  const closeProModal = useCallback(() => {
    setShowProModal(false);
    setGatedFeature(undefined);
  }, []);

  const activatePro = useCallback(() => {
    // Payment verification must happen on the server; this only refreshes status.
    void membership.refresh();
    setShowProModal(false);
    setGatedFeature(undefined);
  }, [membership.refresh]);

  const deactivatePro = useCallback(() => {
    // Cancellation must be confirmed by the billing provider.
    void membership.refresh();
  }, [membership.refresh]);

  return {
    isPro,
    showProModal: PRO_GATES_ENABLED ? showProModal : false,
    gatedFeature: PRO_GATES_ENABLED ? gatedFeature : undefined,
    requirePro,
    closeProModal,
    activatePro,
    deactivatePro,
  };
};
