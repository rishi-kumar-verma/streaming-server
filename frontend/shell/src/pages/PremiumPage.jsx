import React, { useState } from "react";
import { gql, useQuery, useMutation } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * PremiumPage — subscription plans, checkout flow, and current status.
 * Shows available plans with pricing, features comparison, and a
 * checkout button. Premium users see their current plan + manage options.
 */

const PLANS_QUERY = gql`
  query Plans {
    plans {
      id name slug description badge priceInCents currency
      interval intervalCount trialDays highlighted
      features {
        noAds exclusiveContent earlyAccess offlineDownload
        higherQuality familySharing maxFamilyMembers prioritySupport
      }
    }
  }
`;

const MY_SUB_QUERY = gql`
  query MySub {
    myPremiumSubscription {
      isPremium
      subscription { id status startDate endDate trialEnd autoRenew cancelledAt }
      plan { id name badge interval priceInCents currency }
      features { noAds exclusiveContent earlyAccess offlineDownload higherQuality }
    }
  }
`;

const SUBSCRIBE = gql`
  mutation Subscribe($planId: ID!) {
    subscribeToPlan(planId: $planId) {
      isPremium
      subscription { id status startDate endDate }
      plan { id name }
    }
  }
`;

const CANCEL = gql`
  mutation Cancel($reason: String) {
    cancelSubscription(reason: $reason) { id status cancelledAt }
  }
`;

const CHECKOUT = gql`
  mutation Checkout($planId: ID!, $planName: String, $amount: Int!, $currency: String) {
    createCheckout(planId: $planId, planName: $planName, amount: $amount, currency: $currency) {
      sessionId url transactionId status mode
    }
  }
`;

function formatPrice(cents, currency = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
  }).format(cents / 100);
}

export default function PremiumPage() {
  const { user } = useAuth();
  const { data: plansData, loading: plansLoading } = useQuery(PLANS_QUERY);
  const { data: subData, loading: subLoading, refetch } = useQuery(MY_SUB_QUERY, { skip: !user });
  const [subscribeMut] = useMutation(SUBSCRIBE);
  const [checkoutMut] = useMutation(CHECKOUT);
  const [cancelMut] = useMutation(CANCEL);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);

  const plans = plansData?.plans || [];
  const mySub = subData?.myPremiumSubscription;
  const isPremium = mySub?.isPremium;

  async function handleSubscribe(plan) {
    if (!user) return;
    setBusy(true);
    try {
      // Attempt checkout (will simulate in dev mode)
      const { data } = await checkoutMut({
        variables: { planId: plan.id, planName: plan.name, amount: plan.priceInCents, currency: plan.currency },
      });
      if (data.createCheckout.url) {
        // Redirect to Stripe
        window.location.href = data.createCheckout.url;
        return;
      }
      // Dev mode — direct subscription
      await subscribeMut({ variables: { planId: plan.id } });
      setSuccess(true);
      refetch();
    } catch (e) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!confirm("Are you sure you want to cancel your subscription?")) return;
    setBusy(true);
    try {
      await cancelMut({ variables: { reason: "User requested" } });
      refetch();
    } catch (e) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (plansLoading || subLoading) return <div className="empty">Loading…</div>;

  return (
    <div className="premium-page">
      {/* Hero */}
      <div className="premium-hero">
        <h1>
          <span className="premium-badge-lg">⭐</span> Streamly Premium
        </h1>
        <p className="premium-hero-sub">
          Ad-free streaming, exclusive content, early access, and more.
        </p>
      </div>

      {/* Current subscription status */}
      {isPremium && mySub.plan && (
        <div className="premium-status-card">
          <div className="premium-status-badge">✓ Premium Active</div>
          <h3>{mySub.plan.badge} {mySub.plan.name}</h3>
          <p>Status: <strong>{mySub.subscription.status}</strong></p>
          <p>Renews: {new Date(mySub.subscription.endDate).toLocaleDateString()}</p>
          {mySub.subscription.status !== "cancelled" && (
            <button className="btn btn-danger" onClick={handleCancel} disabled={busy}>
              Cancel subscription
            </button>
          )}
        </div>
      )}

      {success && (
        <div className="premium-success">
          🎉 Welcome to Premium! You now have access to all premium features.
        </div>
      )}

      {/* Plans grid */}
      {!isPremium && (
        <div className="plans-grid">
          {plans.map((plan) => (
            <div key={plan.id} className={`plan-card ${plan.highlighted ? "is-highlighted" : ""}`}>
              {plan.highlighted && <div className="plan-recommended">Recommended</div>}
              <div className="plan-badge">{plan.badge}</div>
              <h3>{plan.name}</h3>
              <div className="plan-price">
                <span className="plan-amount">{formatPrice(plan.priceInCents, plan.currency)}</span>
                <span className="plan-interval">/{plan.interval}</span>
              </div>
              {plan.trialDays > 0 && (
                <div className="plan-trial">{plan.trialDays}-day free trial</div>
              )}
              <p className="plan-desc">{plan.description}</p>
              <ul className="plan-features">
                {plan.features.noAds && <li>✓ No ads</li>}
                {plan.features.exclusiveContent && <li>✓ Exclusive content</li>}
                {plan.features.earlyAccess && <li>✓ Early access videos</li>}
                {plan.features.offlineDownload && <li>✓ Offline download</li>}
                {plan.features.higherQuality && <li>✓ 4K + HDR quality</li>}
                {plan.features.familySharing && <li>✓ Family sharing ({plan.features.maxFamilyMembers} members)</li>}
                {plan.features.prioritySupport && <li>✓ Priority support</li>}
              </ul>
              <button
                className="btn btn-primary plan-cta"
                onClick={() => handleSubscribe(plan)}
                disabled={busy || !user}
              >
                {user ? (plan.trialDays > 0 ? "Start free trial" : "Subscribe") : "Sign in first"}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Feature comparison */}
      {!isPremium && (
        <div className="premium-comparison">
          <h2>Free vs Premium</h2>
          <table className="comparison-table">
            <thead>
              <tr>
                <th>Feature</th>
                <th>Free</th>
                <th>Premium ⭐</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Ads</td><td>Yes</td><td className="is-premium">No ads</td></tr>
              <tr><td>Video quality</td><td>Up to 1080p</td><td className="is-premium">4K + HDR</td></tr>
              <tr><td>Exclusive content</td><td>—</td><td className="is-premium">✓</td></tr>
              <tr><td>Early access</td><td>—</td><td className="is-premium">✓</td></tr>
              <tr><td>Offline download</td><td>—</td><td className="is-premium">✓</td></tr>
              <tr><td>Priority support</td><td>—</td><td className="is-premium">✓</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
