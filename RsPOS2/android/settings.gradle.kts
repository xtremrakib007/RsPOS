// RsPOS for Android: a Trusted Web Activity around the RsPOS web POS (../).
// See ../PLAY_STORE.md. Build: gradle assembleRelease (or assembleDebug).
pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); mavenCentral() }
}
rootProject.name = "RsPOS-Android"
include(":app")
