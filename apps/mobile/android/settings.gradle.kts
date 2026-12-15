pluginManagement {
    val flutterSdkPath =
        run {
            val properties = java.util.Properties()
            file("local.properties").inputStream().use { properties.load(it) }
            val flutterSdkPath = properties.getProperty("flutter.sdk")
            require(flutterSdkPath != null) { "flutter.sdk not set in local.properties" }
            flutterSdkPath
        }

    includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")

    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    id("dev.flutter.flutter-plugin-loader") version "1.0.0"
    id("com.android.application") version "9.1.0" apply false
    id("org.jetbrains.kotlin.android") version "2.4.0" apply false
}

include(":app")

// NDK pin (see android/build.gradle.kts): the Flutter Gradle plugin
// hardcodes flutter.ndkVersion = "28.2.13676358" and plugin projects
// inherit it, but that NDK download fails on this network (connection
// reset) leaving an incomplete stub that AGP rejects. NDK r27 is
// already installed locally. This evaluation listener is registered
// from settings (before any project evaluates), so its afterEvaluate
// runs before AGP's own after-evaluate callbacks read the version.
gradle.addProjectEvaluationListener(
    object : org.gradle.api.ProjectEvaluationListener {
        override fun beforeEvaluate(project: org.gradle.api.Project) {}

        override fun afterEvaluate(
            project: org.gradle.api.Project,
            state: org.gradle.api.ProjectState,
        ) {
            val androidExt = project.extensions.findByName("android") ?: return
            try {
                androidExt.javaClass
                    .getMethod("setNdkVersion", String::class.java)
                    .invoke(androidExt, "27.0.12077973")
            } catch (_: Exception) {
                // Not an Android project, or no setter: the :app module
                // pins its own ndkVersion in android/app/build.gradle.kts.
            }
        }
    },
)
