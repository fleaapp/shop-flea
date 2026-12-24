import { useMemo, useCallback } from 'react';
import { userMessage } from '@/lib/userMessage';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';

import { preloadImages } from '@/utils/preloadAssets';

export type NotificationType = 
  | 'price_drop_cart'
  | 'price_drop_wishlist'
  | 'cart_item_sold'
  | 'wishlist_item_sold'
  | 'cart_wishlist_item_sold'
  | 'listing_sold'
  | 'new_review'
  | 'item_sold'
  | 'order_shipped'
  | 'sale_delivered'
  | 'order_delivered'
  | 'new_comment'
  | 'comment_reply'
  | 'mention'
  | 'shipping_reminder_3d'
  | 'shipping_reminder_6d'
  | 'order_message_seller'
  | 'order_message_buyer'
  | 'support_message'
  | 'refund_request'
  | 'refund_rejected'
  | 'refund_initiated'
  | 'offer_received'
  | 'offer_countered'
  | 'offer_accepted'
  | 'offer_auto_accepted'
  | 'offer_declined'
  | 'offer_withdrawn'
  | 'offer_superseded'
  | 'offer_discount'
  | 'offer_cancelled'
  | 'offer_expiring'
  | 'saved_search_match'
  | 'seller_inactivity_reminder'
  | 'payment_action_required';


export interface Notification {
  id: string;
  type: string;
  title: string;
  message: string | null;
  is_read: boolean;
  created_at: string;
  related_listing_id: string | null;
  related_user_id: string | null;
  related_order_id: string | null;
  related_thread_id: string | null;
  listing?: {
    id: string;
    title: string;
    images: string[];
  } | null;
  related_user?: {
    username: string;
    avatar_url: string | null;
  } | null;
}

const NOTIFICATION_REQUIRED_COLUMNS = [
  'id',
  'type',
  'title',
  'created_at',
  'is_read',
] as const;

const NOTIFICATION_OPTIONAL_COLUMNS = [
  'message',
  'related_listing_id',
  'related_user_id',
  'related_order_id',
  'related_thread_id',
] as const;

const buildNotificationSelectFields = (omitted = new Set<string>()) =>
  [...NOTIFICATION_REQUIRED_COLUMNS, ...NOTIFICATION_OPTIONAL_COLUMNS]
    .filter((column) => !omitted.has(column))
    .join(',\n  ');

const isMissingNotificationColumnError = (error: unknown, columnName: string) => {
  if (!error || typeof error !== 'object') return false;

  const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';

  return (code === '42703' || code === 'PGRST204') && message.includes(columnName);
};

const normalizeNotifications = (rows: unknown[]): Notification[] =>
  rows.map((row) => {
    const typedRow = row as Partial<Notification>;

    return {
      id: typedRow.id ?? '',
      type: typedRow.type ?? 'unknown',
      title: typedRow.title ?? 'Notification',
      message: typedRow.message ?? null,
      is_read: typedRow.is_read ?? false,
      created_at: typedRow.created_at ?? new Date(0).toISOString(),
      related_listing_id: typedRow.related_listing_id ?? null,
      related_user_id: typedRow.related_user_id ?? null,
      related_order_id: typedRow.related_order_id ?? null,
      related_thread_id: typedRow.related_thread_id ?? null,
      listing: null,
      related_user: null,
    };
  });

