allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
// The Flutter Gradle plugin hardcodes flutter.ndkVersion = "28.2.13676358"
// and plugin projects (e.g. :jni) inherit it, but that NDK download fails
// on this network (connection reset at ~29%). NDK r27 is already installed
// locally, so pin every Android subproject to it. This only touches the
// extension property via reflection to avoid depending on AGP classes
// being visible to this root script. Registration happens before the
// evaluationDependsOn(":app") below, and projects that are already
// evaluated (":app" is forced early) are pinned immediately.
fun Project.pinNdkVersionAfterEvaluate() {
    val applyPin = {
        val androidExt = extensions.findByName("android")
        if (androidExt != null) {
            try {
                androidExt.javaClass
                    .getMethod("setNdkVersion", String::class.java)
                    .invoke(androidExt, "27.0.12077973")
            } catch (_: Exception) {
                // No setter on this extension type; the :app module pins
                // its own ndkVersion in android/app/build.gradle.kts.
            }
        }
    }
    if (state.executed) {
        applyPin()
    } else {
        afterEvaluate { applyPin() }
    }
}

subprojects {
    val subproject = project
    plugins.withId("com.android.library") {
        subproject.pinNdkVersionAfterEvaluate()
    }
    plugins.withId("com.android.application") {
        subproject.pinNdkVersionAfterEvaluate()
    }
}

subprojects {
    project.evaluationDependsOn(":app")
}


tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
