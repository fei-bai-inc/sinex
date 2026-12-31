package dev.sinex;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Choreographer;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.ListView;
import android.widget.TextView;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/** A stock Android virtualized list. Only compiled into the comparison fixture. */
public final class ListActivity extends Activity implements Choreographer.FrameCallback {
    private float density;
    private int pad, origin, frame, lastY, created, bindings;
    private Typeface regular, bold;
    private ListView list;
    private int px(int dp) { return Math.round(dp * density); }

    @Override public void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        density = getResources().getDisplayMetrics().density;
        regular = Typeface.createFromAsset(getAssets(), "Manrope_400Regular.ttf");
        bold = Typeface.createFromAsset(getAssets(), "Manrope_700Bold.ttf");
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xffffffff);
        list = new ListView(this);
        list.setBackgroundColor(0xfff5f7fb);
        list.setDivider(null);
        list.setDividerHeight(0);
        list.setVerticalScrollBarEnabled(false);
        list.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(list, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout());
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }
        setContentView(root);
        list.post(() -> {
            pad = list.getWidth() / density < 380 ? 14 : 22;
            // No header is visible during sampling. Its height matches the
            // Studio title, two gaps and return button above WindowList.
            origin = pad + 44 + 18 + 46 + 18;
            View header = new View(this);
            header.setLayoutParams(new AbsListView.LayoutParams(-1, px(origin)));
            list.addHeaderView(header, null, false);
            list.setAdapter(new Rows());
            list.postOnAnimation(() -> Choreographer.getInstance().postFrameCallback(this));
        });
    }

    private final class Rows extends BaseAdapter {
        @Override public int getCount() { return 100000; }
        @Override public Integer getItem(int position) { return position; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return true; }
        @Override public View getView(int index, View recycled, ViewGroup parent) {
            Cell row = recycled == null ? new Cell() : (Cell) recycled;
            row.bind(index);
            return row;
        }
    }

    private final class Cell extends FrameLayout {
        final TextView title, detail;
        final FrameLayout card;
        int boundIndex;
        Cell() {
            super(ListActivity.this);
            created++;
            setLayoutParams(new AbsListView.LayoutParams(-1, px(52)));
            card = new FrameLayout(ListActivity.this);
            GradientDrawable background = new GradientDrawable();
            background.setCornerRadius(px(8));
            background.setColor(0xffffffff);
            card.setBackground(background);
            card.setPadding(px(14), 0, px(14), 0);
            LayoutParams box = new LayoutParams(-1, px(50));
            box.setMargins(px(pad), 0, px(pad), 0);
            addView(card, box);
            title = label(bold, 0xff141b2a, Gravity.START);
            detail = label(regular, 0xff606d83, Gravity.END);
        }
        TextView label(Typeface font, int color, int side) {
            TextView text = new TextView(ListActivity.this);
            text.setTextColor(color);
            text.setTypeface(font);
            text.setTextSize(TypedValue.COMPLEX_UNIT_PX, 15f * density);
            text.setIncludeFontPadding(false);
            text.setMaxLines(1);
            text.setGravity(Gravity.CENTER_VERTICAL | side);
            card.addView(text, new LayoutParams(-1, -1));
            return text;
        }
        void bind(int index) {
            bindings++;
            boundIndex = index;
            String n = Integer.toString(index + 1);
            title.setText("Record " + n);
            detail.setText("ID " + "000000".substring(n.length()) + n);
            // Snap boundaries independently, e.g. 52dp at 420dpi is 136.5px.
            int y = origin + index * 52;
            getLayoutParams().height = px(y + 52) - px(y);
            card.getLayoutParams().height = px(y + 50) - px(y);
            requestLayout();
        }
    }

    @Override public void doFrame(long frameTimeNanos) {
        if (isFinishing() || isDestroyed()) return;
        int y = px(frame * 32);
        list.scrollListBy(y - lastY);
        lastY = y;
        if (++frame < 330) Choreographer.getInstance().postFrameCallback(this);
        else list.postOnAnimation(this::finishRun);
    }

    private void finishRun() {
        int count = list.getChildCount();
        if (count == 0) throw new AssertionError("Empty list");
        for (int i = 0; i < count; i++) {
            Cell item = (Cell) list.getChildAt(i);
            int index = list.getFirstVisiblePosition() + i - 1;
            int y = px(origin + index * 52) - lastY;
            if (item.boundIndex != index || Math.abs(item.getTop() - y) > 1) {
                throw new AssertionError("Row " + index + " expected " + y + " found " + item.getTop());
            }
        }
        String report = "steps=" + frame + " created=" + created + " binds=" + bindings
            + " children=" + count + " width=" + list.getWidth() + " height=" + list.getHeight()
            + " origin_dp=" + origin + " scroll_px=" + lastY + " checked=1";
        try (FileOutputStream file = openFileOutput("list.txt", MODE_PRIVATE)) {
            file.write(report.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
