# NativeActivity calls these classes by name from Rust.
-keep class dev.sinex.** { *; }
# The Flutter shell and embedding communicate through JNI.
-keep class io.flutter.embedding.engine.FlutterJNI { *; }
-keep class io.flutter.embedding.engine.dart.DartMessenger { *; }
-keep class io.flutter.view.AccessibilityBridge { *; }
-keep class io.flutter.plugin.platform.PlatformViewsController { *; }
-keep class io.flutter.embedding.engine.renderer.SurfaceTextureWrapper { *; }
-dontwarn com.google.android.play.core.**
-dontwarn com.google.android.play.core.splitcompat.**
