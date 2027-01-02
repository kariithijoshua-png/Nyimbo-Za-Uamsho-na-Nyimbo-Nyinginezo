# Nyimbo za Uamsho & other songs

Combined Android songbook with three books:

- Nyimbo za Uamsho (175 songs)
- Nyimbo Za Injili (213 songs)
- Songs of worship (222 songs)

## Features

- Nyimbo za Uamsho splash screen, then the searchable Uamsho title list
- Shared sidebar with the three books and one settings page
- Shared font size (default 16sp) and page transition for all books
- Each book keeps its original interface colors
- Searchable title lists for every book
- Download and play Nyimbo za Uamsho audio, with seek/skip on the player
- Flip, slide, and fade page transitions

## Requirements

- JDK 17
- Android SDK (compileSdk 34)

## Build

```bash
# Copy the SDK path example, then set sdk.dir to your Android SDK
cp local.properties.example local.properties

# Build the debug APK
./gradlew assembleDebug
```

The APK is written to:

```text
app/build/outputs/apk/debug/NyimboZaUamshoAndOtherSongs.apk
```

## GitHub

This repository includes a GitHub Actions workflow at `.github/workflows/android.yml`. Pushing to `main` or `master` builds the debug APK and uploads it as an artifact.

## Web preview

Open `app/src/main/assets/www/index.html` in a browser, or serve that folder:

```bash
python3 -m http.server 8080 --directory app/src/main/assets/www
```
