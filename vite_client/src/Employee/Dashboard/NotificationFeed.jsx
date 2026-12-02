import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  addNotification,
  markOneNotificationRead,
} from '../../context/notificationSlice';
import { BOTH_NOTIFICATION_ENDPOINT } from '../../utils/constant';
import axios, { getBackendBaseURL } from '../../utils/axios';

const isAnnouncementCard = (n) =>
  n && (n.type === 'announcement' || n.isBroadcast === true);

const isUnread = (n) => n && n.isRead !== true && n.read !== true;

const getId = (n) => String(n?._id || n?.id || '');

const isImportant = (n) =>
  n?.priority === 'high' || n?.metadata?.important === true || n?.metadata?.priority === 'high';

const plainText = (value) => String(value || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const NotificationFeed = () => {
  const dispatch = useDispatch();
  const allNotifications = useSelector((state) => state.notifications.notifications || []);
  const [loading, setLoading] = useState(true);
  const [recentIds, setRecentIds] = useState(new Set());
  const [markingIds, setMarkingIds] = useState(new Set());

  const getSSEUrl = () => {
    const backendUrl = getBackendBaseURL();
    return `${backendUrl}/api/v1/both/notification/get-all-notification`;
  };

  // Load unread announcements so the card fills even if SSE misses them
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await axios.get(`${BOTH_NOTIFICATION_ENDPOINT}/user-notifications`, {
          params: { limit: 40, page: 1, unreadOnly: true },
          headers: {
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
        });
        const list = res.data?.notifications;
        if (cancelled || !Array.isArray(list) || !list.length) return;
        const forCard = list.filter(isAnnouncementCard);
        if (forCard.length) dispatch(addNotification(forCard));
      } catch {
        // SSE may still deliver broadcasts.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

  useEffect(() => {
    const eventSource = new EventSource(getSSEUrl(), {
      withCredentials: true,
    });

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (!Array.isArray(data)) return;

        const withUnreadDefaults = data.map((n) => ({
          ...n,
          isRead: n?.isRead === true || n?.read === true ? true : false,
          read: n?.isRead === true || n?.read === true ? true : false,
        }));
        dispatch(addNotification(withUnreadDefaults));

        const filtered = withUnreadDefaults.filter(
          (n) => isAnnouncementCard(n) && isUnread(n)
        );
        const newIds = filtered.map(getId).filter(Boolean);
        if (!newIds.length) return;

        setRecentIds((prev) => new Set([...prev, ...newIds]));
        setTimeout(() => {
          setRecentIds((prev) => {
            const updated = new Set(prev);
            newIds.forEach((id) => updated.delete(id));
            return updated;
          });
        }, 3000);
      } catch {
        // ignore malformed SSE payloads
      }
    };

    eventSource.onerror = () => {
      if (eventSource.readyState === EventSource.CLOSED) {
        eventSource.close();
      }
    };

    return () => eventSource.close();
  }, [dispatch]);

  const handleRead = async (id) => {
    const sid = String(id);
    if (!sid || markingIds.has(sid)) return;

    setMarkingIds((prev) => new Set([...prev, sid]));
    try {
      await dispatch(markOneNotificationRead(sid)).unwrap();
    } catch {
      // keep item visible if API fails
    } finally {
      setMarkingIds((prev) => {
        const next = new Set(prev);
        next.delete(sid);
        return next;
      });
    }
  };

  const visibleNotifications = useMemo(() => allNotifications
    .filter((note) => isAnnouncementCard(note) && isUnread(note))
    .sort((a, b) => {
      const priority = Number(isImportant(b)) - Number(isImportant(a));
      return priority || new Date(b.createdAt) - new Date(a.createdAt);
    }), [allNotifications]);

  if (!visibleNotifications.length) {
    return (
      <p className="px-4 py-3 text-sm text-slate-600" role="status">
        {loading ? 'Loading announcements…' : 'No unread announcements'}
      </p>
    );
  }

  return (
    <ul
      aria-label="Unread announcements"
      tabIndex={0}
      className="max-h-80 divide-y divide-slate-100 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600"
    >
      {visibleNotifications.map((note) => {
        const id = getId(note);
        const isMarking = markingIds.has(id);
        const important = isImportant(note);
        const message = plainText(note.message);
        const title = plainText(note.metadata?.title) || message || 'Announcement';
        const tone = important ? 'bg-amber-50' : recentIds.has(id) ? 'bg-emerald-50' : '';
        return (
          <li key={id} className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 ${tone}`}>
            <div className="min-w-0 flex-[1_1_13rem]">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <p className="min-w-0 break-words text-sm font-semibold text-slate-900">{title}</p>
                {important && (
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                    Important
                  </span>
                )}
              </div>
              {message && message !== title && (
                <p className="mt-1 break-words text-sm text-slate-700">{message}</p>
              )}
              {note.createdAt && (
                <time className="mt-1 block text-xs text-slate-600" dateTime={note.createdAt}>
                  {new Date(note.createdAt).toLocaleString()}
                </time>
              )}
            </div>
            <button
              type="button"
              disabled={isMarking}
              onClick={() => handleRead(id)}
              className="shrink-0 rounded-md border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
            >
              {isMarking ? 'Marking…' : 'Mark as read'}
            </button>
          </li>
        );
      })}
    </ul>
  );
};

export default NotificationFeed;
