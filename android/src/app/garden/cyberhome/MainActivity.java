package app.garden.cyberhome;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public final class MainActivity extends Activity {
    private static final String DEFAULT_SERVER = "https://cyberhome.wuhuxiaoshu.com";
    private static final String SETTINGS_LINK = "cyberhome://server";
    private static final String OPEN_SHEET = "(function(){var sheet=document.getElementById('sheet');"
            + "if(!sheet||!sheet.open)return false;"
            + "sheet.dispatchEvent(new Event('cancel',{cancelable:true}));return true;})()";
    private static final String CONTENT_POLICY = "default-src 'self'; script-src 'self';"
            + " style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self';"
            + " connect-src 'self'; media-src 'self'; object-src 'none';"
            + " base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

    private SharedPreferences preferences;
    private volatile Uri server;
    private WebView webView;
    private boolean clearHistoryOnHome;

    @Override
    protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        preferences = getSharedPreferences("garden", MODE_PRIVATE);
        server = serverOrigin(preferences.getString("server", DEFAULT_SERVER));
        if (server == null) server = Uri.parse(DEFAULT_SERVER);

        FrameLayout container = new FrameLayout(this);
        container.setBackgroundColor(getColor(R.color.paper));

        webView = new WebView(this);
        webView.setBackgroundColor(getColor(R.color.paper));
        configureWebView();
        container.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(container);
        applyWindowInsets(container);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        openHome();
    }

    private void applyWindowInsets(FrameLayout container) {
        if (Build.VERSION.SDK_INT < 30) return;
        getWindow().setDecorFitsSystemWindows(false);
        WindowInsetsController controller = getWindow().getInsetsController();
        if (controller != null) {
            int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(lightBars, lightBars);
        }
        container.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Insets keyboard = insets.getInsets(WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, keyboard.bottom));
            return WindowInsets.CONSUMED;
        });
        container.requestApplyInsets();
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " CyberHomeAndroid/" + versionName());
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return true;
                Uri uri = request.getUrl();
                if (SETTINGS_LINK.equals(uri.toString())) {
                    showServerSettings();
                    return true;
                }
                if (sameOrigin(uri, server) && isHomePage(uri.getPath())) return false;
                openBrowserLink(uri);
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!"GET".equals(request.getMethod()) || !sameOrigin(request.getUrl(), server)) return null;
                return bundledResponse(request.getUrl().getPath());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Uri uri = Uri.parse(url);
                if (clearHistoryOnHome && sameOrigin(uri, server) && isHomePage(uri.getPath())) {
                    view.clearHistory();
                    clearHistoryOnHome = false;
                }
            }
        });
    }

    private String versionName() {
        try {
            String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            if (version != null) return version;
        } catch (PackageManager.NameNotFoundException ignored) {
            // The application normally always has its own package metadata.
        }
        return "0.0.0";
    }

    private static boolean isHomePage(String path) {
        return "/mobile/".equals(path) || "/mobile/index.html".equals(path) || "/mobile".equals(path);
    }

    private WebResourceResponse bundledResponse(String path) {
        if (path == null || !path.startsWith("/")) return null;
        String asset = isHomePage(path) ? "mobile/index.html" : path.substring(1);
        String mime;
        switch (asset) {
            case "mobile/index.html": mime = "text/html"; break;
            case "mobile/styles.css": mime = "text/css"; break;
            case "mobile/app.js":
            case "mobile/views.js":
            case "mobile/demo.js":
            case "companion/accounts-ui.mjs": mime = "text/javascript"; break;
            case "mobile/cover.webp": mime = "image/webp"; break;
            case "mobile/icon-192.png":
            case "mobile/icon-512.png": mime = "image/png"; break;
            case "mobile/manifest.webmanifest": mime = "application/manifest+json"; break;
            default: return null;
        }
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", CONTENT_POLICY);
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        String encoding = mime.startsWith("image/") ? null : "UTF-8";
        try {
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, getAssets().open(asset));
        } catch (IOException unavailable) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", headers, null);
        }
    }

    private static Uri serverOrigin(String value) {
        if (value == null) return null;
        try {
            URI uri = new URI(value.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            int port = uri.getPort();
            if (scheme == null || host == null || uri.getRawUserInfo() != null
                    || uri.getRawQuery() != null || uri.getRawFragment() != null
                    || !(uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath()))
                    || port == 0 || port > 65535) return null;
            scheme = scheme.toLowerCase(Locale.ROOT);
            host = host.toLowerCase(Locale.ROOT);
            boolean loopback = "localhost".equals(host) || "127.0.0.1".equals(host);
            if (!"https".equals(scheme) && !("http".equals(scheme) && loopback)) return null;
            if (("https".equals(scheme) && port == 443) || ("http".equals(scheme) && port == 80)) port = -1;
            return Uri.parse(new URI(scheme, null, host, port, null, null, null).toString());
        } catch (URISyntaxException error) {
            return null;
        }
    }

    private static boolean sameOrigin(Uri url, Uri origin) {
        return origin != null && url.getHost() != null && url.getUserInfo() == null
                && origin.getHost().equalsIgnoreCase(url.getHost()) && origin.getScheme().equals(url.getScheme())
                && effectivePort(url) == effectivePort(origin);
    }

    private static int effectivePort(Uri uri) {
        return uri.getPort() >= 0 ? uri.getPort() : "https".equals(uri.getScheme()) ? 443 : 80;
    }

    private void openHome() {
        clearHistoryOnHome = true;
        webView.stopLoading();
        webView.loadUrl(server + "/mobile/");
    }

    private void openBrowserLink(Uri uri) {
        if (!"https".equals(uri.getScheme()) && !"http".equals(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {
            Toast.makeText(this, "设备上没有可以打开此链接的浏览器。", Toast.LENGTH_SHORT).show();
        }
    }

    private void showServerSettings() {
        EditText address = new EditText(this);
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://");
        address.setText(server.toString());
        FrameLayout field = new FrameLayout(this);
        int margin = Math.round(24 * getResources().getDisplayMetrics().density);
        field.setPadding(margin, 0, margin, 0);
        field.addView(address);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("小花园服务器")
                .setMessage("两个人请连接同一个 HTTPS 服务。已登录的账号留在各自的服务器。")
                .setView(field)
                .setNegativeButton("取消", null)
                .setNeutralButton("恢复默认", null)
                .setPositiveButton("保存并连接", null)
                .create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(view -> address.setText(DEFAULT_SERVER));
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            Uri next = serverOrigin(address.getText().toString());
            if (next == null) {
                address.setError("请输入完整 HTTPS 服务器地址，无需填写页面路径。");
                return;
            }
            server = next;
            preferences.edit().putString("server", server.toString()).apply();
            dialog.dismiss();
            openHome();
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        navigateBack();
    }

    private void navigateBack() {
        if (webView == null) {
            finish();
            return;
        }
        webView.evaluateJavascript(OPEN_SHEET, handled -> {
            if (webView == null || "true".equals(handled)) return;
            if (webView.canGoBack()) webView.goBack();
            else finish();
        });
    }

    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
