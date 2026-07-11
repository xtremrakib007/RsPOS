# Prod flavor Firebase config

Put your **production** Firebase project's `google-services.json` in this folder
(`app/src/prod/google-services.json`). The Google Services Gradle plugin picks it up
automatically for any `prod*` build variant because the file lives under the flavor's
source set.

It's gitignored — this README is just a placeholder so the folder exists in the repo.

## Getting the file
1. Firebase Console → your **production** project → ⚙️ Project settings.
2. Under "Your apps", add/select the Android app with package name `com.rspos`
   (the `prod` flavor has no applicationIdSuffix, so it's the bare package name).
3. Download `google-services.json` and drop it here.
