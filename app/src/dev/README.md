# Dev flavor Firebase config

Put your **development** Firebase project's `google-services.json` in this folder
(`app/src/dev/google-services.json`). The Google Services Gradle plugin picks it up
automatically for any `dev*` build variant because the file lives under the flavor's
source set.

It's gitignored — this README is just a placeholder so the folder exists in the repo.

## Getting the file
1. Firebase Console → your **dev** project → ⚙️ Project settings.
2. Under "Your apps", add/select the Android app with package name `com.rspos.dev`
   (note the `.dev` applicationIdSuffix from the `dev` flavor).
3. Download `google-services.json` and drop it here.
