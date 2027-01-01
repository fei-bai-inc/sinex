package dev.sinex;

import android.app.NativeActivity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

// NativeActivity still owns the surface. This shim forwards OS-level safe areas on edge-to-edge screens.
public final class MainActivity extends NativeActivity {
    static { System.loadLibrary("sinex"); }
    static native String accessSnapshot(int previous);
    static native boolean accessActivate(int id);
    static native void editFocus(int id);
    static native void editSubmit(int id);
    static native void editChanged(int id, int sequence, String text);
    static native void editPreview(int id, String text, int start, int end, int markedStart, int markedEnd);
    private static native void setInsets(int left, int top, int right, int bottom);
    private static native boolean systemBack();
    private static native void openLink(String url);
    private EditorLayer editors;

    // The GPU clears behind transparent system bars on API 30+. Older
    // devices place their bars outside the surface, so color them directly.
    @SuppressWarnings("deprecation")
    public void sinexSystemBars(int color, boolean darkIcons) {
        runOnUiThread(() -> {
            if (isDestroyed() || isFinishing()) return;
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController controller = getWindow().getInsetsController();
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                         | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                if (controller != null) controller.setSystemBarsAppearance(darkIcons ? mask : 0, mask);
            } else {
                getWindow().setStatusBarColor(color);
                getWindow().setNavigationBarColor(color);
                View decor = getWindow().getDecorView();
                int mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                int flags = decor.getSystemUiVisibility();
                decor.setSystemUiVisibility(darkIcons ? flags | mask : flags & ~mask);
            }
        });
    }

    // Called by the native event loop. The view hierarchy belongs to the OS UI thread.
    public void sinexFields(String value) {
        runOnUiThread(() -> {
            if (editors == null || isDestroyed() || isFinishing()) return;
            if (value.isEmpty()) editors.dismiss();
            else if (value.equals("submit")) editors.submit();
            else if (value.startsWith("focus:")) {
                String[] request = value.split(":");
                editors.activate(Integer.parseInt(request[1]), Integer.parseInt(request[2]));
            }
            else editors.update(value);
        });
    }

    private void dispatchLink(Intent intent) {
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null)
            openLink(intent.getDataString());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchLink(intent);
    }

    @Override public void onBackPressed() {
        if (!systemBack()) super.onBackPressed();
    }

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) dispatchLink(getIntent());
        if (Build.VERSION.SDK_INT >= 33) {
            // Default priority leaves IME dismissal to the system.
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> {
                    if (!systemBack() && !moveTaskToBack(false)) finish();
                });
        }
        addContentView(new SemanticsView(this), new android.view.ViewGroup.LayoutParams(-1, -1));
        editors = new EditorLayer(this);
        addContentView(editors, new android.view.ViewGroup.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            if (Build.VERSION.SDK_INT < 35) {
                getWindow().setStatusBarColor(Color.TRANSPARENT);
                getWindow().setNavigationBarColor(Color.TRANSPARENT);
            }
            getWindow().getDecorView().setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                setInsets(safe.left, safe.top, safe.right, safe.bottom);
                return view.onApplyWindowInsets(insets);
            });
        }
    }
}
