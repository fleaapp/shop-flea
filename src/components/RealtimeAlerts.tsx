import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminNotificationPath, playAdminChime } from '@/lib/adminNotifications';
import { Capacitor } from '@capacitor/core';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { getNotificationEmoji } from '@/hooks/useNotifications';


const ALERT_TITLES: Record<string, string> = {
  item_sold: '🎉 Item Sold!',
  order_shipped: '✈️ Order Shipped',
  order_delivered: '🏠 Order Delivered',
  sale_delivered: '🏠 Sale Delivered',
  new_review: '⭐ New Review',
  new_comment: '💬 New Comment',
  comment_reply: '↩️ Reply',
  mention: '📣 Mentioned',
  shipping_reminder_3d: '🚨 Shipping Reminder',
  shipping_reminder_6d: '🚨 Urgent: Ship Now',
  order_message_seller: '💬 New Message',
  order_message_buyer: '📩 New Message',
  support_message: '🛎️ Support',
  refund_request: '🔄 Refund Requested',
  refund_rejected: '❌ Refund Rejected',
  refund_initiated: '✅ Refund Initiated',
  cart_item_sold: '🛒 Cart Item Sold',
  wishlist_item_sold: '😢 Wishlist Item Sold',
  cart_wishlist_item_sold: '💔 Item Sold',
  offer_received: '💰 New Offer',
  offer_countered: '🔁 Counter-Offer',
  offer_accepted: '🎉 Offer Accepted',
  offer_auto_accepted: '🎉 Offer Auto-Accepted',
  offer_declined: '😔 Offer Declined',
  offer_discount: '🏷️ Special Offer',
  offer_expiring: '⏳ Offer Expiring',
};


const RealtimeAlerts = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const subscribedRef = useRef(false);
  const toastedIdsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!user?.id || subscribedRef.current) return;

    subscribedRef.current = true;

    const channel = supabase
      .channel(`notifications-${user.id}-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const notification = payload.new as {
            id: string;
            type: string;
            title: string;
            message: string | null;
            related_user_id?: string | null;
          };

          // Dedupe: some flows insert a notification twice (edge fn + trigger)
          // or realtime resends the same INSERT. Ignore any id we've already
          // toasted in the last 10s.
          const now = Date.now();
          const seenAt = toastedIdsRef.current.get(notification.id);
          if (seenAt && now - seenAt < 10_000) return;
          toastedIdsRef.current.set(notification.id, now);
          // Bound map size
          if (toastedIdsRef.current.size > 200) {
            for (const [k, t] of toastedIdsRef.current) {
              if (now - t > 60_000) toastedIdsRef.current.delete(k);
            }
          }

          // On native iOS the OS shows an APNs banner for the same event —
          // suppress the in-app toast to prevent double alerts.
          const isNativeIOS =
            Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';

          const adminPath = adminNotificationPath(notification.type, notification.related_user_id);
          if (adminPath && !isNativeIOS) playAdminChime();
          if (!isNativeIOS || adminPath) {
            const emoji = getNotificationEmoji(notification.type);
            const title = ALERT_TITLES[notification.type] || `${emoji} ${notification.title}`;
            const description = notification.message?.slice(0, 80) || undefined;

            toast(title, {
              description,
              duration: 3500,
              ...(adminPath ? { action: { label: 'View', onClick: () => navigate(adminPath) } } : {}),
            });
          }

          // Refresh notifications query
          queryClient.invalidateQueries({ queryKey: ['notifications'] });
          if (notification.type.startsWith('admin_')) queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
        },

      )
      .subscribe();

    return () => {
      subscribedRef.current = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id, queryClient, navigate]);

  return null;
};

export default RealtimeAlerts;
