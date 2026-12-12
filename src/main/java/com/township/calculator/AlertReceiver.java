package com.township.calculator;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class AlertReceiver extends BroadcastReceiver {
    static final String CHANNEL = "town-orders";

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Orders", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("Factories that are still running");
        manager.createNotificationChannel(channel);
    }

    static void show(Context context, int id, String title, String body) {
        ensureChannel(context);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(context, CHANNEL)
                : new Notification.Builder(context);
        Notification notification = builder
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .build();
        context.getSystemService(NotificationManager.class).notify(id, notification);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        show(context,
                intent.getIntExtra("id", 1),
                intent.getStringExtra("title"),
                intent.getStringExtra("body"));
    }
}