export const useNotifications = () => {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: notifications = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: async () => {
      if (!user?.id) return [];

      const omittedColumns = new Set<string>();
      let notificationsData: unknown[] | null = null;

      while (true) {
        const { data, error } = await supabase
          .from('notifications')
          .select(buildNotificationSelectFields(omittedColumns))
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(200);

        const missingColumn = NOTIFICATION_OPTIONAL_COLUMNS.find(
          (column) => !omittedColumns.has(column) && isMissingNotificationColumnError(error, column)
        );

        if (missingColumn) {
          omittedColumns.add(missingColumn);
          continue;
        }

        if (error) throw error;
        notificationsData = data as unknown[] | null;
        break;
      }

      const fallbackNotifications: Notification[] = [];
      const existingNotifications = normalizeNotifications(notificationsData || []);

      const { data: threads } = await (supabase as any)
        .from('chat_threads')
        .select('id')
        .eq('user_id', user.id);

      if (threads?.length) {
        const threadIds = threads.map((thread: { id: string }) => thread.id);
        const { data: unreadSupportMessages } = await (supabase as any)
          .from('chat_messages')
          .select('id, thread_id, created_at')
          .in('thread_id', threadIds)
          .neq('sender_type', 'user')
          .eq('read', false)
          .order('created_at', { ascending: false });

        const latestUnreadByThread = new Map<string, { id: string; thread_id: string; created_at: string }>();
        for (const message of unreadSupportMessages || []) {
          if (!latestUnreadByThread.has(message.thread_id)) {
            latestUnreadByThread.set(message.thread_id, message);
          }
        }

        for (const [threadId, message] of latestUnreadByThread) {
          // Skip synthesizing a fallback when we already have ANY notification
          // row (read or unread) for this support thread — otherwise, once the
          // real notification is marked read, the fallback would re-inject an
          // unread copy on the next refetch.
          const hasExistingSupportNotification = existingNotifications.some(notification =>
            notification.type === 'support_message' &&
            notification.related_thread_id === threadId
          );

          if (hasExistingSupportNotification) continue;

          fallbackNotifications.push({
            id: `fallback-support-${message.id}`,
            type: 'support_message',
            title: 'Support message',
            message: '🛎️ New message from Flea support. Tap to view.',
            is_read: false,
            created_at: message.created_at,
            related_listing_id: null,
            related_user_id: null,
            related_order_id: null,
            related_thread_id: threadId,
            listing: null,
            related_user: null,
          });
        }
      }

      const mergedNotifications = [...existingNotifications, ...fallbackNotifications].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      if (mergedNotifications.length === 0) return [];

      const listingIds = [...new Set(mergedNotifications.map(n => n.related_listing_id).filter(Boolean))] as string[];
      const userIds = [...new Set(mergedNotifications.map(n => n.related_user_id).filter(Boolean))] as string[];

      let listingsMap: Record<string, { id: string; title: string; images: string[] }> = {};
      if (listingIds.length > 0) {
        const { data: listings } = await supabase
          .from('listings')
          .select('id, title, images')
          .in('id', listingIds);
        
        if (listings) {
          listingsMap = Object.fromEntries(listings.map(l => [l.id, l]));
        }
      }

      let usersMap: Record<string, { username: string; avatar_url: string | null }> = {};
      if (userIds.length > 0) {
        const profilesPublicResponse = await (supabase as any)
          .from('profiles_public')
          .select('user_id, username, avatar_url')
          .in('user_id', userIds);

        const users = profilesPublicResponse.error ? null : profilesPublicResponse.data;
        
        if (users) {
          usersMap = Object.fromEntries(users.map(u => [u.user_id, { username: u.username, avatar_url: u.avatar_url }]));
        }
      }

      const combined = mergedNotifications.map(n => ({
        ...n,
        listing: n.related_listing_id ? listingsMap[n.related_listing_id] || null : null,
        related_user: n.related_user_id ? usersMap[n.related_user_id] || null : null,
      })) as Notification[];

      const imagesToPreload = [
        ...Object.values(listingsMap).flatMap(l => l.images?.slice(0, 1) || []),
        ...Object.values(usersMap).map(u => u.avatar_url).filter(Boolean),
      ].filter(Boolean) as string[];
      if (imagesToPreload.length > 0) preloadImages(imagesToPreload);

      return combined;
    },
    enabled: !!user?.id,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    refetchOnMount: 'always',
  });

  const markAsRead = useMutation({
    mutationFn: async (notificationId: string) => {
      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', notificationId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllAsRead = useMutation({
    mutationFn: async () => {
      if (!user?.id) return;

      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', user.id)
        .eq('is_read', false);

      if (error) throw error;

      // Also clear support-chat fallbacks: mark all non-user messages in the
      // user's support threads as read so the fallback source stops
      // re-injecting an unread entry on the next refetch.
      const { data: threads } = await (supabase as any)
        .from('chat_threads')
        .select('id')
        .eq('user_id', user.id);

      const threadIds = (threads || []).map((t: { id: string }) => t.id);
      if (threadIds.length > 0) {
        await Promise.all(
          threadIds.map((threadId: string) =>
            (supabase as any)
              .rpc('mark_support_thread_read', { _thread_id: threadId })
              .catch(() => undefined)
          )
        );
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['unread-support'] });
      queryClient.invalidateQueries({ queryKey: ['nav-badges'] });
    },
  });


  // Unread + badge counts are both derived from the DB `is_read` column.
  // Previously the badge was tracked in localStorage which reset to the full
  // count on every fresh session (new device, PWA reinstall, private tab,
  // first login on a device). Using `is_read` means the badge persists across
  // logout/login and stays consistent across devices.
  const unreadCount = useMemo(
    () => notifications.filter(n => !n.is_read).length,
    [notifications],
  );
  const badgeCount = unreadCount;

  // Kept for backwards compatibility with callers (e.g. Notifications screen).
  // Marking all as read is what actually clears the badge now.
  const dismissBadge = useCallback(() => {
    if (!user?.id) return;
    if (unreadCount === 0) return;
    markAllAsRead.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, unreadCount]);

  return {
    notifications,
    isLoading,
    isError,
    refetch,
    unreadCount,
    badgeCount,
    markAsRead,
    markAllAsRead,
    dismissBadge,
  };
};

