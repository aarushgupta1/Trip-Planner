'use client';

import NotificationsMenu from './NotificationsMenu';
import { usePushNotifications } from '@/lib/pushNotifications';

// The event-alerts bell, shown in the trip page's top bar.
export default function HeaderBell() {
  const { permission, subscribed, enable, disable } = usePushNotifications();
  return (
    <NotificationsMenu
      notifyPermission={permission}
      notifySubscribed={subscribed}
      onEnableNotifications={enable}
      onDisableNotifications={disable}
    />
  );
}
