# The JNI layer looks up one class and one method by name.
-keep class app.afkstudio.android.node.NodeRuntime { *; }
-keepclasseswithmembernames class * { native <methods>; }

# Kotlin metadata is not needed at runtime in a view-based app.
-dontwarn kotlin.**

# Readable stack traces in the crash log are worth the few kilobytes.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
