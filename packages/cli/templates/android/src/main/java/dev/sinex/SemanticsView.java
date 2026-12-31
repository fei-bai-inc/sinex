package dev.sinex;

import android.content.Context;
import android.graphics.Rect;
import android.os.Bundle;
import android.util.SparseArray;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityManager;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeProvider;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// A single virtual accessibility provider, without a native Android View for every painted node.
final class SemanticsView extends View {
    private static final int NONE = Integer.MIN_VALUE;
    private final AccessibilityManager manager;
    private final SparseArray<Node> nodes = new SparseArray<>();
    private int[] order = {};
    private int revision, focus = NONE, hover = NONE;
    private boolean up, down;

    private static final class Node {
        final String label;
        final int flags;
        final Rect bounds;
        Node(JSONArray row) throws JSONException {
            flags = row.getInt(1);
            label = row.getString(2);
            bounds = new Rect((int)row.getDouble(3), (int)row.getDouble(4),
                    (int)Math.ceil(row.getDouble(5)), (int)Math.ceil(row.getDouble(6)));
        }
        boolean enabled() { return (flags & 8) == 0; }
        boolean button() { return (flags & 48) != 0; }
        boolean checkable() { return (flags & 32) != 0; }
        String type() {
            if (checkable()) return "android.widget.CheckBox";
            if (button()) return "android.widget.Button";
            return (flags & 128) != 0 ? "android.widget.ImageView" : "android.widget.TextView";
        }
    }

    SemanticsView(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        setWillNotDraw(true);
        manager = context.getSystemService(AccessibilityManager.class);
    }

    private boolean update() {
        String raw = MainActivity.accessSnapshot(revision);
        if (raw == null) return false;
        try {
            JSONObject snapshot = new JSONObject(raw);
            JSONArray entries = snapshot.getJSONArray("nodes");
            nodes.clear();
            order = new int[entries.length()];
            for (int i=0; i<order.length; i++) {
                JSONArray row = entries.getJSONArray(i);
                order[i] = row.getInt(0);
                nodes.put(order[i], new Node(row));
            }
            up = snapshot.getBoolean("up");
            down = snapshot.getBoolean("down");
            revision = snapshot.getInt("revision");
            if (nodes.get(focus) == null) focus = NONE;
            return true;
        } catch (JSONException invalid) {
            throw new IllegalStateException("Invalid Sinex accessibility frame",invalid);
        }
    }

    private void emit(int id, int type) {
        if (id == NONE || !manager.isEnabled() || getParent() == null) return;
        AccessibilityEvent event = AccessibilityEvent.obtain(type);
        event.setSource(this,id);
        Node n = nodes.get(id);
        if (n != null) {
            event.setClassName(n.type());
            event.getText().add(n.label);
        }
        event.setPackageName(getContext().getPackageName());
        getParent().requestSendAccessibilityEvent(this,event);
    }

    // Only while a service is attached. Idle applications do not schedule accessibility polls.
    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            if (!manager.isEnabled() || !isShown() || !isAttachedToWindow()) return;
            if (update()) sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED);
            postDelayed(this, 150);
        }
    };
    private final AccessibilityManager.AccessibilityStateChangeListener change = enabled -> schedule();

    private void schedule() {
        removeCallbacks(refresh);
        if (manager != null && manager.isEnabled() && isShown()) post(refresh);
    }
    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        manager.addAccessibilityStateChangeListener(change);
        schedule();
    }
    @Override protected void onDetachedFromWindow() {
        manager.removeAccessibilityStateChangeListener(change);
        removeCallbacks(refresh);
        super.onDetachedFromWindow();
    }
    @Override protected void onWindowVisibilityChanged(int visibility) {
        super.onWindowVisibilityChanged(visibility);
        schedule();
    }

    @Override public boolean dispatchHoverEvent(MotionEvent event) {
        if (!manager.isTouchExplorationEnabled()) return super.dispatchHoverEvent(event);
        update();
        int next = NONE;
        if (event.getActionMasked() != MotionEvent.ACTION_HOVER_EXIT) {
            for(int i=order.length-1;i>=0;i--){
                int id = order[i];
                if (nodes.get(id).bounds.contains((int)event.getX(), (int)event.getY())) {
                    next = id;
                    break;
                }
            }
        }
        if (hover != next) {
            emit(next,AccessibilityEvent.TYPE_VIEW_HOVER_ENTER);
            emit(hover,AccessibilityEvent.TYPE_VIEW_HOVER_EXIT);
            hover = next;
        }
        return next != NONE;
    }

    @Override public AccessibilityNodeProvider getAccessibilityNodeProvider() { return provider; }

    private final AccessibilityNodeProvider provider = new AccessibilityNodeProvider() {
        @Override public AccessibilityNodeInfo createAccessibilityNodeInfo(int id) {
            update();
            if (id == HOST_VIEW_ID) {
                AccessibilityNodeInfo root = AccessibilityNodeInfo.obtain(SemanticsView.this);
                onInitializeAccessibilityNodeInfo(root);
                root.setClassName("android.widget.ScrollView");
                for (int child : order) root.addChild(SemanticsView.this,child);
                root.setScrollable(up || down);
                if (up) root.addAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
                if (down) root.addAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD);
                return root;
            }
            Node n = nodes.get(id);
            if (n == null) return null;
            AccessibilityNodeInfo info = AccessibilityNodeInfo.obtain(SemanticsView.this,id);
            info.setParent(SemanticsView.this);
            info.setPackageName(getContext().getPackageName());
            info.setClassName(n.type());
            info.setText(n.label);
            info.setVisibleToUser(isShown());
            info.setEnabled(n.enabled());
            info.setFocusable(true);
            info.setCheckable(n.checkable());
            info.setChecked((n.flags & 64) != 0);
            info.setClickable(n.button() && n.enabled());
            if(info.isClickable()) info.addAction(AccessibilityNodeInfo.ACTION_CLICK);
            info.setAccessibilityFocused(focus == id);
            info.addAction(focus == id ? AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS
                                       : AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS);
            info.setBoundsInParent(n.bounds);
            int[] loc = new int[2];
            getLocationOnScreen(loc);
            Rect bounds = new Rect(n.bounds);
            bounds.offset(loc[0],loc[1]);
            info.setBoundsInScreen(bounds);
            return info;
        }
        @Override public AccessibilityNodeInfo findFocus(int type) {
            return type == AccessibilityNodeInfo.FOCUS_ACCESSIBILITY && focus != NONE
                    ? createAccessibilityNodeInfo(focus) : null;
        }
        @Override public boolean performAction(int id,int action,Bundle arguments) {
            update();
            if(id == HOST_VIEW_ID){
                if(action == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)return MainActivity.accessActivate(-2);
                if(action == AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)return MainActivity.accessActivate(-1);
                return SemanticsView.this.performAccessibilityAction(action,arguments);
            }
            if(nodes.get(id)==null)return false;
            switch(action){
                case AccessibilityNodeInfo.ACTION_CLICK:
                    if(!MainActivity.accessActivate(id))return false;
                    emit(id,AccessibilityEvent.TYPE_VIEW_CLICKED);
                    return true;
                case AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS:
                    if(focus==id)return false;
                    emit(focus,AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED);
                    focus=id;
                    emit(id,AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED);
                    return true;
                case AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS:
                    if(focus!=id)return false;
                    focus=NONE;
                    emit(id,AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED);
                    return true;
                default:return false;
            }
        }
    };
}
