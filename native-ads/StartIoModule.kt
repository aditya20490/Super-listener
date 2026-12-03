package com.mymusic.player

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import com.startapp.sdk.adsbase.Ad
import com.startapp.sdk.adsbase.StartAppAd
import com.startapp.sdk.adsbase.StartAppSDK
import com.startapp.sdk.adsbase.adlisteners.AdEventListener
import com.startapp.sdk.adsbase.adlisteners.VideoListener

class StartIoModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var initialized = false

    override fun getName(): String = "StartIoModule"

    @ReactMethod
    fun initAds() {
        if (initialized) return
        initialized = true
        val activity = currentActivity
        val ctx = activity ?: reactContext
        ctx.runOnUiThreadIfPossible {
            StartAppSDK.init(ctx, "211292856", false)
            StartAppAd.disableSplash()
        }
    }

    @ReactMethod
    fun showInterstitial() {
        val activity = currentActivity ?: return
        activity.runOnUiThread {
            StartAppAd.showAd(activity)
        }
    }

    @ReactMethod
    fun showRewarded(promise: Promise) {
        val activity = currentActivity
        if (activity == null) {
            promise.resolve(false)
            return
        }
        activity.runOnUiThread {
            val rewardedAd = StartAppAd(activity)
            var resolved = false

            rewardedAd.setVideoListener(VideoListener {
                if (!resolved) {
                    resolved = true
                    promise.resolve(true)
                }
            })

            rewardedAd.loadAd(StartAppAd.AdMode.REWARDED_VIDEO, object : AdEventListener {
                override fun onReceiveAd(ad: Ad) {
                    rewardedAd.showAd()
                }

                override fun onFailedToReceiveAd(ad: Ad?) {
                    if (!resolved) {
                        resolved = true
                        promise.resolve(false)
                    }
                }
            })
        }
    }

    private fun android.content.Context.runOnUiThreadIfPossible(block: () -> Unit) {
        if (this is android.app.Activity) {
            this.runOnUiThread(block)
        } else {
            android.os.Handler(android.os.Looper.getMainLooper()).post(block)
        }
    }
}

class StartIoPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(StartIoModule(reactContext))
    }

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return emptyList()
    }
}
