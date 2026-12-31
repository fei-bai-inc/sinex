package dev.sinex;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import java.util.Arrays;

// Test-only instrumentation, installed into each isolated touch fixture. Input
// is restricted to the instrumented application. No root, network or files.
public final class PeerProbe extends Instrumentation {
    private Activity activity;
    private UiAutomation automation;
    private final int[] counts = new int[24];
    private final int[] text = new int[24];
    private int steps, width, top, left, right, checked;
    private boolean reverse;
    private float density;
    private volatile boolean focused;

    @Override public void onCreate(Bundle params) {
        super.onCreate(params);
        steps = "true".equals(params.getString("pilot")) ? 8 : 36;
        reverse = "true".equals(params.getString("reverse"));
        start();
    }

    private void signal(String s) {
        Bundle data = new Bundle();
        data.putString("sinex", s);
        sendStatus(1, data);
    }

    private void requireFocus() {
        runOnMainSync(() -> {
            View decor = activity.getWindow().getDecorView();
            focused = decor.hasWindowFocus() && activity.getPackageName().equals(getTargetContext().getPackageName());
            width = decor.getWidth();
            density = decor.getResources().getDisplayMetrics().density;
            if (Build.VERSION.SDK_INT >= 30 && decor.getRootWindowInsets() != null) {
                android.graphics.Insets insets = decor.getRootWindowInsets().getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                top = insets.top;
                left = insets.left;
                right = insets.right;
            }
        });
        if (!focused) throw new AssertionError("Fixture lost focus");
    }

    // One fresh readback per step. Sample the interior fill and the binary
    // glyph mask of each cell. A changed number must also change its mask.
    // Measurements use the compositor timestamps, never screenshot completion.
    private String verify(int changed) {
        requireFocus();
        Bitmap image = automation.takeScreenshot();
        if (image == null) return "no snapshot";
        try {
            if (image.getWidth() != width) return "screen size changed";
            final float cellWidth = (width - left - right - 50 * density) / 4;
            int[] next = new int[24];
            for (int i = 0; i < 24; i++) {
                int x = left + Math.round(16 * density + (i % 4) * (cellWidth + 6 * density));
                int y = top + Math.round((16 + 50 * (i / 4)) * density);
                int fill = image.getPixel(x + Math.round(12 * density), y + Math.round(9 * density));
                int expected = (counts[i] & 1) == 0 ? 0xffe0f3ec : 0xffb7d6fa;
                if (Math.abs(Color.red(fill) - Color.red(expected)) > 4
                        || Math.abs(Color.green(fill) - Color.green(expected)) > 4
                        || Math.abs(Color.blue(fill) - Color.blue(expected)) > 4) {
                    return "wrong fill at " + i + ": " + Integer.toHexString(fill);
                }
                int w = Math.round(cellWidth - 8 * density), h = Math.round(26 * density);
                int[] pixels = new int[w * h];
                image.getPixels(pixels, 0, w, x + Math.round(4 * density), y + Math.round(9 * density), w, h);
                int ink = 0;
                for (int j = 0; j < pixels.length; j++) {
                    pixels[j] = Color.red(pixels[j]) < 112 && Color.green(pixels[j]) < 150 ? 1 : 0;
                    ink += pixels[j];
                }
                if (ink < 30 * density * density) return "no digits at " + i;
                next[i] = Arrays.hashCode(pixels);
                if (checked > 0 && (text[i] != next[i]) != (i < changed))
                    return "unexpected digit mask at " + i;
            }
            System.arraycopy(next, 0, text, 0, 24);
            checked++;
            return null;
        } finally {
            image.recycle();
        }
    }

    private long verifyEventually(int changed) {
        long first = System.nanoTime();
        while (true) {
            long observed = System.nanoTime();
            String error = verify(changed);
            if (error == null) return observed;
            if (System.nanoTime() - first > 4000000000L) throw new AssertionError(error);
            SystemClock.sleep(60);
        }
    }

    private long pointer(int action, int size, long down) {
        float x = left + (width - left - right) * (size == 1 ? .25f : .75f);
        long time = SystemClock.uptimeMillis();
        MotionEvent event = MotionEvent.obtain(down, time, action, x, top + 338 * density, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        long start = System.nanoTime();
        try { sendPointerSync(event); }
        finally { event.recycle(); }
        return start;
    }

    private void measure() {
        Context context = getTargetContext();
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch == null) throw new AssertionError("Missing test activity");
        automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        activity = startActivitySync(launch);
        SystemClock.sleep(800);
        verifyEventually(0);
        signal("READY " + top + " " + width + " " + density);
        SystemClock.sleep(750);
        for (int i = 0; i < steps; i++) {
            int change = ((i % 4 == 0 || i % 4 == 3) != reverse) ? 1 : 24;
            requireFocus();
            long now = SystemClock.uptimeMillis();
            long down = pointer(MotionEvent.ACTION_DOWN, change, now);
            SystemClock.sleep(68 + (i * 11) % 17);
            requireFocus();
            long up = pointer(MotionEvent.ACTION_UP, change, now);
            for (int j = 0; j < change; j++) counts[j]++;
            SystemClock.sleep(200);
            long verify = verifyEventually(change);
            signal("STEP " + i + " " + change + " " + down + " " + up + " " + verify + " " + Arrays.hashCode(text));
            SystemClock.sleep(45 + (i * 7) % 17);
        }
        signal("END " + checked);
        SystemClock.sleep(2300);
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            measure();
            result.putString("proof", "verified-" + checked);
            finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("problem", android.util.Log.getStackTraceString(error));
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