const notificationMessage = (type: string, username?: string, listingTitle?: string | null, rawMessage?: string | null): string => {
  // For comment notifications, use the message from the database which includes context
  if ((type === 'new_comment' || type === 'comment_reply') && listingTitle) {
    return listingTitle;
  }

  // Offer messages are generated with recipient-specific context by the
  // backend. Never replace them with a buyer- or seller-specific UI template.
  const soldType =
    type === 'item_sold' ||
    type === 'cart_item_sold' ||
    type === 'wishlist_item_sold' ||
    type === 'cart_wishlist_item_sold';
  // Sold alerts are bundle-aware and generated by the backend ("... bundle of 2
  // items has just sold."). Legacy rows stored only the listing title, so only
  // trust the stored copy when it is a full sentence.
  const soldMessageIsAuthoritative = soldType && !!rawMessage && /just sold\./.test(rawMessage);

  const usesAuthoritativeMessage =
    soldMessageIsAuthoritative ||
    type.startsWith('offer_') ||
    type === 'saved_search_match' ||
    type === 'order_message_seller' ||
    type === 'order_message_buyer' ||
    type === 'support_message' ||
    type === 'order_shipped' ||
    type === 'order_delivered' ||
    type === 'refund_initiated' ||
    type === 'order_auto_refunded' ||
    type === 'sale_auto_refunded';
  if (usesAuthoritativeMessage && rawMessage) {
    return rawMessage;
  }

  
  const displayUsername = username?.startsWith('@') ? username : username ? `@${username}` : undefined;
  
  switch (type) {
    case 'price_drop_cart':
      return 'Price dropped on an item in your cart!';
    case 'price_drop_wishlist':
      return 'Price dropped on an item in your wishlist!';
    case 'cart_item_sold':
      return listingTitle ? `Your cart's feeling lighter… ${listingTitle} in your cart just sold. 🛒🤷` : 'An item in your cart was sold.';
    case 'wishlist_item_sold':
      return listingTitle ? `Too slow… ${listingTitle} from your Wishlist just found a new home. 😢🏠` : 'An item in your wishlist was sold.';
    case 'cart_wishlist_item_sold':
      return listingTitle ? `Double heartbreak 💔 – ${listingTitle} from your Cart & Wishlist has sold.` : 'An item from your Cart & Wishlist has sold.';
    case 'listing_sold':
      return listingTitle ? `${listingTitle} has been sold.` : 'An item you saved was sold.';
    case 'new_review':
      return displayUsername ? `${displayUsername} left you a review.` : 'You received a new review.';
    case 'item_sold':
      return '🎉🤑 Cha-ching! Your item has just sold. Tap to view the order.';
    case 'order_shipped':
      return '✈️ Your order is on the way! Tap for details.';
    case 'order_delivered':
      return 'Delivered! Your order is home safe 🏠 Tap for details.';
    case 'new_comment':
      return displayUsername ? `${displayUsername} commented on your listing.` : 'Someone commented on your listing.';
    case 'comment_reply':
      return displayUsername ? `${displayUsername} replied to your comment.` : 'Someone replied to your comment.';
    case 'mention':
      return displayUsername ? `${displayUsername} mentioned you in a comment.` : 'Someone mentioned you in a comment.';
    case 'shipping_reminder_3d':
      return '🚨 Reminder: Your buyer is waiting 👀 Ship now & update tracking. ✈️';
    case 'shipping_reminder_6d':
      return '🚨 Urgent action: Your sale is 6 days overdue. Ship today to avoid issues. 🚚';
    case 'order_message_seller':
      return displayUsername ? `💬 New message from ${displayUsername} about your order! Tap to view.` : '💬 New message about your order! Tap to view.';
    case 'order_message_buyer':
      return displayUsername ? `📩 New message from your buyer ${displayUsername}! Tap to view.` : '📩 New message from your buyer! Tap to view.';
    case 'support_message':
      return '🛎️ New message from Flea support. Tap to view.';
    case 'refund_request':
      return rawMessage || 'A refund has been requested. Tap to review.';
    case 'refund_rejected':
      return rawMessage || 'Your refund request was rejected.';
    case 'refund_initiated':
      return rawMessage || 'A refund has been initiated.';
    case 'sale_delivered':
      return rawMessage || '🏠 Your item was delivered. Your funds release 48 hours from now.';
    case 'order_auto_refunded':
      return rawMessage || '💸 Your order was automatically refunded.';
    case 'sale_auto_refunded':
      return rawMessage || '⚠️ Your sale was auto-refunded.';
    case 'payment_action_required':
      return rawMessage || '⚠️ Your payment account needs attention. Tap to fix.';
    case 'seller_inactivity_reminder':
      return rawMessage || '🕰️ Open Flea to keep your listings available for buyers.';
    case 'offer_received':
      return rawMessage || (displayUsername
        ? `💰 ${displayUsername} made you an offer. You have 24 hours to reply.`
        : '💰 You have a new offer. You have 24 hours to reply.');
    case 'offer_countered':
      return rawMessage || (displayUsername
        ? `🔁 ${displayUsername} sent you a counter-offer. You have 24 hours to reply.`
        : '🔁 You received a counter-offer. You have 24 hours to reply.');
    case 'offer_accepted':
      return '🎉 An offer was accepted. Tap to view the details.';
    case 'offer_auto_accepted':
      return '🎉 An offer was auto-accepted. Tap to view the details.';
    case 'offer_declined':
      return '😔 An offer was declined. Tap to view the details.';
    case 'offer_withdrawn':
      return rawMessage || '↩️ An offer was withdrawn. Tap to view the details.';
    case 'offer_superseded':
      return rawMessage || '↩️ An offer was replaced with a new one. Tap to view the details.';
    case 'offer_discount':
      return rawMessage || '🏷️ A seller sent you a special offer. It expires in 24 hours.';
    case 'offer_cancelled':
      return rawMessage || '😔 Your offer was cancelled because the item changed. Tap to view the details.';
    case 'offer_expiring':
      return rawMessage || '⏳ Your accepted offer expires soon. Check out now to keep the price.';
    case 'saved_search_match':
      return rawMessage || '🔔 A new item matches one of your saved searches. Tap to view.';
    case 'welcome':
      return rawMessage || "Welcome to Flea! 👉👚👟♻️ Use code 'FREEFLEA' for no fees on your first purchase!";
    case 'dispute_opened_buyer':
      return rawMessage || 'Your bank is reviewing this payment. Contact Flea support if you need help.';
    default:
      return rawMessage || 'New notification';
  }

};

