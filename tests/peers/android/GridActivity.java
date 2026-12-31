package dev.sinex;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Plain platform views. Only touched cells are changed, in the click listener. */
public final class GridActivity extends Activity {
    private final TextView[] cells = new TextView[24];
    private final int[] counts = new int[24];
    private Typeface font;
    private float density;
    private int px(int dp) { return Math.round(dp * density); }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        density = getResources().getDisplayMetrics().density;
        font = Typeface.createFromAsset(getAssets(), "Manrope_700Bold.ttf");
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xffffffff);
        LinearLayout grid = new LinearLayout(this);
        grid.setOrientation(LinearLayout.VERTICAL);
        grid.setPadding(px(16), px(16), px(16), px(16));
        root.addView(grid, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout());
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }
        for (int row = 0; row < 7; row++) {
            LinearLayout group = new LinearLayout(this);
            LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(-1, px(44));
            if (row > 0) rp.topMargin = px(6);
            grid.addView(group, rp);
            for (int col = 0; col < (row == 6 ? 2 : 4); col++) {
                TextView label = new TextView(this);
                label.setTypeface(font);
                label.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 15);
                label.setGravity(Gravity.CENTER);
                label.setIncludeFontPadding(false);
                label.setTextColor(row == 6 ? 0xffffffff : 0xff124538);
                GradientDrawable bg = new GradientDrawable();
                bg.setCornerRadius(px(9));
                label.setBackground(bg);
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -1, 1);
                if (col > 0) lp.leftMargin = px(6);
                group.addView(label, lp);
                if (row == 6) {
                    final int size = col == 0 ? 1 : 24;
                    bg.setColor(0xff123e34);
                    label.setText("Update " + size);
                    label.setOnClickListener(v -> {
                        for (int i = 0; i < size; i++) {
                            counts[i]++;
                            bind(i);
                        }
                    });
                } else {
                    int i = row * 4 + col;
                    cells[i] = label;
                    bind(i);
                }
            }
        }
        setContentView(root);
    }

    private void bind(int i) {
        int n = counts[i];
        cells[i].setText(Integer.toString(10000 + i * 200 + n).substring(1));
        ((GradientDrawable)cells[i].getBackground()).setColor((n & 1) == 1 ? 0xffb7d6fa : 0xffe0f3ec);
    }
}
