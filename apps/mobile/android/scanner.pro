# ML Kit loads component registrars by class name from the merged manifest.
-keep class com.google.mlkit.** implements com.google.firebase.components.ComponentRegistrar { public <init>(); }