export const getNotificationMessage = (type: string, username?: string, listingTitle?: string | null, rawMessage?: string | null): string => String(userMessage(notificationMessage(type, username, listingTitle, rawMessage)));

export const getNotificationEmoji = (type: string): string => {
  switch (type) {
    case 'seller_inactivity_reminder': return '🕰️';
    case 'admin_signup': return '👋';
    case 'admin_contact': return '📥';
    case 'admin_support': return '💬';
    case 'admin_dispute': return '⚠️';
    case 'price_drop_cart':
    case 'price_drop_wishlist':
      return '💰';
    case 'cart_item_sold':
      return '🛒';
    case 'wishlist_item_sold':
      return '😢';
    case 'cart_wishlist_item_sold':
      return '💔';
    case 'new_review':
      return '⭐';
    case 'item_sold':
      return '🎉';
    case 'order_shipped':
      return '✈️';
    case 'order_delivered':
    case 'sale_delivered':
      return '🏠';
    case 'new_comment':
      return '💬';
    case 'comment_reply':
      return '↩️';
    case 'mention':
      return '📣';
    case 'shipping_reminder_3d':
    case 'shipping_reminder_6d':
      return '🚨';
    case 'order_message_seller':
      return '💬';
    case 'order_message_buyer':
      return '📩';
    case 'support_message':
      return '🛎️';
    case 'refund_request':
      return '🔄';
    case 'refund_rejected':
      return '❌';
    case 'refund_initiated':
      return '↩️';
    case 'order_auto_refunded':
      return '💸';
    case 'sale_auto_refunded':
      return '⚠️';
    case 'payment_action_required':
      return '⚠️';
    case 'offer_received':
    case 'offer_discount':
      return '💰';
    case 'offer_countered':
      return '🔁';
    case 'offer_accepted':
    case 'offer_auto_accepted':
      return '🎉';
    case 'offer_declined':
      return '😔';
    case 'offer_withdrawn':
    case 'offer_superseded':
      return '↩️';
    case 'offer_cancelled':
      return '😔';
    case 'offer_expiring':
      return '⏳';
    case 'saved_search_match':
      return '🔔';
    case 'welcome':
      return '👋';
    default:
      return '🔔';
  }
};

