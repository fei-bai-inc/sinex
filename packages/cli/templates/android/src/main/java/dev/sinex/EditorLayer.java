package dev.sinex;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.SparseArray;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// A real system peer only for each visible input. The GPU paints glyphs, selection
// and caret. EditText owns the IME connection and exposes the value to TalkBack.
final class EditorLayer extends FrameLayout {
    private final SparseArray<Field> fields = new SparseArray<>();
    private int revision;

    EditorLayer(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        setFocusableInTouchMode(true);
        setWillNotDraw(true);
    }

    // NativeActivity receives pointer events via AInputQueue before Java Views.
    // The shared hit test routes a completed tap back to the matching editor.
    void activate(int node, int cursor) {
        Field field = fields.get(node);
        if (field == null || !field.isEnabled() || !field.requestFocus()) return;
        if (cursor >= 0) field.setSelection(Math.min(cursor,field.length()));
        field.post(() -> getContext().getSystemService(InputMethodManager.class)
                .showSoftInput(field,InputMethodManager.SHOW_IMPLICIT));
    }

    void submit() {
        View editor = findFocus();
        if (!(editor instanceof Field)) return;
        Field input = (Field)editor;
        input.report(true);
        MainActivity.editSubmit(input.node);
        dismiss();
    }

    void dismiss() {
        View field = findFocus();
        if (field instanceof Field) {
            getContext().getSystemService(InputMethodManager.class)
                    .hideSoftInputFromWindow(field.getWindowToken(), 0);
            requestFocus();
        }
    }

    void update(String json) {
        try {
            JSONArray list = new JSONArray(json);
            revision++;
            for (int i=0; i<list.length(); i++) {
                JSONObject spec = list.getJSONObject(i);
                int id = spec.getInt("id");
                Field field = fields.get(id);
                if (field == null) {
                    field = new Field(getContext(), id);
                    fields.put(id, field);
                    addView(field);
                }
                field.lastSeen = revision;
                field.apply(spec);
            }
            for (int i=fields.size()-1; i>=0; i--) {
                Field field = fields.valueAt(i);
                if (field.lastSeen == revision) continue;
                if (field.hasFocus()) dismiss();
                removeView(field);
                fields.removeAt(i);
            }
        } catch (JSONException e) {
            throw new IllegalArgumentException("Invalid Sinex editor metadata",e);
        }
    }

    private static final class Field extends EditText implements TextWatcher {
        final int node;
        int lastSeen, sequence;
        boolean applying;
        String previous = "";

        Field(Context context, int id) {
            super(context);
            node = id;
            setBackground(null);
            setTextColor(Color.TRANSPARENT);
            setHintTextColor(Color.TRANSPARENT);
            setCursorVisible(false);
            setSingleLine(true);
            setInputType(InputType.TYPE_CLASS_TEXT);
            setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
            setIncludeFontPadding(false);
            setSaveEnabled(false);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            addTextChangedListener(this);
            setOnFocusChangeListener((view, focused) -> {
                if (!focused) report(true);
                MainActivity.editFocus(focused ? node : 0);
                if (focused) preview();
            });
            setOnKeyListener((view, code, event) -> {
                if (code != KeyEvent.KEYCODE_ENTER && code != KeyEvent.KEYCODE_NUMPAD_ENTER) return false;
                if (event.getAction() == KeyEvent.ACTION_DOWN) ((EditorLayer)getParent()).submit();
                return true;
            });
            setOnEditorActionListener((view, action, event) -> {
                if (hasFocus()) ((EditorLayer)getParent()).submit();
                return true;
            });
        }

        void apply(JSONObject spec) throws JSONException {
            int x = (int)Math.round(spec.getDouble("x")), y = (int)Math.round(spec.getDouble("y"));
            int w = (int)Math.round(spec.getDouble("w")), h = (int)Math.round(spec.getDouble("h"));
            LayoutParams box = (LayoutParams)getLayoutParams();
            if (box.width != w || box.height != h || box.leftMargin != x || box.topMargin != y) {
                box.width = w;
                box.height = h;
                box.leftMargin = x;
                box.topMargin = y;
                box.gravity = Gravity.LEFT | Gravity.TOP;
                setLayoutParams(box);
            }
            int inset = (int)Math.round(spec.getDouble("inset"));
            if (getPaddingLeft() != inset || getPaddingRight() != inset) setPadding(inset,0,inset,0);
            int align = spec.getInt("align");
            int gravity = Gravity.CENTER_VERTICAL | (align == 1 ? Gravity.CENTER_HORIZONTAL :
                    align == 2 ? Gravity.RIGHT : Gravity.LEFT);
            if (getGravity() != gravity) setGravity(gravity);
            boolean enabled = !spec.getBoolean("disabled");
            if (isEnabled() != enabled) setEnabled(enabled);
            int input = InputType.TYPE_CLASS_TEXT |
                    (spec.getBoolean("autocorrect") ? 0 : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
            if (getInputType() != input) setInputType(input);
            float size = (float)spec.getDouble("size");
            if (getTextSize() != size) setTextSize(TypedValue.COMPLEX_UNIT_PX,size);
            Typeface face = spec.getBoolean("bold") ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT;
            if (getTypeface() != face) setTypeface(face);
            String hint = spec.getString("placeholder"), label = spec.getString("label");
            if (!hint.contentEquals(getHint() == null ? "" : getHint())) setHint(hint);
            if (!label.contentEquals(getContentDescription() == null ? "" : getContentDescription())) setContentDescription(label);
            // A delayed React commit must not undo typing or move the composing range.
            int ack = spec.getInt("sequence");
            if (ack < sequence || composing()) return;
            sequence = ack;
            String value = spec.getString("value");
            previous = value;
            if (!value.contentEquals(getText())) {
                int cursor = getSelectionStart();
                applying = true;
                try {
                    setText(value);
                    setSelection(cursor < 0 || !hasFocus() ? value.length() : Math.min(cursor,value.length()));
                } finally {
                    applying = false;
                }
                preview();
            }
        }
        private void preview() {
            if (node==0 || applying || !hasFocus()) return;
            Editable text = getText();
            if (text == null) return;
            MainActivity.editPreview(node, text.toString(), getSelectionStart(), getSelectionEnd(),
                    BaseInputConnection.getComposingSpanStart(text), BaseInputConnection.getComposingSpanEnd(text));
        }
        @Override protected void onSelectionChanged(int start, int end) {
            super.onSelectionChanged(start,end);
            preview();
        }
        private boolean composing() {
            return BaseInputConnection.getComposingSpanStart(getText()) >= 0;
        }
        private void report(boolean force) {
            preview();
            if (applying || (!force && composing())) return;
            String value = getText().toString();
            if (previous.equals(value)) return;
            previous = value;
            MainActivity.editChanged(node,++sequence,value);
        }
        @Override public InputConnection onCreateInputConnection(EditorInfo info) {
            InputConnection base = super.onCreateInputConnection(info);
            if (base == null) return null;
            return new InputConnectionWrapper(base,false) {
                @Override public boolean finishComposingText() {
                    boolean ok = super.finishComposingText();
                    report(false);
                    return ok;
                }
            };
        }
        @Override public void afterTextChanged(Editable text) { report(false); }
        @Override public void beforeTextChanged(CharSequence v,int s,int c,int a) {}
        @Override public void onTextChanged(CharSequence v,int s,int b,int c) {}
    }
}
