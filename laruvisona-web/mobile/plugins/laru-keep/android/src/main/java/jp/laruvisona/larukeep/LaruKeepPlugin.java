package jp.laruvisona.larukeep;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONObject;

/*
  「この端末に保存する」（Android）：ログインのメールアドレスとパスワードを、この端末に 1 組だけ置く。2026-12-25
  iOS（ios/Sources/LaruKeepPlugin）と同じ約束：
  - 取り出すときは、かならず本人を確かめる（指紋・顔。Android 11 からは、画面ロックの PIN・パターン・パスワードでもよい）。
    確かめるのは Android Keystore の側（鍵が「使うたびに本人の確かめが要る」）で、アプリの側の確かめだけに頼らない
  - この端末だけ。鍵は Keystore から出ないので、バックアップで別の端末へ移っても開けない（「もう無い」として片付ける）
  - 置くときは、本人の確かめを出さない（公開鍵で包む）。取り出すときだけ、秘密鍵を本人の確かめのあとで使う
  - パスワードは、記録（ログ）にも、エラーの文にも出さない

  形：中身（JSON）を、その場で作った AES-256-GCM の鍵で包み、その鍵を RSA-OAEP の公開鍵で包む。包んだものは、アプリの中の設定（laru_keep）に置く
*/
@CapacitorPlugin(name = "LaruKeep")
public class LaruKeepPlugin extends Plugin {

    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "jp.laruvisona.laru.saved-login";
    private static final String PREFS = "laru_keep";
    private static final String RSA = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    private static final String AES = "AES/GCM/NoPadding";
    // Keystore の RSA-OAEP は、MGF1 に SHA-1 を使う。公開鍵の側も、同じ形にそろえる
    private static final OAEPParameterSpec OAEP = new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }

    /** 本人の確かめに使えるもの。Android 11 からは、画面ロック（PIN・パターン・パスワード）でもよい。それより前は、指紋などの強い生体認証だけ */
    private int authenticators() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? (Authenticators.BIOMETRIC_STRONG | Authenticators.DEVICE_CREDENTIAL)
            : Authenticators.BIOMETRIC_STRONG;
    }

    /** other：指紋・顔などの生体認証／passcode：画面ロックだけ／none：使えない（画面ロックを設定していない など） */
    private String kind() {
        BiometricManager manager = BiometricManager.from(getContext());
        if (manager.canAuthenticate(Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS) return "other";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            && manager.canAuthenticate(Authenticators.DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS) return "passcode";
        return "none";
    }

    @PluginMethod
    public void info(PluginCall call) {
        String kind = kind();
        JSObject out = new JSObject();
        out.put("available", !"none".equals(kind));
        out.put("kind", kind);
        call.resolve(out);
    }

    @PluginMethod
    public void save(PluginCall call) {
        final String account = call.getString("account");
        final String secret = call.getString("secret");
        if (account == null || account.isEmpty() || secret == null || secret.isEmpty()) {
            call.reject("invalid", "INVALID");
            return;
        }
        if ("none".equals(kind())) {
            call.reject("unavailable", "UNAVAILABLE");
            return;
        }
        worker.execute(() -> {
            byte[] key = new byte[32];
            try {
                clear();
                PublicKey publicKey = newKey();
                byte[] iv = new byte[12];
                SecureRandom random = new SecureRandom();
                random.nextBytes(key);
                random.nextBytes(iv);
                JSONObject body = new JSONObject();
                body.put("account", account);
                body.put("secret", secret);
                Cipher aes = Cipher.getInstance(AES);
                aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
                byte[] data = aes.doFinal(body.toString().getBytes(StandardCharsets.UTF_8));
                Cipher rsa = Cipher.getInstance(RSA);
                rsa.init(Cipher.ENCRYPT_MODE, publicKey, OAEP);
                byte[] wrapped = rsa.doFinal(key);
                boolean written = prefs().edit()
                    .putString("k", encode(wrapped)).putString("i", encode(iv)).putString("d", encode(data))
                    .commit();
                if (!written) {
                    clear();
                    call.reject("not saved", "NOT_SAVED");
                    return;
                }
                call.resolve();
            } catch (Exception e) {
                clear();
                call.reject("not saved", "NOT_SAVED");
            } finally {
                Arrays.fill(key, (byte) 0);
            }
        });
    }

    /** 本人を確かめてから取り出す。reason：確かめの画面に出る文 */
    @PluginMethod
    public void read(PluginCall call) {
        final String reason = call.getString("reason", "ログインの情報を使うため");
        SharedPreferences stored = prefs();
        final String wrapped = stored.getString("k", null);
        final String iv = stored.getString("i", null);
        final String data = stored.getString("d", null);
        if (wrapped == null || iv == null || data == null) {
            call.reject("not found", "NOT_FOUND");
            return;
        }
        worker.execute(() -> {
            final Cipher rsa;
            try {
                KeyStore store = KeyStore.getInstance(STORE);
                store.load(null);
                PrivateKey privateKey = (PrivateKey) store.getKey(ALIAS, null);
                if (privateKey == null) {
                    // 包んだものだけが残っている（別の端末から戻したバックアップ など）。もう開けないので片付ける
                    clear();
                    call.reject("not found", "NOT_FOUND");
                    return;
                }
                rsa = Cipher.getInstance(RSA);
                rsa.init(Cipher.DECRYPT_MODE, privateKey, OAEP);
            } catch (KeyPermanentlyInvalidatedException e) {
                // 画面ロックを外した・指紋を登録し直した：Android が鍵を無効にした
                clear();
                call.reject("not found", "NOT_FOUND");
                return;
            } catch (Exception e) {
                call.reject("failed", "FAILED");
                return;
            }
            final FragmentActivity activity = getActivity();
            if (activity == null) {
                call.reject("failed", "FAILED");
                return;
            }
            activity.runOnUiThread(() -> prompt(call, activity, rsa, reason, wrapped, iv, data));
        });
    }

    private void prompt(final PluginCall call, FragmentActivity activity, Cipher rsa, String reason, final String wrapped, final String iv, final String data) {
        try {
            BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle("LARU にログイン")
                .setSubtitle(reason)
                .setConfirmationRequired(false)
                .setAllowedAuthenticators(authenticators());
            // 画面ロックでも確かめられるとき（Android 11 から）は、「キャンセル」のボタンを付けられない（Android の決まり）
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) info.setNegativeButtonText("キャンセル");
            final boolean[] answered = { false };
            BiometricPrompt biometric = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    if (answered[0]) return;
                    answered[0] = true;
                    BiometricPrompt.CryptoObject crypto = result.getCryptoObject();
                    final Cipher cipher = crypto == null ? null : crypto.getCipher();
                    if (cipher == null) {
                        call.reject("failed", "FAILED");
                        return;
                    }
                    worker.execute(() -> open(call, cipher, wrapped, iv, data));
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence message) {
                    if (answered[0]) return;
                    answered[0] = true;
                    boolean canceled = code == BiometricPrompt.ERROR_USER_CANCELED
                        || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                        || code == BiometricPrompt.ERROR_CANCELED;
                    if (canceled) call.reject("canceled", "CANCELED"); else call.reject("failed", "FAILED");
                }
                // onAuthenticationFailed（指が合わなかった など）：確かめの画面は出たまま。ここでは何もしない
            });
            biometric.authenticate(info.build(), new BiometricPrompt.CryptoObject(rsa));
        } catch (Exception e) {
            call.reject("failed", "FAILED");
        }
    }

    private void open(PluginCall call, Cipher rsa, String wrapped, String iv, String data) {
        byte[] key = null;
        try {
            key = rsa.doFinal(decode(wrapped));
            Cipher aes = Cipher.getInstance(AES);
            aes.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, decode(iv)));
            JSONObject body = new JSONObject(new String(aes.doFinal(decode(data)), StandardCharsets.UTF_8));
            JSObject out = new JSObject();
            out.put("account", body.getString("account"));
            out.put("secret", body.getString("secret"));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("failed", "FAILED");
        } finally {
            if (key != null) Arrays.fill(key, (byte) 0);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        worker.execute(() -> {
            clear();
            call.resolve();
        });
    }

    /** 新しい鍵の組を作って、包むほう（公開鍵）を返す。開けるほう（秘密鍵）は Keystore から出ない・使うたびに本人の確かめが要る */
    private PublicKey newKey() throws Exception {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, STORE);
        generator.initialize(spec.build());
        PublicKey publicKey = generator.generateKeyPair().getPublic();
        // Keystore から出した公開鍵は、そのままだと「本人の確かめが要る鍵」として扱われる端末がある。写しを作って使う
        return KeyFactory.getInstance(publicKey.getAlgorithm()).generatePublic(new X509EncodedKeySpec(publicKey.getEncoded()));
    }

    private void clear() {
        try {
            KeyStore store = KeyStore.getInstance(STORE);
            store.load(null);
            if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS);
        } catch (Exception e) {
            // 鍵が無い・読めないときも、包んだものは消す
        }
        prefs().edit().clear().commit();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String encode(byte[] value) {
        return Base64.encodeToString(value, Base64.NO_WRAP);
    }

    private static byte[] decode(String value) {
        return Base64.decode(value, Base64.NO_WRAP);
    }
}
