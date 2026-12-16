package jp.laruvisona.larustore;

import android.content.Intent;
import android.net.Uri;
import com.android.billingclient.api.AccountIdentifiers;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/*
  LARU アプリのアプリ内課金（Google Play Billing Library 8）。2026-12-16
  - 買うときは、HP のサーバーが返した会社×人の札（account_token）を obfuscatedAccountId に付ける
  - 確認（acknowledge）と消費（consume）は HP のサーバーが行う（ここでは行わない。受け取れたものだけを確定させるため）
  - 同じサービスの中でプランを替えるときは、前の購入トークンを渡して置き換える（時間で按分）
*/
@CapacitorPlugin(name = "LaruStore")
public class LaruStorePlugin extends Plugin implements PurchasesUpdatedListener {

    private BillingClient client;
    private final Map<String, ProductDetails> details = new HashMap<>();
    private String purchaseCallId = null;

    @Override
    public void load() {
        client = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build();
    }

    @Override
    protected void handleOnDestroy() {
        if (client != null) client.endConnection();
    }

    private interface Next {
        void run();
    }

    private void ready(PluginCall call, Next next) {
        if (client.isReady()) {
            next.run();
            return;
        }
        client.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(BillingResult r) {
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) next.run();
                else call.reject("Google Play の課金を使えません", "billing_unavailable_" + r.getResponseCode());
            }

