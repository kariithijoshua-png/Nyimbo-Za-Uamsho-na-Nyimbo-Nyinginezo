package com.nyimbozauamsho.app;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends AppCompatActivity {
    private static final String LOCAL_AUDIO_PREFIX = "/local-audio/";
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    private WebView webView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService downloadExecutor = Executors.newFixedThreadPool(2);
    private final ConcurrentHashMap<String, Boolean> inFlight = new ConcurrentHashMap<>();
    private MediaPlayer mediaPlayer;
    private String playingKey = "";
    private boolean nativeWantPlay = false;
    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            MediaPlayer player = mediaPlayer;
            if (player == null) return;
            try {
                if (player.isPlaying()) {
                    notifyJs("window.onNativeAudioTime && window.onNativeAudioTime("
                            + player.getCurrentPosition() + "," + Math.max(0, player.getDuration()) + ")");
                    mainHandler.postDelayed(this, 250);
                }
            } catch (Exception ignored) {
            }
        }
    };

    public class WebAppInterface {
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    finishAffinity();
                }
            });
        }

        @JavascriptInterface
        public void setThemeColor(final String color) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyThemeColor(color);
                }
            });
        }

        @JavascriptInterface
        public boolean hasNativeAudio() {
            return true;
        }

        @JavascriptInterface
        public boolean hasAudio(String key) {
            File file = audioFile(key);
            return file.isFile() && file.length() >= 1024;
        }

        @JavascriptInterface
        public String audioUrl(String key) {
            if (!hasAudio(key)) return "";
            return "https://" + ASSET_HOST + LOCAL_AUDIO_PREFIX + safeKey(key) + ".mp3";
        }

        @JavascriptInterface
        public boolean playAudio(final String key) {
            if (key == null || key.length() == 0) return false;
            final File file = audioFile(key);
            if (!file.isFile() || file.length() < 1024) return false;
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    startNativePlayback(key, file);
                }
            });
            return true;
        }

        @JavascriptInterface
        public void pauseAudio() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    nativeWantPlay = false;
                    if (mediaPlayer != null) {
                        try { mediaPlayer.pause(); } catch (Exception ignored) {}
                    }
                    notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"paused\")");
                }
            });
        }

        @JavascriptInterface
        public void resumeAudio() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    nativeWantPlay = true;
                    if (mediaPlayer != null) {
                        try {
                            mediaPlayer.start();
                            notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"playing\")");
                            mainHandler.removeCallbacks(progressTicker);
                            mainHandler.post(progressTicker);
                        } catch (Exception ignored) {}
                    }
                }
            });
        }

        @JavascriptInterface
        public void stopAudio() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    stopNativePlayback();
                }
            });
        }

        @JavascriptInterface
        public void seekAudio(final int millis) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    if (mediaPlayer == null) return;
                    try {
                        int duration = mediaPlayer.getDuration();
                        int pos = Math.max(0, millis);
                        if (duration > 0) pos = Math.min(pos, duration);
                        mediaPlayer.seekTo(pos);
                        notifyJs("window.onNativeAudioTime && window.onNativeAudioTime("
                                + pos + "," + Math.max(0, duration) + ")");
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean isAudioPlaying() {
            try {
                return mediaPlayer != null && mediaPlayer.isPlaying();
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void downloadAudio(final String fileId, final String key, final String number) {
            if (fileId == null || fileId.length() == 0 || key == null || key.length() == 0) {
                notifyDownloadDone(number, false, "");
                return;
            }
            if (hasAudio(key)) {
                notifyDownloadDone(number, true, audioUrl(key));
                return;
            }
            if (inFlight.putIfAbsent(key, Boolean.TRUE) != null) {
                return;
            }
            downloadExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        File dest = downloadDriveFile(fileId, key, number);
                        boolean ok = dest != null && dest.isFile() && dest.length() >= 1024;
                        notifyDownloadDone(number, ok, ok ? audioUrl(key) : "");
                    } catch (Exception e) {
                        notifyDownloadDone(number, false, "");
                    } finally {
                        inFlight.remove(key);
                    }
                }
            });
        }
    }

    private void applyThemeColor(String color) {
        int parsed = Color.parseColor("#5C6BC0");
        try {
            parsed = Color.parseColor(color);
        } catch (Exception ignored) {
        }
        Window window = getWindow();
        window.setStatusBarColor(parsed);
        window.setNavigationBarColor(parsed);
    }

    private File audioDir() {
        File dir = new File(getFilesDir(), "audio");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private String safeKey(String key) {
        if (key == null) return "unknown";
        return key.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private File audioFile(String key) {
        return new File(audioDir(), safeKey(key) + ".mp3");
    }

    private File audioPartFile(String key) {
        return new File(audioDir(), safeKey(key) + ".mp3.part");
    }

    private void startNativePlayback(String key, File file) {
        nativeWantPlay = true;
        if (mediaPlayer != null && key.equals(playingKey)) {
            try {
                mediaPlayer.start();
                notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"playing\")");
                mainHandler.removeCallbacks(progressTicker);
                mainHandler.post(progressTicker);
                return;
            } catch (Exception ignored) {
                releaseMediaPlayer();
            }
        }
        releaseMediaPlayer();
        playingKey = key;
        mediaPlayer = new MediaPlayer();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                mediaPlayer.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build());
            } else {
                mediaPlayer.setAudioStreamType(AudioManager.STREAM_MUSIC);
            }
            mediaPlayer.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mediaPlayer.setDataSource(file.getAbsolutePath());
            mediaPlayer.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override
                public void onPrepared(MediaPlayer mp) {
                    if (!nativeWantPlay) return;
                    try {
                        mp.start();
                        notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"playing\")");
                        notifyJs("window.onNativeAudioTime && window.onNativeAudioTime(0," + Math.max(0, mp.getDuration()) + ")");
                        mainHandler.removeCallbacks(progressTicker);
                        mainHandler.post(progressTicker);
                    } catch (Exception ignored) {
                    }
                }
            });
            mediaPlayer.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override
                public void onCompletion(MediaPlayer mp) {
                    nativeWantPlay = false;
                    mainHandler.removeCallbacks(progressTicker);
                    try { mp.seekTo(0); } catch (Exception ignored) {}
                    notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"ended\")");
                    notifyJs("window.onNativeAudioTime && window.onNativeAudioTime(0," + Math.max(0, mp.getDuration()) + ")");
                }
            });
            mediaPlayer.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override
                public boolean onError(MediaPlayer mp, int what, int extra) {
                    notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"error\")");
                    return true;
                }
            });
            mediaPlayer.prepareAsync();
        } catch (Exception e) {
            releaseMediaPlayer();
            notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"error\")");
        }
    }

    private void stopNativePlayback() {
        nativeWantPlay = false;
        mainHandler.removeCallbacks(progressTicker);
        if (mediaPlayer != null) {
            try { mediaPlayer.pause(); } catch (Exception ignored) {}
            try { mediaPlayer.seekTo(0); } catch (Exception ignored) {}
        }
        notifyJs("window.onNativeAudioState && window.onNativeAudioState(\"stopped\")");
    }

    private void releaseMediaPlayer() {
        mainHandler.removeCallbacks(progressTicker);
        if (mediaPlayer != null) {
            try { mediaPlayer.reset(); } catch (Exception ignored) {}
            try { mediaPlayer.release(); } catch (Exception ignored) {}
            mediaPlayer = null;
        }
        playingKey = "";
    }

    private void notifyJs(final String script) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(script, null);
                }
            }
        });
    }

    private String jsString(String value) {
        if (value == null) return "\"\"";
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\"";
    }

    private void notifyDownloadProgress(String number, int percent) {
        notifyJs("window.onNativeAudioProgress && window.onNativeAudioProgress("
                + jsString(number) + "," + percent + ")");
    }

    private void notifyDownloadDone(String number, boolean ok, String url) {
        notifyJs("window.onNativeAudioDone && window.onNativeAudioDone("
                + jsString(number) + "," + (ok ? "true" : "false") + "," + jsString(url) + ")");
    }

    private File downloadDriveFile(String fileId, String key, String number) throws Exception {
        String[] urls = new String[] {
                "https://drive.usercontent.google.com/download?id=" + fileId + "&export=download&confirm=t",
                "https://drive.google.com/uc?export=download&id=" + fileId + "&confirm=t",
                "https://drive.google.com/uc?id=" + fileId + "&export=download"
        };
        File dest = audioFile(key);
        File part = audioPartFile(key);
        for (int i = 0; i < urls.length; i++) {
            File result = downloadUrlToFile(urls[i], fileId, key, number, dest, part, 0);
            if (result != null) return result;
        }
        return null;
    }

    private File downloadUrlToFile(String startUrl, String fileId, String key, String number,
                                   File dest, File part, int depth) throws Exception {
        if (depth > 6) return null;
        HttpURLConnection conn = null;
        InputStream raw = null;
        try {
            URL url = new URL(startUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
            conn.setDoInput(true);
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String location = conn.getHeaderField("Location");
                if (location != null && location.length() > 0) {
                    return downloadUrlToFile(resolveUrl(startUrl, location), fileId, key, number, dest, part, depth + 1);
                }
            }
            if (code < 200 || code >= 300) return null;

            String contentType = String.valueOf(conn.getContentType()).toLowerCase(Locale.US);
            long contentLength = conn.getContentLength();
            raw = new BufferedInputStream(conn.getInputStream());

            if (contentType.contains("text/html") || contentType.contains("text/plain")) {
                byte[] htmlBytes = readLimited(raw, 512 * 1024);
                String html = new String(htmlBytes, StandardCharsets.UTF_8);
                String next = extractDriveDownloadUrl(html, fileId);
                if (next != null && !next.equals(startUrl)) {
                    return downloadUrlToFile(next, fileId, key, number, dest, part, depth + 1);
                }
                return null;
            }

            FileOutputStream out = new FileOutputStream(part);
            byte[] buf = new byte[16384];
            long loaded = 0;
            int n;
            int lastPct = -1;
            try {
                while ((n = raw.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    loaded += n;
                    if (contentLength > 0) {
                        int pct = (int) Math.min(99, (loaded * 100) / contentLength);
                        if (pct != lastPct && (pct == 0 || pct == 99 || pct - lastPct >= 2)) {
                            lastPct = pct;
                            notifyDownloadProgress(number, pct);
                        }
                    }
                }
                out.flush();
            } finally {
                try { out.close(); } catch (Exception ignored) {}
            }

            if (loaded < 1024) {
                return null;
            }
            if (dest.exists()) {
                dest.delete();
            }
            if (!part.renameTo(dest)) {
                copyFile(part, dest);
            }
            notifyDownloadProgress(number, 100);
            return dest;
        } finally {
            if (raw != null) {
                try { raw.close(); } catch (Exception ignored) {}
            }
            if (conn != null) conn.disconnect();
        }
    }

    private void copyFile(File from, File to) throws Exception {
        FileInputStream in = new FileInputStream(from);
        FileOutputStream out = new FileOutputStream(to);
        try {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        } finally {
            try { in.close(); } catch (Exception ignored) {}
            try { out.close(); } catch (Exception ignored) {}
        }
    }

    private byte[] readLimited(InputStream in, int max) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int total = 0;
        int n;
        while (total < max && (n = in.read(buf, 0, Math.min(buf.length, max - total))) != -1) {
            out.write(buf, 0, n);
            total += n;
        }
        return out.toByteArray();
    }

    private String resolveUrl(String base, String location) throws Exception {
        if (location.startsWith("http://") || location.startsWith("https://")) return location;
        return new URL(new URL(base), location).toString();
    }

    private String extractDriveDownloadUrl(String html, String fileId) {
        Matcher href = Pattern.compile("href=\"((?:https://drive\\.usercontent\\.google\\.com)?/?(?:uc|download)[^\"]+)\"").matcher(html);
        if (href.find()) {
            String found = href.group(1).replace("&amp;", "&");
            if (found.startsWith("http")) return found;
            if (found.startsWith("/uc")) return "https://drive.google.com" + found;
            if (found.startsWith("/download")) return "https://drive.usercontent.google.com" + found;
        }
        Matcher confirm = Pattern.compile("confirm=([0-9A-Za-z_-]+)").matcher(html);
        String token = null;
        if (confirm.find()) token = confirm.group(1);
        Matcher uuid = Pattern.compile("name=\"uuid\"\\s+value=\"([^\"]+)\"").matcher(html);
        String uuidVal = uuid.find() ? uuid.group(1) : null;
        Matcher formConfirm = Pattern.compile("name=\"confirm\"\\s+value=\"([^\"]+)\"").matcher(html);
        if (formConfirm.find()) token = formConfirm.group(1);
        if (token != null && token.length() > 0) {
            String next = "https://drive.usercontent.google.com/download?id=" + fileId
                    + "&export=download&confirm=" + token;
            if (uuidVal != null) next += "&uuid=" + uuidVal;
            return next;
        }
        Matcher direct = Pattern.compile("https://drive\\.usercontent\\.google\\.com/download\\?[^\"'\\s<>]+").matcher(html);
        if (direct.find()) {
            return direct.group().replace("&amp;", "&");
        }
        return null;
    }

    private WebResourceResponse serveLocalAudio(Uri uri) {
        return serveLocalAudio(uri, null);
    }

    private WebResourceResponse serveLocalAudio(Uri uri, String rangeHeader) {
        if (uri == null) return null;
        if (!ASSET_HOST.equals(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null || !path.startsWith(LOCAL_AUDIO_PREFIX)) return null;
        String name = path.substring(LOCAL_AUDIO_PREFIX.length());
        if (name.contains("..") || name.contains("/")) return null;
        File file = new File(audioDir(), name);
        if (!file.isFile()) return null;
        try {
            long fileLength = file.length();
            long start = 0;
            long end = fileLength > 0 ? fileLength - 1 : 0;
            int status = 200;
            String reason = "OK";
            if (rangeHeader != null && rangeHeader.startsWith("bytes=") && fileLength > 0) {
                String spec = rangeHeader.substring(6).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String startStr = spec.substring(0, dash).trim();
                    String endStr = spec.substring(dash + 1).trim();
                    if (startStr.length() > 0) start = Long.parseLong(startStr);
                    if (endStr.length() > 0) end = Long.parseLong(endStr);
                    else end = fileLength - 1;
                    if (start < 0) start = 0;
                    if (end >= fileLength) end = fileLength - 1;
                    if (start > end) start = 0;
                    status = 206;
                    reason = "Partial Content";
                }
            }
            long contentLength = fileLength == 0 ? 0 : (end - start + 1);
            FileInputStream fis = new FileInputStream(file);
            if (start > 0) {
                long skipped = 0;
                while (skipped < start) {
                    long n = fis.skip(start - skipped);
                    if (n <= 0) break;
                    skipped += n;
                }
            }
            InputStream body = contentLength < fileLength
                    ? new LimitedInputStream(fis, contentLength)
                    : fis;
            String mime = "audio/mpeg";
            String ext = MimeTypeMap.getFileExtensionFromUrl(name);
            if (ext != null) {
                String mapped = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mapped != null) mime = mapped;
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", "*");
            headers.put("Accept-Ranges", "bytes");
            headers.put("Cache-Control", "no-cache");
            headers.put("Content-Length", String.valueOf(contentLength));
            if (status == 206) {
                headers.put("Content-Range", "bytes " + start + "-" + end + "/" + fileLength);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                return new WebResourceResponse(mime, null, status, reason, headers, body);
            }
            return new WebResourceResponse(mime, null, body);
        } catch (Exception e) {
            return null;
        }
    }

    private static class LimitedInputStream extends InputStream {
        private final InputStream in;
        private long remaining;

        LimitedInputStream(InputStream in, long remaining) {
            this.in = in;
            this.remaining = remaining;
        }

        @Override
        public int read() throws java.io.IOException {
            if (remaining <= 0) return -1;
            int b = in.read();
            if (b >= 0) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws java.io.IOException {
            if (remaining <= 0) return -1;
            int n = in.read(b, off, (int) Math.min(len, remaining));
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public long skip(long n) throws java.io.IOException {
            if (n <= 0 || remaining <= 0) return 0;
            long skipped = in.skip(Math.min(n, remaining));
            remaining -= skipped;
            return skipped;
        }

        @Override
        public int available() throws java.io.IOException {
            return (int) Math.min(in.available(), remaining);
        }

        @Override
        public void close() throws java.io.IOException {
            in.close();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSplashScreen().setOnExitAnimationListener(new android.window.SplashScreen.OnExitAnimationListener() {
                @Override
                public void onSplashScreenExit(android.window.SplashScreenView view) {
                    view.remove();
                }
            });
        }
        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#5C6BC0"));
        window.setNavigationBarColor(Color.parseColor("#5C6BC0"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            View decor = window.getDecorView();
            decor.setSystemUiVisibility(0);
        }

        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#5C6BC0"));
        webView.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return true;
            }
        });
        webView.setLongClickable(false);
        webView.setHapticFeedbackEnabled(false);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setSupportZoom(false);
        settings.setTextZoom(100);
        settings.setMediaPlaybackRequiresUserGesture(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.addJavascriptInterface(new WebAppInterface(), "AndroidBridge");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClientCompat() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String range = null;
                Map<String, String> reqHeaders = request.getRequestHeaders();
                if (reqHeaders != null) {
                    range = reqHeaders.get("Range");
                    if (range == null) range = reqHeaders.get("range");
                }
                WebResourceResponse local = serveLocalAudio(request.getUrl(), range);
                if (local != null) return local;
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
                WebResourceResponse local = serveLocalAudio(Uri.parse(url));
                if (local != null) return local;
                return assetLoader.shouldInterceptRequest(Uri.parse(url));
            }
        });
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "(function(){ if (window.handleAndroidBack) { return window.handleAndroidBack(); } return false; })()",
                            null
                    );
                }
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (mediaPlayer != null && nativeWantPlay) {
            try { mediaPlayer.start(); } catch (Exception ignored) {}
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (nativeWantPlay && mediaPlayer != null) {
            try {
                mediaPlayer.start();
                mainHandler.removeCallbacks(progressTicker);
                mainHandler.post(progressTicker);
            } catch (Exception ignored) {}
        }
    }

    @Override
    protected void onDestroy() {
        nativeWantPlay = false;
        releaseMediaPlayer();
        downloadExecutor.shutdownNow();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
