package dev.sinex;

import android.app.Application;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactHost;
import com.facebook.react.shell.MainReactPackage;
import com.facebook.react.soloader.OpenSourceMergedSoMapping;
import com.facebook.soloader.SoLoader;
import java.io.IOException;
import java.util.Collections;

public final class PeerApplication extends Application implements ReactApplication {
    private ReactHost host;

    @Override public void onCreate() {
        super.onCreate();
        try {
            SoLoader.init(this, OpenSourceMergedSoMapping.INSTANCE);
        } catch (IOException error) {
            throw new IllegalStateException(error);
        }
        DefaultNewArchitectureEntryPoint.load();
    }

    @Override public ReactHost getReactHost() {
        if (host == null) {
            host = DefaultReactHost.getDefaultReactHost(
                this, Collections.singletonList(new MainReactPackage()),
                "index", "index.android.bundle", null, null, false, Collections.emptyList(),
                error -> { throw new IllegalStateException(error); }, null);
        }
        return host;
    }
}
