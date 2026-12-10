# React Native
-keep,allowobfuscation @interface com.facebook.proguard.annotations.DoNotStrip
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }

# nodejs-mobile: Node is started through JNI by exact name, so neither the
# class nor its native methods may be renamed or stripped.
-keep class com.janeasystems.rn_nodejs_mobile.** { *; }
-keepclasseswithmembernames class * {
    native <methods>;
}