            @Override
            public void onBillingServiceDisconnected() {}
        });
    }

    /* ── 商品 ── */

    @PluginMethod
    public void products(PluginCall call) {
        JSArray ids = call.getArray("ids", new JSArray());
        String type = "inapp".equals(call.getString("kind")) ? BillingClient.ProductType.INAPP : BillingClient.ProductType.SUBS;
        List<QueryProductDetailsParams.Product> list = new ArrayList<>();
        for (int i = 0; i < ids.length(); i++) {
            String id = ids.optString(i, "");
            if (!id.isEmpty()) list.add(QueryProductDetailsParams.Product.newBuilder().setProductId(id).setProductType(type).build());
        }
        if (list.isEmpty()) {
            JSObject o = new JSObject();
            o.put("products", new JSArray());
            call.resolve(o);
            return;
        }
        ready(call, () -> client.queryProductDetailsAsync(
            QueryProductDetailsParams.newBuilder().setProductList(list).build(),
            (r, result) -> {
                if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    call.reject("ストアの商品を読めませんでした", "products_failed_" + r.getResponseCode());
                    return;
                }
                JSArray out = new JSArray();
                for (ProductDetails d : result.getProductDetailsList()) {
                    details.put(d.getProductId(), d);
                    out.put(describe(d));
                }
                JSObject o = new JSObject();
                o.put("products", out);
                call.resolve(o);
            }
        ));
    }

    /* ── 購入 ── */

    @PluginMethod
    public void purchase(PluginCall call) {
        String id = call.getString("productId");
        String token = call.getString("accountToken");
        if (id == null || token == null || token.isEmpty()) {
            call.reject("購入の準備ができていません", "invalid_request");
            return;
        }
        if (purchaseCallId != null) {
            call.reject("ほかの購入の途中です", "busy");
            return;
        }
        ready(call, () -> {
            ProductDetails d = details.get(id);
            if (d == null) {
                call.reject("この商品はいま買えません", "product_not_found");
                return;
            }
            BillingFlowParams.ProductDetailsParams.Builder pd = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(d);
            if (BillingClient.ProductType.SUBS.equals(d.getProductType())) {
                ProductDetails.SubscriptionOfferDetails base = baseOffer(d);
                if (base == null) {
                    call.reject("この商品はいま買えません", "offer_not_found");
                    return;
                }
                pd.setOfferToken(base.getOfferToken());
            }
            BillingFlowParams.Builder b = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(Collections.singletonList(pd.build()))
                .setObfuscatedAccountId(token);
            String old = call.getString("oldPurchaseToken");
            if (old != null && !old.isEmpty()) {
                b.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder()
                    .setOldPurchaseToken(old)
                    .setSubscriptionReplacementMode(BillingFlowParams.SubscriptionUpdateParams.ReplacementMode.WITH_TIME_PRORATION)
                    .build());
            }
            BillingFlowParams params = b.build();
            getBridge().saveCall(call);
            purchaseCallId = call.getCallbackId();
            getActivity().runOnUiThread(() -> {
                BillingResult r = client.launchBillingFlow(getActivity(), params);
                int code = r.getResponseCode();
                if (code != BillingClient.BillingResponseCode.OK) {
                    purchaseCallId = null;
                    getBridge().releaseCall(call);
                    if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
                        JSObject o = new JSObject();
                        o.put("status", "cancelled");
                        call.resolve(o);
                    } else {
                        call.reject("購入を始められませんでした", "launch_failed_" + code);
                    }
                }
            });
        });
    }

    @Override
    public void onPurchasesUpdated(BillingResult r, List<Purchase> purchases) {
        PluginCall call = purchaseCallId != null ? getBridge().getSavedCall(purchaseCallId) : null;
        purchaseCallId = null;
        int code = r.getResponseCode();
        if (call != null) {
            JSObject o = new JSObject();
            if (code == BillingClient.BillingResponseCode.OK) {
                JSArray list = new JSArray();
                boolean pending = false;
                if (purchases != null) {
                    for (Purchase p : purchases) {
                        list.put(describe(p, null));
                        if (p.getPurchaseState() == Purchase.PurchaseState.PENDING) pending = true;
                    }
                }
                o.put("status", pending ? "pending" : "purchased");
                o.put("purchases", list);
                call.resolve(o);
            } else if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
                o.put("status", "cancelled");
                call.resolve(o);
            } else if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) {
                o.put("status", "owned");
                call.resolve(o);
            } else {
                call.reject("購入できませんでした", "purchase_failed_" + code);
            }
            getBridge().releaseCall(call);
            return;
        }
        // この画面で始めていない購入（保留が通った・ほかの経路）は、出来事として JS へ渡す
        if (code == BillingClient.BillingResponseCode.OK && purchases != null) {
            for (Purchase p : purchases) notifyListeners("purchase", describe(p, null), true);
        }
    }

    /** Google は HP のサーバーが確認・消費するので、ここでは何もしない（JS の形をそろえるため） */
    @PluginMethod
    public void finish(PluginCall call) {
        JSObject o = new JSObject();
        o.put("finished", true);
        call.resolve(o);
    }

    /** まだ確定していない購入（定期購入は未確認・消耗型は未消費） */
    @PluginMethod
    public void unfinished(PluginCall call) {
        queryAll(call, true, false);
    }

    /** この Google アカウントで今ある購入 */
    @PluginMethod
    public void entitlements(PluginCall call) {
        queryAll(call, false, false);
    }

    /** 購入の復元（Google は端末の購入をそのまま読む） */
    @PluginMethod
    public void sync(PluginCall call) {
        queryAll(call, false, true);
    }

    private void queryAll(PluginCall call, boolean onlyUnfinished, boolean sync) {
        ready(call, () -> client.queryPurchasesAsync(
            QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(),
            (r1, subs) -> {
                if (r1.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    call.reject("購入を読めませんでした", "query_failed_" + r1.getResponseCode());
                    return;
                }
                client.queryPurchasesAsync(
                    QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(),
                    (r2, inapp) -> {
                        if (r2.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                            call.reject("購入を読めませんでした", "query_failed_" + r2.getResponseCode());
                            return;
                        }
                        JSArray out = new JSArray();
                        for (Purchase p : subs) {
                            if (!onlyUnfinished || !p.isAcknowledged()) out.put(describe(p, "subs"));
                        }
                        // 消耗型は、HP のサーバーが消費するまで残る（残っている分は、まだ届けていない）
                        for (Purchase p : inapp) out.put(describe(p, "inapp"));
                        JSObject o = new JSObject();
                        o.put("transactions", out);
                        if (sync) o.put("synced", true);
                        call.resolve(o);
                    }
                );
            }
        ));
    }

    /** 定期購入の管理（Google Play の画面） */
    @PluginMethod
    public void manage(PluginCall call) {
        String pkg = getContext().getPackageName();
        String sku = call.getString("productId");
        String url = "https://play.google.com/store/account/subscriptions?package=" + pkg + (sku != null && !sku.isEmpty() ? "&sku=" + Uri.encode(sku) : "");
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /* ── JS へ渡す形 ── */

    private ProductDetails.SubscriptionOfferDetails baseOffer(ProductDetails d) {
        List<ProductDetails.SubscriptionOfferDetails> offers = d.getSubscriptionOfferDetails();
        if (offers == null) return null;
        for (ProductDetails.SubscriptionOfferDetails x : offers) {
            if ("monthly".equals(x.getBasePlanId()) && x.getOfferId() == null) return x;
        }
        return null;
    }

    private JSObject describe(ProductDetails d) {
        JSObject o = new JSObject();
        o.put("id", d.getProductId());
        o.put("title", d.getName());
        o.put("description", d.getDescription());
        o.put("type", d.getProductType());
        if (BillingClient.ProductType.SUBS.equals(d.getProductType())) {
            ProductDetails.SubscriptionOfferDetails base = baseOffer(d);
            if (base != null) {
                List<ProductDetails.PricingPhase> phases = base.getPricingPhases().getPricingPhaseList();
                if (!phases.isEmpty()) {
                    ProductDetails.PricingPhase p = phases.get(phases.size() - 1);
                    o.put("displayPrice", p.getFormattedPrice());
                    o.put("price", p.getPriceAmountMicros() / 1_000_000.0);
                    o.put("currency", p.getPriceCurrencyCode());
                    o.put("billingPeriod", p.getBillingPeriod());
                }
                o.put("basePlanId", base.getBasePlanId());
            }
        } else {
            ProductDetails.OneTimePurchaseOfferDetails one = d.getOneTimePurchaseOfferDetails();
            if (one != null) {
                o.put("displayPrice", one.getFormattedPrice());
                o.put("price", one.getPriceAmountMicros() / 1_000_000.0);
                o.put("currency", one.getPriceCurrencyCode());
            }
        }
        return o;
    }

    private JSObject describe(Purchase p, String kind) {
        JSObject o = new JSObject();
        o.put("purchaseToken", p.getPurchaseToken());
        o.put("productId", p.getProducts().isEmpty() ? "" : p.getProducts().get(0));
        o.put("orderId", p.getOrderId());
        int s = p.getPurchaseState();
        o.put("state", s == Purchase.PurchaseState.PURCHASED ? "purchased" : s == Purchase.PurchaseState.PENDING ? "pending" : "unknown");
        o.put("acknowledged", p.isAcknowledged());
        o.put("autoRenewing", p.isAutoRenewing());
        o.put("purchaseTime", p.getPurchaseTime());
        if (kind != null) o.put("kind", kind);
        AccountIdentifiers a = p.getAccountIdentifiers();
        if (a != null && a.getObfuscatedAccountId() != null) o.put("accountToken", a.getObfuscatedAccountId());
        return o;
    }
}
