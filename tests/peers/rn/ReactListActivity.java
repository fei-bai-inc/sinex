package dev.sinex;

import android.os.Build;
import android.os.Bundle;
import android.view.Choreographer;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.ScrollView;
import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public final class ReactListActivity extends ReactActivity implements Choreographer.FrameCallback {
    private int frame;
    private ScrollView list;
    @Override protected String getMainComponentName() { return "Catalog"; }
    @Override protected ReactActivityDelegate createReactActivityDelegate() {
        return new DefaultReactActivityDelegate(this, "Catalog");
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        View root = findViewById(android.R.id.content);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout());
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
            root.requestApplyInsets();
        }
        root.postOnAnimation(this::waitForContent);
    }

    private ScrollView findList(View v) {
        if (v instanceof ScrollView) return (ScrollView) v;
        if (v instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) v;
            for (int i = 0; i < group.getChildCount(); i++) {
                ScrollView result = findList(group.getChildAt(i));
                if (result != null) return result;
            }
        }
        return null;
    }

    private void waitForContent() {
        if (isFinishing() || isDestroyed()) return;
        View root = findViewById(android.R.id.content);
        list = findList(root);
        if (list == null || !"prefetched".equals(list.getTag())
                || list.getChildCount() == 0 || list.getChildAt(0).getHeight() < 1000000) {
            root.postOnAnimation(this::waitForContent);
            return;
        }
        Choreographer.getInstance().postFrameCallback(this);
    }

    // Exercise the same native scroll path used during touch. FlatList still
    // receives scroll events and does all of its own JS virtualization via Fabric.
    @Override public void doFrame(long frameTimeNanos) {
        if (isFinishing() || isDestroyed()) return;
        float density = getResources().getDisplayMetrics().density;
        list.scrollTo(0, Math.round(frame * 32 * density));
        if (++frame < 330) {
            Choreographer.getInstance().postFrameCallback(this);
        } else {
            list.postOnAnimation(() -> {
                if (Math.abs(list.getScrollY() / density - 10528) > 1) {
                    throw new AssertionError("Incorrect FlatList offset");
                }
                android.util.Log.i("Peer", "PeerDone steps=" + frame +
                    " offset=" + list.getScrollY() / density + " height=" + list.getHeight());
            });
        }
    }
}
