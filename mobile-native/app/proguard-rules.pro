# The JNI layer looks up one class and one method by name.
-keep class app.afkstudio.android.node.NodeRuntime { *; }
-keepclasseswithmembernames class * { native <methods>; }

# Kotlin metadata is not needed at runtime in a view-based app.
-dontwarn kotlin.**

# Readable stack traces in the crash log are worth the few kilobytes.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Activities, the service and the boot receiver are named by the manifest and
# instantiated by the framework, so R8 cannot see the references.
-keep class app.afkstudio.android.MainActivity { *; }
-keep class app.afkstudio.android.AddBotActivity { *; }
-keep class app.afkstudio.android.DetailActivity { *; }
-keep class app.afkstudio.android.SettingsActivity { *; }
-keep class app.afkstudio.android.BotService { *; }
-keep class app.afkstudio.android.BootReceiver { *; }
