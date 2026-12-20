package com.karuifeather.featherneko

import android.content.Context
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule

/** JS -> widget bridge: stores the snapshot JSON and re-renders placed widgets. */
@ReactModule(name = HomeWidgetModule.NAME)
class HomeWidgetModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "HomeWidget"
    }

    override fun getName(): String = NAME

    @ReactMethod
    fun setData(json: String, promise: Promise) {
        try {
            val context = reactApplicationContext.applicationContext
            context.getSharedPreferences(HomeWidgetProvider.PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(HomeWidgetProvider.KEY_SNAPSHOT, json)
                .apply()
            HomeWidgetProvider.updateAll(context)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("HOME_WIDGET_ERROR", t.message, t)
        }
    }
}
