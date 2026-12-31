package dev.sinex;

import android.app.Activity;
import android.os.FileObserver;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

// Read an atomically published profile once, after the last submission. The
// fixture runs without android:debuggable and does not need run-as, root or IPC.
public final class Completion {
    private static FileObserver observer;

    @SuppressWarnings("deprecation")
    static void watch(Activity app) {
        File folder = new File(app.getFilesDir(), "sinex-v1");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IllegalStateException("output dir");
        observer = new FileObserver(folder.getAbsolutePath(), FileObserver.MOVED_TO) {
            @Override public void onEvent(int event, String name) {
                if (!"scroll.txt".equals(name)) return;
                try {
                    String text = String.join(" ", Files.readAllLines(new File(folder, name).toPath()))
                        .replaceFirst("intervals_us=\\[[^\\]]*\\]", "");
                    android.util.Log.i("Peer", "PeerDone " + text);
                } catch (IOException e) { throw new IllegalStateException(e); }
                stopWatching();
            }
        };
        observer.startWatching();
    }
}
